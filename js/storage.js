/**
 * Persistencia local de ajustes. No se envía ningún dato a servidores.
 * Si localStorage no está disponible (modo privado restrictivo), la app sigue
 * funcionando con los valores predeterminados en memoria.
 */

import { APP, DEFAULT_SETTINGS } from './config.js';
import { clamp } from './utils.js';

const THEMES = new Set(['auto', 'light', 'dark', 'contrast']);

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Normaliza y valida los ajustes recuperados. */
export function sanitizeSettings(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };

  return {
    theme: THEMES.has(merged.theme) ? merged.theme : DEFAULT_SETTINGS.theme,
    largeText: Boolean(merged.largeText),
    voiceEnabled: merged.voiceEnabled !== false,
    voiceURI: typeof merged.voiceURI === 'string' ? merged.voiceURI : '',
    volume: clamp(finiteOr(merged.volume, DEFAULT_SETTINGS.volume), 0, 1),
    rate: clamp(finiteOr(merged.rate, DEFAULT_SETTINGS.rate), 0.6, 1.5),
    vibration: merged.vibration !== false,
    confidence: clamp(finiteOr(merged.confidence, DEFAULT_SETTINGS.confidence), 0.3, 0.9),
    stabilization: Math.round(clamp(finiteOr(merged.stabilization, DEFAULT_SETTINGS.stabilization), 3, 10)),
    cooldown: Math.round(clamp(finiteOr(merged.cooldown, DEFAULT_SETTINGS.cooldown), 3, 15)),
  };
}

/** Carga los ajustes guardados; nunca lanza una excepción por datos corruptos. */
export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(APP.storageKey);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Guarda los ajustes actuales. */
export function saveSettings(settings) {
  try {
    window.localStorage.setItem(APP.storageKey, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

/** Elimina la preferencia guardada y devuelve los valores de fábrica. */
export function resetSettings() {
  try {
    window.localStorage.removeItem(APP.storageKey);
  } catch {
    // Sin almacenamiento disponible; los valores en memoria siguen funcionando.
  }
  return { ...DEFAULT_SETTINGS };
}
