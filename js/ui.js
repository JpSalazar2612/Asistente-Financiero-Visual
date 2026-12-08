/**
 * Capa de interfaz. Centraliza el acceso al DOM y las actualizaciones visuales
 * para que la lógica de la aplicación no dependa de identificadores sueltos.
 * Todo el texto dinámico se inserta con textContent, nunca con innerHTML.
 */

import { APP, CLASSES } from './config.js';
import {
  confidenceLabel,
  createElement,
  formatMoney,
  formatNumber,
  formatPercent,
  scrollBehavior,
} from './utils.js';

const THEME_COLORS = {
  light: '#F8FAFC',
  dark: '#020617',
  contrast: '#000000',
};

const ALERT_ICONS = {
  error: '#icon-alert',
  warning: '#icon-alert',
  info: '#icon-info',
  success: '#icon-check',
};

const BADGE_STATES = new Set(['off', 'starting', 'loading', 'active', 'demo', 'error']);
const STATUS_STATES = new Set(['idle', 'loading', 'active', 'demo', 'error']);

export class UI {
  constructor() {
    const byId = (id) => document.getElementById(id);
    const all = (selector) => Array.from(document.querySelectorAll(selector));

    this.els = {
      metaThemeColor: byId('meta-theme-color'),
      appVersion: byId('app-version'),

      alert: byId('app-alert'),
      alertTitle: byId('app-alert-title'),
      alertMessage: byId('app-alert-message'),
      alertActions: byId('app-alert-actions'),
      alertIcon: byId('app-alert-icon'),
      alertClose: byId('btn-alert-close'),

      demoBanner: byId('demo-banner'),
      demoBannerText: byId('demo-banner-text'),
      demoExit: byId('btn-demo-exit'),
      offlineBanner: byId('offline-banner'),
      updateBanner: byId('update-banner'),

      cameraPanel: byId('camara'),
      cameraFrame: byId('camera-frame'),
      cameraPlaceholder: byId('camera-placeholder'),
      cameraPlaceholderText: byId('camera-placeholder-text'),
      cameraStatusBadge: byId('camera-status-badge'),
      cameraHint: byId('camera-hint'),
      video: byId('video'),
      overlay: byId('overlay'),
      switchCamera: byId('btn-switch-camera'),
      chipSourceDot: byId('chip-source-dot'),
      chipSourceText: byId('chip-source-text'),
      chipMode: byId('chip-mode'),

      statusModel: byId('status-model'),
      statusFps: byId('status-fps'),
      statusLatency: byId('status-latency'),
      statusCamera: byId('status-camera'),

      resultEmpty: byId('result-empty'),
      resultContent: byId('result-content'),
      resultKicker: byId('result-kicker'),
      resultIcon: byId('result-icon'),
      resultAmount: byId('result-amount'),
      resultName: byId('result-name'),
      resultType: byId('result-type'),
      resultConfidence: byId('result-confidence'),
      resultConfidenceBar: byId('result-confidence-bar'),
      resultConfidenceMeter: byId('result-confidence-meter'),
      resultsModeBadge: byId('results-mode-badge'),

      totalCard: byId('total-card'),
      totalAmount: byId('total-amount'),
      totalDetail: byId('total-detail'),

      trackList: byId('track-list'),
      trackEmpty: byId('track-empty'),
      tracksCount: byId('tracks-count'),
      lastAnnouncement: byId('result-last-announcement'),

      modeIndividual: byId('mode-individual'),
      modeSum: byId('mode-sum'),
      modeDescription: byId('mode-description'),
      btnRepeat: byId('btn-repeat'),
      btnReset: byId('btn-reset'),
      btnResetLabel: byId('btn-reset-label'),

      themeButtons: all('[data-theme-choice]'),
      contrastQuick: byId('btn-contrast-quick'),
      toggleLargeText: byId('toggle-large-text'),
      toggleVoice: byId('toggle-voice'),
      toggleVibration: byId('toggle-vibration'),
      selectVoice: byId('select-voice'),
      voiceSupportNote: byId('voice-support-note'),
      inputVolume: byId('input-volume'),
      outputVolume: byId('output-volume'),
      inputRate: byId('input-rate'),
      outputRate: byId('output-rate'),
      inputConfidence: byId('input-confidence'),
      outputConfidence: byId('output-confidence'),
      inputStabilization: byId('input-stabilization'),
      outputStabilization: byId('output-stabilization'),
      inputCooldown: byId('input-cooldown'),
      outputCooldown: byId('output-cooldown'),
      btnTestVoice: byId('btn-test-voice'),
      btnInstructions: byId('btn-instructions'),
      btnResetSettings: byId('btn-reset-settings'),
      btnInstall: byId('btn-install'),
      btnUpdate: byId('btn-update'),

      livePolite: byId('live-polite'),
      liveAssertive: byId('live-assertive'),
    };

    this._voiceSupported = true;
    this._voiceCount = 0;
    this._mode = 'individual';
    this._running = false;
    this._source = null;
    this._switchEnabled = false;
    this._busy = false;
    this._lastResultId = null;
    this._resultPulseTimer = 0;
    this._trackNodes = new Map();
    this._politeTimer = 0;
    this._assertiveTimer = 0;
    this._alertReturnFocus = null;
    this._lastTotalText = '';
    this._lastTracksKey = '';

    this._themeMedia = window.matchMedia?.('(prefers-color-scheme: dark)') || null;
    this._themeMedia?.addEventListener?.('change', () => this.updateThemeColor());

    if (this.els.appVersion) {
      this.els.appVersion.textContent = `v${APP.version}`;
    }

    this.els.alertClose?.addEventListener('click', () => this.hideAlert());
  }

  get alertVisible() {
    return Boolean(this.els.alert && !this.els.alert.hidden);
  }

  /* ------------------------------------------------------------------ */
  /* Tema, texto y preferencias                                          */
  /* ------------------------------------------------------------------ */

  applySettings(settings) {
    this.setTheme(settings.theme);
    this.setLargeText(settings.largeText);
    this.syncSettings(settings);
  }

  syncSettings(settings) {
    if (!settings) return;

    for (const button of this.els.themeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === settings.theme));
    }
    this.els.contrastQuick?.setAttribute('aria-pressed', String(settings.theme === 'contrast'));

    if (this.els.toggleLargeText) this.els.toggleLargeText.checked = Boolean(settings.largeText);
    if (this.els.toggleVoice) this.els.toggleVoice.checked = this._voiceSupported && Boolean(settings.voiceEnabled);
    if (this.els.toggleVibration) this.els.toggleVibration.checked = Boolean(settings.vibration);

    if (this.els.inputVolume) this.els.inputVolume.value = String(settings.volume);
    if (this.els.inputRate) this.els.inputRate.value = String(settings.rate);
    if (this.els.inputConfidence) this.els.inputConfidence.value = String(settings.confidence);
    if (this.els.inputStabilization) this.els.inputStabilization.value = String(settings.stabilization);
    if (this.els.inputCooldown) this.els.inputCooldown.value = String(settings.cooldown);

    if (this.els.outputVolume) this.els.outputVolume.textContent = `${Math.round(settings.volume * 100)}%`;
    if (this.els.outputRate) this.els.outputRate.textContent = `${Number(settings.rate).toFixed(2)}×`;
    if (this.els.outputConfidence) this.els.outputConfidence.textContent = `${Math.round(settings.confidence * 100)}%`;
    if (this.els.outputStabilization) {
      this.els.outputStabilization.textContent = `${settings.stabilization} ${settings.stabilization === 1 ? 'fotograma' : 'fotogramas'}`;
    }
    if (this.els.outputCooldown) this.els.outputCooldown.textContent = `${settings.cooldown} s`;

    if (this.els.selectVoice) {
      const wanted = settings.voiceURI || '';
      const exists = Array.from(this.els.selectVoice.options).some((option) => option.value === wanted);
      this.els.selectVoice.value = exists ? wanted : '';
    }
  }

  setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    for (const button of this.els.themeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
    }
    this.els.contrastQuick?.setAttribute('aria-pressed', String(theme === 'contrast'));
    this.updateThemeColor();
  }

  updateThemeColor() {
    if (!this.els.metaThemeColor) return;
    const theme = document.documentElement.dataset.theme || 'auto';
    const resolved = theme === 'auto'
      ? (this._themeMedia?.matches ? 'dark' : 'light')
      : theme;
    this.els.metaThemeColor.setAttribute('content', THEME_COLORS[resolved] || THEME_COLORS.light);
  }

  setLargeText(enabled) {
    if (enabled) {
      document.documentElement.dataset.text = 'large';
    } else {
      delete document.documentElement.dataset.text;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Voz                                                                 */
  /* ------------------------------------------------------------------ */

  setVoiceSupport(supported) {
    this._voiceSupported = Boolean(supported);
    if (!this._voiceSupported) {
      if (this.els.toggleVoice) {
        this.els.toggleVoice.checked = false;
        this.els.toggleVoice.disabled = true;
      }
      if (this.els.selectVoice) this.els.selectVoice.disabled = true;
      if (this.els.btnTestVoice) this.els.btnTestVoice.disabled = true;
      if (this.els.btnInstructions) this.els.btnInstructions.disabled = true;
      if (this.els.voiceSupportNote) {
        this.els.voiceSupportNote.textContent = 'Este navegador no permite la síntesis de voz. Los resultados siguen apareciendo en pantalla y en las regiones para lectores de pantalla.';
      }
    } else if (this.els.voiceSupportNote && this._voiceCount === 0) {
      this.els.voiceSupportNote.textContent = 'Buscando voces en español instaladas en el dispositivo…';
    }
  }

  renderVoices(voices, selectedURI = '') {
    if (!this.els.selectVoice) return;
    this._voiceCount = voices.length;

    const select = this.els.selectVoice;
    const previous = selectedURI || select.value;
    select.replaceChildren();

    const automatic = createElement('option', '', 'Voz automática (es-MX)');
    automatic.value = '';
    select.appendChild(automatic);

    for (const voice of voices) {
      const option = createElement(
        'option',
        '',
        `${voice.name} (${voice.lang})${voice.localService ? ' · local' : ''}`,
      );
      option.value = voice.voiceURI;
      select.appendChild(option);
    }

    const exists = Array.from(select.options).some((option) => option.value === previous);
    select.value = exists ? previous : '';

    if (!this._voiceSupported) return;

    // Aunque no haya voces en español, el motor puede sintetizar con su voz
    // predeterminada. Se permite probar y se explica la limitación en la nota.
    if (this.els.btnTestVoice) this.els.btnTestVoice.disabled = false;
    if (this.els.btnInstructions) this.els.btnInstructions.disabled = false;
    if (this.els.toggleVoice) this.els.toggleVoice.disabled = false;
    select.disabled = voices.length === 0;

    if (this.els.voiceSupportNote) {
      if (voices.length === 0) {
        this.els.voiceSupportNote.textContent = 'No se encontraron voces en español. Se usará la voz predeterminada del sistema si está disponible.';
      } else {
        const hasMexican = voices.some((voice) => /^es[-_]mx/i.test(voice.lang || ''));
        const first = voices[0];
        this.els.voiceSupportNote.textContent = hasMexican
          ? `Voz preferida: ${first.name} (${first.lang}). Puedes elegir otra voz en español.`
          : `No hay una voz es-MX instalada. Se usará ${first.name} (${first.lang}); instala una voz de México para una pronunciación más natural.`;
      }
    }
  }

  setVoiceError(message) {
    if (!this.els.voiceSupportNote) return;
    this.els.voiceSupportNote.textContent = message || 'La voz del sistema falló. Revisa los permisos de audio o prueba otra voz.';
  }

  /* ------------------------------------------------------------------ */
  /* Estado de la cámara y del modelo                                    */
  /* ------------------------------------------------------------------ */

  setStartBusy(busy) {
    this._busy = Boolean(busy);
    for (const button of document.querySelectorAll('[data-action="toggle-camera"], [data-action="demo"]')) {
      button.disabled = this._busy;
    }
    if (this.els.demoExit) this.els.demoExit.disabled = this._busy;
    this._syncSwitchCamera();
    this.els.cameraPanel?.setAttribute('aria-busy', String(this._busy));
    this.els.cameraFrame?.setAttribute('aria-busy', String(this._busy));
  }

  setCameraRunning(running, source = null) {
    this._running = Boolean(running);
    this._source = source || null;

    if (this._running) {
      document.body.dataset.running = 'true';
    } else {
      delete document.body.dataset.running;
    }

    if (source) {
      document.body.dataset.source = source;
    } else {
      delete document.body.dataset.source;
    }

    if (this.els.cameraPlaceholder) this.els.cameraPlaceholder.hidden = this._running;

    this.setCameraStatusBadge(
      this._running ? (source === 'demo' ? 'Demostración' : 'Cámara activa') : 'Apagada',
      this._running ? (source === 'demo' ? 'demo' : 'active') : 'off',
    );

    if (this.els.chipSourceText) {
      this.els.chipSourceText.textContent = this._running
        ? (source === 'demo' ? 'Demostración' : 'Cámara real')
        : 'Cámara';
    }

    if (this.els.chipSourceDot) {
      this.els.chipSourceDot.classList.remove('dot--live', 'dot--gold', 'dot--muted');
      this.els.chipSourceDot.classList.add(
        this._running ? (source === 'demo' ? 'dot--gold' : 'dot--live') : 'dot--muted',
      );
    }

    const stopLabel = source === 'demo' ? 'Detener demostración' : 'Detener cámara';
    for (const span of document.querySelectorAll('.when-running')) {
      span.textContent = stopLabel;
    }

    if (!this._running && this.els.cameraPlaceholderText) {
      this.els.cameraPlaceholderText.textContent = 'La cámara está apagada.';
    }

    this._syncSwitchCamera();
  }

  setCameraStatusBadge(text, state = 'off') {
    if (!this.els.cameraStatusBadge) return;
    this.els.cameraStatusBadge.textContent = text;
    this.els.cameraStatusBadge.dataset.state = BADGE_STATES.has(state) ? state : 'off';
  }

  setCameraStatus(text, state = 'idle') {
    if (this.els.statusCamera) this.els.statusCamera.textContent = text;
    this._setStatusItem(this.els.statusCamera, state);
  }

  setCameraHint(text, tone = 'neutral') {
    if (!this.els.cameraHint || !text) return;
    if (this.els.cameraHint.textContent === text && this.els.cameraHint.dataset.tone === tone) return;
    this.els.cameraHint.textContent = text;
    this.els.cameraHint.dataset.tone = tone;
  }

  setModelStatus(text, state = 'idle', detail = '') {
    if (this.els.statusModel) {
      this.els.statusModel.textContent = text;
      if (detail) {
        this.els.statusModel.title = detail;
      } else {
        this.els.statusModel.removeAttribute('title');
      }
    }
    this._setStatusItem(this.els.statusModel, state);
  }

  setFps(value, state = 'idle') {
    if (!this.els.statusFps) return;
    this.els.statusFps.textContent = value;
    this._setStatusItem(this.els.statusFps, state);
  }

  setLatency(value, state = 'idle') {
    if (!this.els.statusLatency) return;
    this.els.statusLatency.textContent = value;
    this._setStatusItem(this.els.statusLatency, state);
  }

  setSwitchCameraEnabled(enabled) {
    this._switchEnabled = Boolean(enabled);
    this._syncSwitchCamera();
  }

  _syncSwitchCamera() {
    if (!this.els.switchCamera) return;
    this.els.switchCamera.disabled = this._busy
      || !this._switchEnabled
      || !this._running
      || this._source !== 'camera';
  }

  _setStatusItem(element, state) {
    const item = element?.closest('.status-item');
    if (!item) return;
    item.dataset.state = STATUS_STATES.has(state) ? state : 'idle';
  }

  /* ------------------------------------------------------------------ */
  /* Resultados                                                          */
  /* ------------------------------------------------------------------ */

  setMode(mode) {
    this._mode = mode === 'sum' ? 'sum' : 'individual';
    const sum = this._mode === 'sum';

    this.els.modeIndividual?.setAttribute('aria-pressed', String(!sum));
    this.els.modeSum?.setAttribute('aria-pressed', String(sum));

    if (this.els.resultsModeBadge) {
      this.els.resultsModeBadge.textContent = sum ? 'Suma' : 'Individual';
      this.els.resultsModeBadge.classList.remove('badge--blue', 'badge--gold');
      this.els.resultsModeBadge.classList.add(sum ? 'badge--gold' : 'badge--blue');
    }

    if (this.els.chipMode) this.els.chipMode.textContent = sum ? 'Suma' : 'Individual';
    if (this.els.totalCard) this.els.totalCard.hidden = !sum;
    if (this.els.btnResetLabel) this.els.btnResetLabel.textContent = sum ? 'Reiniciar suma' : 'Reiniciar lectura';
    if (this.els.modeDescription) {
      this.els.modeDescription.textContent = sum
        ? 'Modo suma: escucha el total de todos los billetes y monedas estables que hay en escena. Cada pieza se cuenta una sola vez.'
        : 'Modo individual: anuncia cada billete o moneda estable. Cambia a suma para escuchar el total que hay en escena.';
    }
    if (this.els.resultKicker) {
      this.els.resultKicker.textContent = sum ? 'Última lectura estable' : 'Detectado ahora';
    }
  }

  updateResult(track) {
    if (!track) {
      this.clearResult();
      return;
    }

    const cls = track.cls || CLASSES[track.classKey];
    if (!cls) return;

    const score = Number(track.scoreAvg ?? track.score) || 0;
    const isNew = this._lastResultId !== track.id;

    if (this.els.resultEmpty) this.els.resultEmpty.hidden = true;
    if (this.els.resultContent) this.els.resultContent.hidden = false;

    if (this.els.resultKicker) {
      this.els.resultKicker.textContent = this._mode === 'sum'
        ? 'Última lectura estable'
        : (track.demo ? 'Demostración · lectura estable' : 'Detectado ahora');
    }

    if (this.els.resultAmount) this.els.resultAmount.textContent = cls.short;
    if (this.els.resultName) this.els.resultName.textContent = cls.label;
    if (this.els.resultType) {
      this.els.resultType.textContent = `${cls.typeLabel}${track.demo ? ' · Demostración' : ''}`;
    }
    if (this.els.resultConfidence) this.els.resultConfidence.textContent = formatPercent(score);
    if (this.els.resultConfidenceBar) this.els.resultConfidenceBar.style.width = formatPercent(score);
    if (this.els.resultConfidenceMeter) {
      this.els.resultConfidenceMeter.setAttribute('aria-valuenow', String(Math.round(score * 100)));
      this.els.resultConfidenceMeter.setAttribute(
        'aria-valuetext',
        `${formatPercent(score)}, confianza ${confidenceLabel(score).toLowerCase()}`,
      );
    }

    this._setUseIcon(this.els.resultIcon, cls.type === 'moneda' ? '#icon-coin' : '#icon-bill');

    if (isNew) {
      this._lastResultId = track.id;
      this._pulseResult();
    }
  }

  _pulseResult() {
    if (!this.els.resultContent) return;
    window.clearTimeout(this._resultPulseTimer);
    this.els.resultContent.classList.remove('is-pulsing');
    // Reinicia la animación solo cuando cambia el objeto detectado.
    void this.els.resultContent.offsetWidth;
    this.els.resultContent.classList.add('is-pulsing');
    this._resultPulseTimer = window.setTimeout(() => {
      this.els.resultContent?.classList.remove('is-pulsing');
    }, 750);
  }

  clearResult() {
    this._lastResultId = null;
    if (this.els.resultContent) this.els.resultContent.hidden = true;
    if (this.els.resultEmpty) this.els.resultEmpty.hidden = false;
    if (this.els.resultConfidenceBar) this.els.resultConfidenceBar.style.width = '0%';
    if (this.els.resultConfidenceMeter) {
      this.els.resultConfidenceMeter.setAttribute('aria-valuenow', '0');
      this.els.resultConfidenceMeter.removeAttribute('aria-valuetext');
    }
  }

  updateTotal(stable = []) {
    const total = stable.reduce((sum, track) => sum + (track.cls?.value || 0), 0);
    const count = stable.length;
    const bills = stable.filter((track) => track.cls?.type === 'billete').length;
    const coins = count - bills;

    if (this.els.totalAmount) this.els.totalAmount.textContent = formatMoney(total);

    let detail;
    if (count === 0) {
      detail = '0 objetos estables';
    } else {
      const parts = [];
      if (bills > 0) parts.push(`${bills} ${bills === 1 ? 'billete' : 'billetes'}`);
      if (coins > 0) parts.push(`${coins} ${coins === 1 ? 'moneda' : 'monedas'}`);
      detail = `${count} ${count === 1 ? 'objeto estable' : 'objetos estables'} · ${parts.join(' y ')}`;
    }

    if (this.els.totalDetail && this.els.totalDetail.textContent !== detail) {
      this.els.totalDetail.textContent = detail;
    }

    const text = `${formatMoney(total)} · ${detail}`;
    if (this._lastTotalText !== text) {
      this._lastTotalText = text;
      // El total forma parte de una región visual; se anuncia por la cola de voz.
      this.els.totalCard?.setAttribute('aria-label', `Total en escena: ${text}`);
    }
  }

  renderTracks(stable = []) {
    if (!this.els.trackList) return;

    const sorted = [...stable].sort((a, b) => (a.firstSeen - b.firstSeen) || (a.id - b.id));
    const key = sorted.map((track) => `${track.id}:${track.classKey}:${Math.round((track.scoreAvg || 0) * 20)}`).join('|');
    if (key === this._lastTracksKey) return;
    this._lastTracksKey = key;

    const seen = new Set();

    sorted.forEach((track, index) => {
      const cls = track.cls || CLASSES[track.classKey];
      if (!cls) return;

      seen.add(track.id);
      let node = this._trackNodes.get(track.id);

      if (!node) {
        const li = createElement('li', 'track-item');
        const icon = createElement('span', 'track-icon');
        icon.innerHTML = '<svg class="icon" aria-hidden="true" focusable="false"><use></use></svg>';
        const text = createElement('span', 'track-text');
        const name = createElement('span', 'track-name');
        const meta = createElement('span', 'track-meta');
        const value = createElement('span', 'track-value');
        text.append(name, meta);
        li.append(icon, text, value);
        node = { li, icon, name, meta, value };
        this._trackNodes.set(track.id, node);
      }

      node.li.dataset.type = cls.type;
      node.li.dataset.demo = String(Boolean(track.demo));
      this._setUseIcon(node.icon, cls.type === 'moneda' ? '#icon-coin' : '#icon-bill');
      node.name.textContent = cls.label;
      const confidence = formatPercent(track.scoreAvg ?? track.score);
      node.meta.textContent = `${confidence} de confianza${track.demo ? ' · DEMO' : ''}`;
      node.value.textContent = cls.short;

      const current = this.els.trackList.children[index];
      if (current !== node.li) {
        this.els.trackList.insertBefore(node.li, current || null);
      }
    });

    for (const [id, node] of this._trackNodes) {
      if (!seen.has(id)) {
        node.li.remove();
        this._trackNodes.delete(id);
      }
    }

    if (this.els.trackEmpty) this.els.trackEmpty.hidden = sorted.length > 0;
    if (this.els.tracksCount) this.els.tracksCount.textContent = formatNumber(sorted.length);
  }

  _setUseIcon(container, href) {
    if (!container) return;
    const use = container.querySelector('use');
    if (use) {
      use.setAttribute('href', href);
      use.setAttribute('xlink:href', href);
    }
  }

  setLastAnnouncement(text) {
    if (this.els.lastAnnouncement && text) {
      this.els.lastAnnouncement.textContent = text;
    }
  }

  announcePolite(text) {
    this._announce(this.els.livePolite, text, '_politeTimer');
  }

  announceAssertive(text) {
    this._announce(this.els.liveAssertive, text, '_assertiveTimer');
  }

  _announce(region, text, timerKey) {
    if (!region || !text) return;
    window.clearTimeout(this[timerKey]);
    region.textContent = '';
    // Vaciar y volver a escribir permite que se repita la misma frase.
    this[timerKey] = window.setTimeout(() => {
      region.textContent = text;
    }, 45);
  }

  /* ------------------------------------------------------------------ */
  /* Avisos globales                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Muestra un aviso. Las acciones se crean como botones o enlaces reales.
   * @param {{tone?:'error'|'warning'|'info'|'success', title:string, message:string, actions?:Array<{label:string,onClick?:Function,href?:string,variant?:string}>, focus?:boolean}} options
   */
  showAlert({ tone = 'error', title, message, actions = [], focus = false }) {
    const { alert, alertTitle, alertMessage, alertActions, alertIcon } = this.els;
    if (!alert || !alertTitle || !alertMessage) return;

    if (!this.alertVisible) {
      this._alertReturnFocus = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    }

    alert.dataset.tone = tone;
    alertTitle.textContent = title || 'Aviso';
    alertMessage.textContent = message || '';

    if (alertIcon) {
      alertIcon.setAttribute('href', ALERT_ICONS[tone] || ALERT_ICONS.info);
      alertIcon.setAttribute('xlink:href', ALERT_ICONS[tone] || ALERT_ICONS.info);
    }

    if (alertActions) {
      alertActions.replaceChildren();
      for (const action of actions) {
        if (!action || !action.label) continue;
        let element;
        if (action.href) {
          element = document.createElement('a');
          element.href = action.href;
          element.className = `button button--small ${action.variant || 'button--outline'}`;
          if (action.external) {
            element.target = '_blank';
            element.rel = 'noopener';
          }
        } else {
          element = document.createElement('button');
          element.type = 'button';
          element.className = `button button--small ${action.variant || 'button--outline'}`;
          element.addEventListener('click', () => {
            try {
              action.onClick?.();
            } finally {
              if (action.keepOpen !== true) this.hideAlert();
            }
          });
        }
        element.textContent = action.label;
        alertActions.appendChild(element);
      }
    }

    alert.hidden = false;

    if (focus) {
      alertTitle.focus({ preventScroll: true });
      alert.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    }
  }

  hideAlert() {
    const { alert } = this.els;
    if (!alert) return;
    const hadFocus = alert.contains(document.activeElement);
    alert.hidden = true;
    this.els.alertActions?.replaceChildren();
    if (hadFocus && this._alertReturnFocus?.isConnected) {
      this._alertReturnFocus.focus({ preventScroll: true });
    }
    this._alertReturnFocus = null;
  }

  showDemoBanner(visible, text = '') {
    if (!this.els.demoBanner) return;
    this.els.demoBanner.hidden = !visible;
    if (text && this.els.demoBannerText) this.els.demoBannerText.textContent = text;
  }

  setDemoBannerText(text) {
    if (this.els.demoBannerText && text) this.els.demoBannerText.textContent = text;
  }

  setOffline(offline) {
    if (this.els.offlineBanner) this.els.offlineBanner.hidden = !offline;
  }

  setUpdateAvailable(available) {
    if (this.els.updateBanner) this.els.updateBanner.hidden = !available;
  }

  setInstallAvailable(available) {
    if (this.els.btnInstall) this.els.btnInstall.hidden = !available;
  }

  setInstallBusy(busy) {
    if (this.els.btnInstall) this.els.btnInstall.disabled = Boolean(busy);
  }
}
