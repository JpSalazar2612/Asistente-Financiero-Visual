/**
 * Utilidades compartidas: formato de dinero, números a palabras en español,
 * pequeños ayudantes de DOM y preferencias del sistema.
 */

const MONEY_FORMATTER = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  currencyDisplay: 'narrowSymbol',
  maximumFractionDigits: 0,
});

const NUMBER_FORMATTER = new Intl.NumberFormat('es-MX', {
  maximumFractionDigits: 0,
});

const UNIDADES = [
  'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete',
  'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés',
  'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];

const DECENAS = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];

const CENTENAS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
  'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
];

/** Limita un número entre mínimo y máximo. */
export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/** Limita un número al rango 0-1. */
export function clamp01(value) {
  return clamp(value, 0, 1);
}

/** Formatea una cantidad en pesos mexicanos sin decimales. */
export function formatMoney(value) {
  const amount = Number.isFinite(value) ? value : 0;
  try {
    return MONEY_FORMATTER.format(amount);
  } catch {
    return `$${NUMBER_FORMATTER.format(amount)}`;
  }
}

/** Formatea una probabilidad 0-1 como porcentaje legible. */
export function formatPercent(value, digits = 0) {
  const percent = clamp01(Number(value) || 0) * 100;
  return `${percent.toFixed(digits)}%`;
}

/** Formatea un número entero con separadores de miles. */
export function formatNumber(value) {
  return NUMBER_FORMATTER.format(Number.isFinite(value) ? value : 0);
}

/**
 * Convierte un entero positivo a palabras en español.
 * @param {number} value
 * @param {boolean} apocope Usa "un" en lugar de "uno" al final (veintiún pesos).
 */
export function numeroALetras(value, apocope = false) {
  const n = Math.trunc(Math.abs(Number(value) || 0));

  if (n < 30) {
    if (apocope && n === 1) return 'un';
    if (apocope && n === 21) return 'veintiún';
    return UNIDADES[n] || 'cero';
  }

  if (n < 100) {
    const decena = Math.floor(n / 10);
    const unidad = n % 10;
    if (unidad === 0) return DECENAS[decena];
    const unidadTexto = apocope && unidad === 1 ? 'un' : UNIDADES[unidad];
    return `${DECENAS[decena]} y ${unidadTexto}`;
  }

  if (n < 1000) {
    if (n === 100) return 'cien';
    const centena = Math.floor(n / 100);
    const resto = n % 100;
    const restoTexto = resto ? numeroALetras(resto, apocope) : '';
    return `${CENTENAS[centena]}${restoTexto ? ` ${restoTexto}` : ''}`.trim();
  }

  if (n < 1_000_000) {
    const miles = Math.floor(n / 1000);
    const resto = n % 1000;
    const milesTexto = miles === 1 ? 'mil' : `${numeroALetras(miles, true)} mil`;
    const restoTexto = resto ? numeroALetras(resto, apocope) : '';
    return `${milesTexto}${restoTexto ? ` ${restoTexto}` : ''}`.trim();
  }

  // Para montos enormes se conserva una lectura entendible con dígitos.
  return NUMBER_FORMATTER.format(n);
}

/** Devuelve una frase natural para anunciar un total en pesos. */
export function speakMoney(value) {
  const n = Math.round(Number(value) || 0);
  if (n === 0) return 'cero pesos';
  if (n === 1) return 'un peso';
  if (n < 1_000_000) return `${numeroALetras(n, true)} pesos`;
  return `${NUMBER_FORMATTER.format(n)} pesos`;
}

/** Normaliza etiquetas de modelos: minúsculas, sin acentos y con guiones bajos. */
export function normalizeLabel(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Convierte una probabilidad en una etiqueta cualitativa. */
export function confidenceLabel(value) {
  if (value >= 0.9) return 'Muy alta';
  if (value >= 0.75) return 'Alta';
  if (value >= 0.6) return 'Media';
  if (value >= 0.4) return 'Baja';
  return 'Muy baja';
}

/** Espera un número de milisegundos. */
export function sleep(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Reproduce un <video> sin dejar la interfaz bloqueada si el navegador nunca
 * resuelve play() (por ejemplo, con un flujo de cámara aún sin fotogramas).
 */
export function playVideoWithTimeout(video, timeoutMs = 5000) {
  if (!(video instanceof HTMLVideoElement)) {
    return Promise.reject(new TypeError('Se necesita un elemento <video>.'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Tiempo de espera agotado al reproducir el video.'));
    }, timeoutMs);

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      callback(value);
    };

    Promise.resolve(video.play())
      .then(() => finish(resolve))
      .catch((error) => finish(reject, error));
  });
}

/** Agrupa llamadas rápidas y ejecuta solo la última. */
export function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  };
}

/** Indica si el foco está en un control donde las teclas deben escribirse. */
export function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Respeta la preferencia de movimiento reducido del sistema. */
export function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Desplazamiento suave solo si el usuario no pidió movimiento reducido. */
export function scrollBehavior() {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

/** Crea un elemento con clases y texto opcionales. */
export function createElement(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

/** Devuelve el nombre accesible de una clase a partir de su clave. */
export function classVoiceText(cls) {
  return cls?.voice || 'objeto';
}
