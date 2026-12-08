#!/usr/bin/env node
/**
 * Verifica que las referencias locales del proyecto existan.
 *
 * Revisa:
 *  - src, href, poster y srcset de index.html, incluidos los fragmentos e iconos.
 *  - Iconos y atajos de manifest.json.
 *  - url() e @import de los archivos CSS.
 *  - imports estáticos y dinámicos de los módulos JavaScript.
 *  - CORE_ASSETS del service worker y que los recursos offline estén completos.
 *  - Enlaces relativos y anclas de los documentos Markdown.
 *
 * Uso:
 *   node tools/check-references.cjs
 *
 * Sale con código 1 si encuentra una referencia rota. No requiere dependencias.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const failures = [];
const warnings = [];
const checked = new Set();

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function relative(file) {
  return toPosix(path.relative(ROOT, file));
}

function lineNumber(text, index) {
  return text.slice(0, index).split('\n').length;
}

function fail(context, message) {
  failures.push(`${context}: ${message}`);
}

function warn(context, message) {
  warnings.push(`${context}: ${message}`);
}

function isExternal(reference) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(reference);
}

function decodePath(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function splitReference(reference) {
  const hashIndex = reference.indexOf('#');
  const fragment = hashIndex >= 0 ? reference.slice(hashIndex + 1) : '';
  const withoutHash = hashIndex >= 0 ? reference.slice(0, hashIndex) : reference;
  const pathPart = withoutHash.split('?')[0];
  return { pathPart, fragment };
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function htmlIds(html) {
  const ids = new Set();
  for (const match of html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)) {
    ids.add(match[1]);
  }
  for (const match of html.matchAll(/\bname\s*=\s*["']([^"']+)["']/g)) {
    ids.add(match[1]);
  }
  return ids;
}

function markdownSlugs(markdown) {
  const used = new Set();
  const counts = new Map();
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ' '));

  for (const match of withoutFences.matchAll(/^(#{1,6})\s+(.+?)\s*#*\s*$/gm)) {
    const heading = match[2]
      .replace(/<[^>]*>/g, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .trim()
      .toLowerCase();
    const base = heading
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    if (!base) continue;

    let count = counts.get(base) || 0;
    let slug = count === 0 ? base : `${base}-${count}`;
    while (used.has(slug)) {
      count += 1;
      slug = `${base}-${count}`;
    }
    counts.set(base, count + 1);
    used.add(slug);
  }

  return used;
}

const htmlPath = path.join(ROOT, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const ids = htmlIds(html);
const slugCache = new Map();

function checkFragment(target, fragment, context) {
  if (!fragment) return;
  let fragmentTarget = target;

  if (isDirectory(fragmentTarget)) {
    fragmentTarget = path.join(fragmentTarget, 'index.html');
  }

  if (!isFile(fragmentTarget)) return;

  if (/\.html?$/i.test(fragmentTarget)) {
    const targetHtml = fs.readFileSync(fragmentTarget, 'utf8');
    const targetIds = fragmentTarget === htmlPath ? ids : htmlIds(targetHtml);
    if (!targetIds.has(fragment) && !targetIds.has(decodePath(fragment))) {
      fail(context, `ancla #${fragment} no existe en ${relative(fragmentTarget)}`);
    }
    return;
  }

  if (/\.md$/i.test(fragmentTarget)) {
    let slugs = slugCache.get(fragmentTarget);
    if (!slugs) {
      slugs = markdownSlugs(fs.readFileSync(fragmentTarget, 'utf8'));
      slugCache.set(fragmentTarget, slugs);
    }
    const decoded = decodePath(fragment);
    if (!slugs.has(fragment) && !slugs.has(decoded)) {
      fail(context, `ancla #${fragment} no existe en ${relative(fragmentTarget)}`);
    }
  }
}

function checkLocalReference(reference, baseFile, context) {
  const trimmed = reference.trim();
  if (!trimmed || isExternal(trimmed)) return;

  const { pathPart, fragment } = splitReference(trimmed);
  const decodedPath = decodePath(pathPart);

  if (!decodedPath) {
    checkFragment(baseFile, fragment, context);
    return;
  }

  const target = path.resolve(path.dirname(baseFile), decodedPath);
  const key = `${target}#${fragment}`;

  if (!target.startsWith(ROOT + path.sep) && target !== ROOT) {
    fail(context, `la ruta sale del proyecto: ${reference}`);
    return;
  }

  if (!fs.existsSync(target)) {
    fail(context, `no existe: ${reference} (${relative(target)})`);
    return;
  }

  if (checked.has(key)) return;
  checked.add(key);
  checkFragment(target, fragment, context);
}

function checkHtmlReferences() {
  const attributePattern = /\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi;
  for (const match of html.matchAll(attributePattern)) {
    const context = `index.html:${lineNumber(html, match.index)}`;
    checkLocalReference(match[1], htmlPath, context);
  }

  const srcsetPattern = /\bsrcset\s*=\s*["']([^"']+)["']/gi;
  for (const match of html.matchAll(srcsetPattern)) {
    for (const candidate of match[1].split(',')) {
      const url = candidate.trim().split(/\s+/)[0];
      if (url) checkLocalReference(url, htmlPath, `index.html:${lineNumber(html, match.index)} (srcset)`);
    }
  }
}

function checkManifest() {
  const manifestPath = path.join(ROOT, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    fail('manifest.json', `JSON inválido: ${error.message}`);
    return;
  }

  for (const icon of manifest.icons || []) {
    if (icon.src) checkLocalReference(icon.src, manifestPath, 'manifest.json (icons)');
  }
  for (const shortcut of manifest.shortcuts || []) {
    if (shortcut.url) checkLocalReference(shortcut.url, manifestPath, 'manifest.json (shortcuts)');
  }
  for (const screenshot of manifest.screenshots || []) {
    if (screenshot.src) checkLocalReference(screenshot.src, manifestPath, 'manifest.json (screenshots)');
  }
}

function checkCss() {
  const cssFiles = fs.readdirSync(ROOT)
    .filter((name) => name.endsWith('.css'))
    .map((name) => path.join(ROOT, name));

  const urlPattern = /url\(\s*(?:["']([^"']*)["']|([^)'"]+))\s*\)/gi;
  const importPattern = /@import\s+(?:url\(\s*)?["']([^"']+)["']/gi;

  for (const cssPath of cssFiles) {
    const css = fs.readFileSync(cssPath, 'utf8');

    for (const match of css.matchAll(urlPattern)) {
      const reference = (match[1] || match[2] || '').trim();
      const context = `${relative(cssPath)}:${lineNumber(css, match.index)}`;
      checkLocalReference(reference, cssPath, context);
    }

    for (const match of css.matchAll(importPattern)) {
      const context = `${relative(cssPath)}:${lineNumber(css, match.index)} (@import)`;
      checkLocalReference(match[1], cssPath, context);
    }
  }
}

function checkJavaScript() {
  const files = [
    ...fs.readdirSync(path.join(ROOT, 'js'))
      .filter((name) => name.endsWith('.js'))
      .map((name) => path.join(ROOT, 'js', name)),
    path.join(ROOT, 'escripts.js'),
    path.join(ROOT, 'service-worker.js'),
  ];

  const patterns = [
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s+["']([^"']+)["']/g,
  ];

  for (const file of files) {
    if (!isFile(file)) continue;
    const source = fs.readFileSync(file, 'utf8');

    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        const specifier = match[1];
        if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
        const context = `${relative(file)}:${lineNumber(source, match.index)}`;
        checkLocalReference(specifier, file, context);
      }
    }
  }
}

function coreAssets() {
  const swPath = path.join(ROOT, 'service-worker.js');
  const source = fs.readFileSync(swPath, 'utf8');
  const match = source.match(/const\s+CORE_ASSETS\s*=\s*\[([\s\S]*?)\]\s*\.map/);
  if (!match) {
    fail('service-worker.js', 'no se encontró el arreglo CORE_ASSETS con su .map()');
    return new Set();
  }

  const assets = new Set();
  for (const quoted of match[1].matchAll(/["']([^"']+)["']/g)) {
    const reference = quoted[1];
    assets.add(reference);
    checkLocalReference(reference, swPath, 'service-worker.js (CORE_ASSETS)');
  }
  return assets;
}

function checkOfflineCoverage(assets) {
  const expected = [
    'index.html',
    'estilos.css',
    'escripts.js',
    'manifest.json',
    'vendor/tf.min.js',
    'vendor/TFJS-LICENSE.txt',
    ...fs.readdirSync(path.join(ROOT, 'js'))
      .filter((name) => name.endsWith('.js'))
      .map((name) => `js/${name}`),
    ...fs.readdirSync(path.join(ROOT, 'assets', 'fonts'))
      .map((name) => `assets/fonts/${name}`),
    ...fs.readdirSync(path.join(ROOT, 'assets', 'icons'))
      .map((name) => `assets/icons/${name}`),
  ];

  for (const file of expected) {
    if (!assets.has(`./${file}`)) {
      fail('service-worker.js (CORE_ASSETS)', `falta un recurso para funcionar sin conexión: ${file}`);
    }
  }
}

function checkConfigPaths() {
  const configPath = path.join(ROOT, 'js', 'config.js');
  const source = fs.readFileSync(configPath, 'utf8');
  for (const match of source.matchAll(/(?:defaultPath|configPath|tfLocal)\s*:\s*['"]([^'"]+)['"]/g)) {
    const reference = match[1];
    const target = path.resolve(ROOT, decodePath(reference));
    if (!fs.existsSync(target)) {
      if (reference.endsWith('/model/model.json') || reference === './model/model.json') {
        warn('js/config.js', 'model/model.json no existe; la app abrirá en modo demostración.');
      } else {
        fail('js/config.js', `no existe la ruta configurada: ${reference}`);
      }
    }
  }
}

function markdownFiles() {
  const results = [];
  const pending = [ROOT];
  const ignored = new Set(['.git', 'node_modules', 'vendor', 'model', 'assets']);

  while (pending.length) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) pending.push(path.join(directory, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        results.push(path.join(directory, entry.name));
      }
    }
  }

  return results.sort();
}

function checkMarkdown() {
  const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

  for (const file of markdownFiles()) {
    let source = fs.readFileSync(file, 'utf8');
    source = source.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ' '));

    for (const match of source.matchAll(linkPattern)) {
      let reference = match[1].trim();
      if (reference.startsWith('<') && reference.endsWith('>')) {
        reference = reference.slice(1, -1);
      }
      if (!reference || isExternal(reference) || reference.startsWith('mailto:')) continue;
      const context = `${relative(file)}:${lineNumber(source, match.index)}`;
      checkLocalReference(reference, file, context);
    }
  }
}

function main() {
  checkHtmlReferences();
  checkManifest();
  checkCss();
  checkJavaScript();
  const assets = coreAssets();
  checkOfflineCoverage(assets);
  checkConfigPaths();
  checkMarkdown();

  for (const warning of warnings) {
    console.warn(`AVISO ${warning}`);
  }

  if (failures.length) {
    console.error(`\n${failures.length} referencia(s) con problemas:\n`);
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
    return;
  }

  console.log(`OK: ${checked.size} referencias locales verificadas, sin enlaces rotos.`);
  if (warnings.length) {
    console.log(`${warnings.length} aviso(s) esperado(s); revisa la salida anterior.`);
  }
}

main();
