#!/usr/bin/env node
/**
 * Valida la estructura del notebook de entrenamiento y compila sus celdas de
 * código con el parser de Python (AST), sin ejecutarlas.
 *
 * Las líneas de shell (`!...`) y los magics de Colab (`%...` o `%%...`) se
 * omiten porque no son Python; el resto debe ser sintácticamente válido.
 *
 * Uso:
 *   node tools/check-notebook.cjs [ruta/al/notebook.ipynb]
 *
 * Requiere Python 3 en PATH. Sale con código 1 si el notebook o alguna celda
 * tienen errores.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULT_NOTEBOOK = path.join(
  'training',
  'Asistente_Financiero_Visual_Entrenamiento.ipynb',
);
const notebookPath = path.resolve(process.cwd(), process.argv[2] || DEFAULT_NOTEBOOK);
const failures = [];
const warnings = [];

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

function findPython() {
  const candidates = [
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    'python',
    process.platform === 'win32' ? 'py' : 'python3',
  ].filter(Boolean);

  for (const candidate of [...new Set(candidates)]) {
    const result = spawnSync(candidate, ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (!result.error && result.status === 0) return candidate;
  }
  return null;
}

function cellSource(cell) {
  if (Array.isArray(cell.source)) return cell.source.join('');
  if (typeof cell.source === 'string') return cell.source;
  return '';
}

/**
 * Elimina líneas de shell/magic y sus continuaciones con barra invertida.
 * Las llamadas a get_ipython().run_line_magic() son Python válido y se
 * conservan a propósito.
 */
function stripNonPython(source) {
  const lines = source.split(/\r?\n/);
  const output = [];
  let skippingContinuation = false;

  for (const line of lines) {
    if (skippingContinuation) {
      if (!line.trimEnd().endsWith('\\')) skippingContinuation = false;
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.startsWith('!') || trimmed.startsWith('%')) {
      skippingContinuation = trimmed.endsWith('\\');
      continue;
    }

    output.push(line);
  }

  return output.join('\n');
}

function compileCell(python, source, cellIndex) {
  const result = spawnSync(
    python,
    ['-c', 'import ast,sys; ast.parse(sys.stdin.buffer.read().decode("utf-8"))'],
    {
      input: source,
      encoding: 'utf8',
      windowsHide: true,
    },
  );

  if (result.error) {
    fail(`celda ${cellIndex}: no se pudo ejecutar Python: ${result.error.message}`);
    return false;
  }

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    fail(`celda ${cellIndex}: error de sintaxis Python\n${detail}`);
    return false;
  }

  return true;
}

function validateStructure(notebook) {
  if (!notebook || typeof notebook !== 'object' || Array.isArray(notebook)) {
    fail('el JSON raíz debe ser un objeto');
    return false;
  }
  if (notebook.nbformat !== 4) {
    fail(`nbformat debe ser 4, se encontró ${JSON.stringify(notebook.nbformat)}`);
  }
  if (!Number.isInteger(notebook.nbformat_minor)) {
    fail('nbformat_minor debe ser un entero');
  }
  if (!Array.isArray(notebook.cells) || notebook.cells.length === 0) {
    fail('no hay celdas');
    return false;
  }

  let ok = true;
  notebook.cells.forEach((cell, index) => {
    if (!cell || typeof cell !== 'object') {
      fail(`celda ${index}: no es un objeto`);
      ok = false;
      return;
    }
    if (!['code', 'markdown', 'raw'].includes(cell.cell_type)) {
      fail(`celda ${index}: tipo desconocido ${JSON.stringify(cell.cell_type)}`);
      ok = false;
    }
    if (cell.cell_type === 'code' && typeof cell.source !== 'string' && !Array.isArray(cell.source)) {
      fail(`celda ${index}: source debe ser texto o una lista de líneas`);
      ok = false;
    }
  });

  return ok;
}

function main() {
  if (!fs.existsSync(notebookPath)) {
    console.error(`No existe el notebook: ${notebookPath}`);
    process.exitCode = 1;
    return;
  }

  let notebook;
  try {
    notebook = JSON.parse(fs.readFileSync(notebookPath, 'utf8'));
  } catch (error) {
    console.error(`JSON inválido en ${notebookPath}: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (!validateStructure(notebook)) {
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
    return;
  }

  const python = findPython();
  if (!python) {
    console.error('No se encontró Python 3 en PATH. Define PYTHON o instala Python 3.10/3.11.');
    process.exitCode = 1;
    return;
  }

  const codeCells = notebook.cells.filter((cell) => cell.cell_type === 'code');
  let compiled = 0;

  codeCells.forEach((cell, index) => {
    const source = stripNonPython(cellSource(cell));
    if (!source.trim()) {
      warn(`celda de código ${index} vacía después de quitar magics; se omite.`);
      return;
    }
    if (compileCell(python, source, index)) compiled += 1;
  });

  for (const warning of warnings) console.warn(`AVISO ${warning}`);

  if (failures.length) {
    console.error(`\n${failures.length} problema(s) en el notebook:\n`);
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `OK: ${path.relative(process.cwd(), notebookPath)} con ${notebook.cells.length} celdas; ` +
    `${compiled}/${codeCells.length} celdas de código compiladas (${python}).`,
  );
}

main();
