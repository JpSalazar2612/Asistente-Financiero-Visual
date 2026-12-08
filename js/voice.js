/**
 * Módulo de voz y vibración.
 * Cola de anuncios con prioridad: las alertas críticas interrumpen los anuncios
 * normales. Usa Web Speech API con preferencia por español de México (es-MX).
 */

export class VoiceManager {
  constructor({ getSettings, onVoicesChanged, onError } = {}) {
    this.supported = typeof window !== 'undefined'
      && 'speechSynthesis' in window
      && 'SpeechSynthesisUtterance' in window;

    this.synth = this.supported ? window.speechSynthesis : null;
    this.getSettings = getSettings || (() => ({ voiceEnabled: true, volume: 0.9, rate: 0.95, voiceURI: '' }));
    this.onVoicesChanged = onVoicesChanged || (() => {});
    this.onError = onError || (() => {});

    this.voices = [];
    this.spanishVoices = [];
    this.queue = [];
    this.speaking = false;
    this.currentPriority = 'normal';
    this.currentUtterance = null;
    this.watchdog = null;
    this._speechToken = 0;
    this._advanceTimer = 0;
    this._voicesBound = false;
    this._onVoicesChanged = null;
    this._lastAttempt = { key: '', text: '', at: 0 };
    this.lastSpoken = { text: '', key: '', at: 0 };
    this._initVoices();
  }

  get isSupported() {
    return this.supported;
  }

  /** Indica si hay una locución activa o anuncios esperando. */
  get busy() {
    return this.speaking || this.queue.length > 0;
  }

  get hasSpanishVoice() {
    return this.spanishVoices.length > 0;
  }

  _initVoices() {
    if (!this.supported) return;

    const refresh = () => this.refreshVoices();
    this._onVoicesChanged = refresh;
    refresh();

    if (!this._voicesBound) {
      try {
        this.synth.addEventListener('voiceschanged', refresh);
      } catch {
        this.synth.onvoiceschanged = refresh;
      }
      this._voicesBound = true;
    }

    // Algunos navegadores cargan las voces de forma asíncrona sin disparar el evento.
    window.setTimeout(refresh, 350);
    window.setTimeout(refresh, 1400);
  }

  refreshVoices() {
    if (!this.supported) return [];

    let voices = [];
    try {
      voices = this.synth.getVoices() || [];
    } catch {
      voices = [];
    }

    this.voices = voices;
    this.spanishVoices = voices
      .filter((voice) => /^es(\b|-|_)/i.test(voice.lang || ''))
      .sort((a, b) => this._voiceScore(b) - this._voiceScore(a));

    this.onVoicesChanged(this.spanishVoices);
    return this.spanishVoices;
  }

  _voiceScore(voice) {
    const lang = String(voice.lang || '').replace('_', '-').toLowerCase();
    let score = 0;
    if (lang === 'es-mx') score += 100;
    else if (lang.startsWith('es-mx')) score += 90;
    else if (lang === 'es-419') score += 80;
    else if (lang === 'es-us') score += 70;
    else if (lang.startsWith('es')) score += 50;
    if (!voice.localService) score += 5;
    return score;
  }

  /** Elige la voz configurada o la mejor voz en español disponible. */
  pickVoice() {
    const settings = this.getSettings();
    const byUri = settings.voiceURI
      ? this.voices.find((voice) => voice.voiceURI === settings.voiceURI)
      : null;

    if (byUri) return byUri;
    return this.spanishVoices[0] || null;
  }

  /**
   * Encola o reproduce un anuncio.
   * @param {string} text
   * @param {{priority?: 'normal'|'critical', key?: string, force?: boolean, ignoreEnabled?: boolean, dedupeMs?: number}} options
   */
  speak(text, options = {}) {
    const normalized = String(text || '').trim();
    if (!normalized || !this.supported) return false;

    const settings = this.getSettings();
    const {
      priority = 'normal',
      key = normalized,
      force = false,
      ignoreEnabled = false,
      dedupeMs = 1200,
    } = options;

    if (!settings.voiceEnabled && !ignoreEnabled) return false;

    const now = performance.now();
    if (
      !force
      && this._lastAttempt.key === key
      && this._lastAttempt.text === normalized
      && now - this._lastAttempt.at < dedupeMs
    ) {
      return false;
    }

    this._lastAttempt = { key, text: normalized, at: now };
    this.lastSpoken = { text: normalized, key, at: now };

    if (priority === 'critical') {
      this._interrupt();
      this.queue = [];
      this._start({ text: normalized, key, priority });
      return true;
    }

    if (this.speaking) {
      // No competir con una alerta crítica: se espera a que termine.
      if (this.currentPriority === 'critical') {
        this.queue.push({ text: normalized, key, priority });
        this._trimQueue();
        return true;
      }
      this.queue.push({ text: normalized, key, priority });
      this._trimQueue();
      return true;
    }

    this._start({ text: normalized, key, priority });
    return true;
  }

  _trimQueue() {
    // Máximo dos anuncios normales pendientes para no acumular mensajes obsoletos.
    if (this.queue.length > 2) {
      this.queue.splice(0, this.queue.length - 2);
    }
  }

  _interrupt() {
    // Invalida los callbacks de la locución anterior antes de cancelarla.
    this._speechToken += 1;
    this._clearWatchdog();
    window.clearTimeout(this._advanceTimer);
    this._advanceTimer = 0;
    try {
      this.synth.cancel();
    } catch {
      // El motor de voz puede no estar inicializado.
    }
    this.speaking = false;
    this.currentPriority = 'normal';
    this.currentUtterance = null;
  }

  _advanceQueue(delay = 70) {
    if (!this.queue.length || this.speaking) return;
    window.clearTimeout(this._advanceTimer);
    const next = this.queue.shift();
    this._advanceTimer = window.setTimeout(() => {
      this._advanceTimer = 0;
      if (this.speaking) return;
      this._start(next);
    }, delay);
  }

  _start(item) {
    if (!this.supported) return;

    this._clearWatchdog();
    const token = ++this._speechToken;
    const utterance = new SpeechSynthesisUtterance(item.text);
    const voice = this.pickVoice();
    const settings = this.getSettings();
    const volume = Number(settings.volume);
    const rate = Number(settings.rate);

    utterance.lang = voice?.lang || 'es-MX';
    if (voice) utterance.voice = voice;
    utterance.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.9;
    utterance.rate = Number.isFinite(rate) ? Math.max(0.6, Math.min(1.5, rate)) : 0.95;
    utterance.pitch = 1;

    this.currentUtterance = utterance;
    this.currentPriority = item.priority;
    this.speaking = true;

    utterance.onend = () => this._finish(token);
    utterance.onerror = (event) => {
      if (token !== this._speechToken) return;
      const reason = event?.error || 'unknown';
      if (reason !== 'interrupted' && reason !== 'canceled') {
        this.onError(reason, item.text);
      }
      this._finish(token);
    };

    // Si el motor quedó pausado por una pestaña en segundo plano, se reanuda.
    try {
      if (this.synth.paused) this.synth.resume();
      this.synth.speak(utterance);
    } catch (error) {
      if (token !== this._speechToken) return;
      this.onError(error?.message || 'speak-failed', item.text);
      this._finish(token);
      return;
    }

    const timeout = Math.max(7000, Math.min(22000, item.text.length * 190));
    this.watchdog = window.setTimeout(() => {
      if (token !== this._speechToken) return;
      // Evita que una locución atorada bloquee la cola para siempre.
      this._interrupt();
      this._advanceQueue();
    }, timeout);
  }

  _finish(token) {
    if (token !== this._speechToken) return;

    this._clearWatchdog();
    this.speaking = false;
    this.currentPriority = 'normal';
    this.currentUtterance = null;
    this._advanceQueue();
  }

  _clearWatchdog() {
    if (this.watchdog) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  /** Cancela la voz actual y vacía la cola. */
  cancel() {
    this.queue = [];
    this._interrupt();
  }

  /** Repite el último texto anunciado, aunque la voz esté desactivada. */
  repeatLast() {
    const text = this.lastSpoken.text;
    if (!text || !this.supported) return null;
    this.speak(text, { key: 'repeat', priority: 'critical', force: true, ignoreEnabled: true });
    return text;
  }

  /** Pronuncia una frase de prueba con la configuración actual. */
  test() {
    return this.speak('Asistente Financiero Visual. La voz está lista. Billete de cien pesos.', {
      key: 'test-voice',
      priority: 'critical',
      force: true,
      ignoreEnabled: true,
    });
  }

  setEnabled(enabled) {
    if (!enabled) this.cancel();
  }

  dispose() {
    this.cancel();
    if (this.supported && this._voicesBound) {
      try {
        this.synth.removeEventListener('voiceschanged', this._onVoicesChanged);
      } catch {
        // Nada que liberar.
      }
    }
  }
}

/** Vibración háptica opcional; nunca bloquea ni lanza errores. */
export class Haptics {
  constructor(getSettings) {
    this.getSettings = getSettings || (() => ({ vibration: true }));
  }

  get supported() {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  pulse(pattern) {
    if (!this.supported) return false;
    const settings = this.getSettings();
    if (!settings.vibration) return false;
    try {
      return navigator.vibrate(pattern);
    } catch {
      return false;
    }
  }

  critical() {
    return this.pulse([140, 60, 140, 60, 220]);
  }

  warning() {
    return this.pulse([90, 55, 90]);
  }

  success() {
    return this.pulse(30);
  }

  tap() {
    return this.pulse(18);
  }

  cancel() {
    if (this.supported) {
      try {
        navigator.vibrate(0);
      } catch {
        // Sin vibración disponible.
      }
    }
  }
}
