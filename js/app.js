/**
 * Orquestador del Asistente Financiero Visual.
 *
 * Une cámara, modelo, seguimiento, voz y accesibilidad. La aplicación puede
 * funcionar con el modelo real de TensorFlow.js o con una escena simulada
 * claramente etiquetada cuando todavía no existe un modelo entrenado.
 */

import { APP } from './config.js';
import { CameraController, normalizeCameraError } from './camera.js';
import { DemoScene } from './demo-scene.js';
import { ModelDetector } from './detector.js';
import { FrameAnalyzer } from './frame-analyzer.js';
import { OverlayRenderer } from './overlay.js';
import { ObjectTracker } from './tracker.js';
import { VoiceManager, Haptics } from './voice.js';
import { UI } from './ui.js';
import { loadSettings, saveSettings, resetSettings } from './storage.js';
import { isTypingTarget, speakMoney } from './utils.js';

const INSTRUCTIONS_TEXT = 'Asistente Financiero Visual. Activa la cámara y permite el acceso. Coloca una sola pieza dentro del marco, a unos veinte o treinta centímetros, con buena luz. Espera unos instantes: la app confirmará la denominación en voz alta. Para sumar varias piezas, activa el modo suma. Si necesitas ayuda, consulta la guía en pantalla.';

const CAMERA_ERROR_TITLES = {
  insecure: 'Se necesita HTTPS o localhost',
  permission: 'Permiso de cámara bloqueado',
  notfound: 'No hay una cámara disponible',
  busy: 'La cámara está ocupada',
  constraints: 'La cámara no admite esta configuración',
  aborted: 'La cámara se interrumpió',
  playback: 'No se pudo reproducir la cámara',
  unsupported: 'Este navegador no permite la cámara',
  unknown: 'No se pudo iniciar la cámara',
};

let ui = null;
let camera = null;
let demo = null;
let detector = null;
let tracker = null;
let overlay = null;
let analyzer = null;
let voice = null;
let haptics = null;

const state = {
  started: false,
  settings: null,
  mode: 'individual',
  running: false,
  source: null,
  transitioning: false,
  session: 0,
  raf: 0,
  loopActive: false,
  inferenceBusy: false,
  inferenceErrors: 0,
  lastInferenceAt: 0,
  lastUiAt: 0,
  lastStatsAt: 0,
  fpsTimes: [],
  latencyEMA: 0,
  model: 'idle',
  modelInfo: null,
  modelError: null,
  modelAlertOpen: false,
  lastAnalysisAt: 0,
  analysis: null,
  demoSceneId: '',
  lastAnnouncedByKey: new Map(),
  announceQueue: [],
  nextAnnounceAt: 0,
  sumSignature: '',
  sumAnnouncedSignature: null,
  sumChangedAt: 0,
  lastTotalAnnounceAt: 0,
  sumHadObjects: false,
  lowLightSince: 0,
  lowLightActive: false,
  lowConfidenceSince: 0,
  noObjectSince: 0,
  alertCooldowns: new Map(),
  lastVideoTime: -1,
  lastVideoTimeAt: 0,
  hintTimer: 0,
  saveTimer: 0,
  voiceErrorShown: false,
  lastAnnouncementText: '',
  swRegistration: null,
  updateReady: false,
  reloadingForUpdate: false,
  installPrompt: null,
};

/* -------------------------------------------------------------------------- */
/* Arranque                                                                   */
/* -------------------------------------------------------------------------- */

export function startApp() {
  if (state.started) return;
  state.started = true;

  ui = new UI();
  state.settings = loadSettings();

  ui.applySettings(state.settings);
  ui.setMode(state.mode);
  ui.setCameraRunning(false);
  ui.renderTracks([]);
  ui.updateTotal([]);
  ui.setCameraStatus('Apagada', 'idle');
  ui.setModelStatus('En espera', 'idle', 'El modelo se cargará en segundo plano.');
  ui.setFps('—', 'idle');
  ui.setLatency('—', 'idle');
  ui.setOffline(!navigator.onLine);

  camera = new CameraController(ui.els.video, { onTrackEnded: handleCameraEnded });
  demo = new DemoScene(ui.els.video);
  detector = new ModelDetector();
  tracker = new ObjectTracker();
  overlay = new OverlayRenderer(ui.els.overlay, ui.els.video, ui.els.cameraFrame);
  analyzer = new FrameAnalyzer(ui.els.video);
  haptics = new Haptics(() => state.settings);

  voice = new VoiceManager({
    getSettings: () => state.settings,
    onVoicesChanged: (voices) => {
      if (!ui) return;
      ui.renderVoices(voices, state.settings.voiceURI);
    },
    onError: (reason) => {
      console.warn('[AFV] Error de voz:', reason);
      if (state.voiceErrorShown || !ui) return;
      state.voiceErrorShown = true;
      ui.setVoiceError('La voz del sistema no respondió. Revisa el volumen y los permisos de audio, o elige otra voz en Ajustes.');
    },
  });

  ui.setVoiceSupport(voice.isSupported);
  if (voice.isSupported) {
    ui.renderVoices(voice.spanishVoices, state.settings.voiceURI);
  }

  bindEvents();
  bindWindowEvents();

  if (!window.isSecureContext) {
    setHint('La cámara necesita HTTPS o localhost. La demostración funciona sin cámara.', 'warning');
  }

  // El modelo se carga después de que el service worker controle la página,
  // para que sus peticiones también queden disponibles sin conexión.
  void registerServiceWorker().then(() => loadModel());

  console.info(`[AFV] ${APP.name} v${APP.version} iniciado.`);
}

/* -------------------------------------------------------------------------- */
/* Eventos de interfaz                                                        */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  for (const button of document.querySelectorAll('[data-action="toggle-camera"]')) {
    button.addEventListener('click', () => {
      void toggleCamera();
    });
  }

  for (const button of document.querySelectorAll('[data-action="demo"]')) {
    button.addEventListener('click', () => {
      void handleDemoClick();
    });
  }

  for (const button of document.querySelectorAll('[data-action="repeat"]')) {
    button.addEventListener('click', repeatLastAnnouncement);
  }

  ui.els.demoExit?.addEventListener('click', () => {
    void useRealCamera();
  });
  ui.els.switchCamera?.addEventListener('click', () => {
    void switchCamera();
  });

  ui.els.modeIndividual?.addEventListener('click', () => setMode('individual'));
  ui.els.modeSum?.addEventListener('click', () => setMode('sum'));

  ui.els.btnRepeat?.addEventListener('click', repeatLastAnnouncement);
  ui.els.btnReset?.addEventListener('click', () => resetScene({ announce: true }));

  for (const button of ui.els.themeButtons) {
    button.addEventListener('click', () => applyThemeChoice(button.dataset.themeChoice));
  }
  ui.els.contrastQuick?.addEventListener('click', toggleContrast);

  ui.els.toggleLargeText?.addEventListener('change', (event) => {
    state.settings.largeText = event.target.checked;
    saveNow();
    ui.setLargeText(state.settings.largeText);
    ui.announcePolite(state.settings.largeText ? 'Texto grande activado.' : 'Texto grande desactivado.');
  });

  ui.els.toggleVoice?.addEventListener('change', (event) => {
    state.settings.voiceEnabled = event.target.checked;
    saveNow();
    if (!state.settings.voiceEnabled) {
      voice.cancel();
      ui.announcePolite('Voz de la aplicación desactivada. Los resultados siguen apareciendo en pantalla.');
    } else {
      ui.announcePolite('Voz de la aplicación activada.');
      voice.speak('Voz de la aplicación activada.', {
        priority: 'critical',
        key: 'voice-enabled',
        force: true,
        ignoreEnabled: true,
      });
    }
  });

  ui.els.selectVoice?.addEventListener('change', (event) => {
    state.settings.voiceURI = event.target.value;
    saveNow();
    if (!voice.isSupported) return;
    voice.speak(event.target.value ? 'Voz actualizada.' : 'Voz automática en español de México.', {
      priority: 'critical',
      key: 'voice-changed',
      force: true,
      ignoreEnabled: state.settings.voiceEnabled,
    });
  });

  ui.els.toggleVibration?.addEventListener('change', (event) => {
    state.settings.vibration = event.target.checked;
    saveNow();
    if (state.settings.vibration) haptics.tap();
    ui.announcePolite(state.settings.vibration ? 'Vibración activada.' : 'Vibración desactivada.');
  });

  bindRange(ui.els.inputVolume, ui.els.outputVolume, 'volume', (value) => `${Math.round(value * 100)}%`);
  bindRange(ui.els.inputRate, ui.els.outputRate, 'rate', (value) => `${Number(value).toFixed(2)}×`);
  bindRange(ui.els.inputConfidence, ui.els.outputConfidence, 'confidence', (value) => `${Math.round(value * 100)}%`);
  bindRange(
    ui.els.inputStabilization,
    ui.els.outputStabilization,
    'stabilization',
    (value) => `${Math.round(value)} ${Math.round(value) === 1 ? 'fotograma' : 'fotogramas'}`,
  );
  bindRange(ui.els.inputCooldown, ui.els.outputCooldown, 'cooldown', (value) => `${Math.round(value)} s`);

  ui.els.btnTestVoice?.addEventListener('click', () => {
    if (!voice.isSupported) {
      ui.showAlert({
        tone: 'info',
        title: 'Voz no disponible',
        message: 'Este navegador no ofrece síntesis de voz. La app sigue funcionando con texto y regiones para lectores de pantalla.',
      });
      return;
    }
    state.lastAnnouncementText = 'Asistente Financiero Visual. La voz está lista. Billete de cien pesos.';
    voice.test();
    haptics.tap();
  });

  ui.els.btnInstructions?.addEventListener('click', speakInstructions);

  ui.els.btnResetSettings?.addEventListener('click', resetAllSettings);

  ui.els.btnInstall?.addEventListener('click', async () => {
    const prompt = state.installPrompt;
    if (!prompt) return;
    ui.setInstallBusy(true);
    try {
      prompt.prompt();
      await prompt.userChoice;
    } catch {
      // El navegador puede cancelar el diálogo; no es un error de la app.
    } finally {
      state.installPrompt = null;
      ui.setInstallAvailable(false);
      ui.setInstallBusy(false);
    }
  });

  ui.els.btnUpdate?.addEventListener('click', applyServiceWorkerUpdate);

  bindKeyboard();
}

function bindWindowEvents() {
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    ui.setInstallAvailable(true);
  });

  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    ui.setInstallAvailable(false);
    ui.announcePolite('Aplicación instalada. Ya puedes abrirla desde tu pantalla de inicio.');
  });

  window.addEventListener('pagehide', () => {
    voice?.cancel();
    camera?.stop();
    demo?.stop();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      state.lastVideoTimeAt = performance.now();
    }
  });
}

function bindRange(input, output, key, format) {
  if (!input) return;
  const update = (save) => {
    const value = Number(input.value);
    state.settings[key] = value;
    if (output) output.textContent = format(value);
    if (save) saveNow();
    else scheduleSave();
  };
  input.addEventListener('input', () => update(false));
  input.addEventListener('change', () => update(true));
}

function bindKeyboard() {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ui.alertVisible) {
      ui.hideAlert();
      return;
    }

    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isTypingTarget(event.target)) return;

    const key = String(event.key || '').toLowerCase();
    if (key === 'c') {
      event.preventDefault();
      void toggleCamera();
    } else if (key === 'm') {
      event.preventDefault();
      setMode(state.mode === 'individual' ? 'sum' : 'individual');
    } else if (key === 'r') {
      event.preventDefault();
      repeatLastAnnouncement();
    } else if (key === 's') {
      event.preventDefault();
      resetScene({ announce: true });
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Ajustes                                                                    */
/* -------------------------------------------------------------------------- */

function applyThemeChoice(theme) {
  if (!['auto', 'light', 'dark', 'contrast'].includes(theme)) return;
  state.settings.theme = theme;
  saveNow();
  ui.setTheme(theme);
  const labels = {
    auto: 'automático',
    light: 'claro',
    dark: 'oscuro',
    contrast: 'de alto contraste',
  };
  ui.announcePolite(`Tema ${labels[theme]} activado.`);
}

function toggleContrast() {
  applyThemeChoice(state.settings.theme === 'contrast' ? 'auto' : 'contrast');
}

function resetAllSettings() {
  clearTimeout(state.saveTimer);
  state.saveTimer = 0;
  state.settings = resetSettings();
  ui.applySettings(state.settings);
  ui.setMode(state.mode);
  voice.cancel();
  if (voice.isSupported) {
    ui.renderVoices(voice.spanishVoices, '');
    announce('Ajustes restablecidos a los valores predeterminados.', {
      key: 'settings-reset',
      critical: true,
      haptic: 'tap',
    });
  } else {
    ui.announcePolite('Ajustes restablecidos a los valores predeterminados.');
  }
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(() => {
    state.saveTimer = 0;
    saveSettings(state.settings);
  }, 220);
}

function saveNow() {
  clearTimeout(state.saveTimer);
  state.saveTimer = 0;
  saveSettings(state.settings);
}

/* -------------------------------------------------------------------------- */
/* Cámara, demostración y modelo                                              */
/* -------------------------------------------------------------------------- */

async function toggleCamera() {
  if (state.transitioning) return;
  if (state.running) {
    await stopAllSafely({ announce: true });
    return;
  }
  await startCamera();
}

/** Detiene la fuente con un bloqueo de transición para evitar clics simultáneos. */
async function stopAllSafely(options = {}) {
  if (state.transitioning) return;
  state.transitioning = true;
  ui.setStartBusy(true);
  try {
    await stopAll(options);
  } finally {
    state.transitioning = false;
    ui.setStartBusy(false);
  }
}

async function handleDemoClick() {
  if (state.transitioning) return;
  await startDemo();
}

async function useRealCamera() {
  if (state.transitioning) return;
  await startCamera();
}

async function startCamera() {
  if (state.transitioning) return;
  if (state.running && state.source === 'camera') return;

  ui.hideAlert();
  state.transitioning = true;
  ui.setStartBusy(true);

  try {
    if (state.running) {
      await stopAll({ announce: false });
    }

    // Se comprueba el modelo después de cerrar otra fuente para que el aviso
    // no quede superpuesto sobre una demostración todavía activa.
    if (state.model === 'unavailable' || state.model === 'error') {
      showModelAlert({ focus: true });
      return;
    }

    ui.setCameraStatusBadge('Iniciando…', 'starting');
    setHint('Solicitando permiso y encendiendo la cámara…', 'info');
    await camera.start({ facingMode: 'environment' });

    if (!camera.active) {
      throw new Error('La cámara no entregó una pista activa.');
    }

    state.session += 1;
    resetTrackingState();
    state.source = 'camera';
    state.running = true;

    ui.setCameraRunning(true, 'camera');
    ui.showDemoBanner(false);
    ui.setCameraStatus('Activa', 'active');
    ui.setSwitchCameraEnabled(camera.hasMultipleCameras);
    ui.setFps('—', 'idle');
    ui.setLatency('—', 'idle');
    setHint(defaultRunningHint(), 'neutral');

    announce('Cámara activa. Apunta a un billete o moneda y mantén el teléfono estable.', {
      key: 'camera-start',
      critical: true,
      haptic: 'tap',
    });

    startLoop();
  } catch (error) {
    await stopAll({ announce: false });
    ui.setCameraStatus('Error', 'error');
    showCameraError(error, { focus: true });
  } finally {
    state.transitioning = false;
    ui.setStartBusy(false);
  }
}

async function startDemo() {
  if (state.transitioning) return;

  ui.hideAlert();
  state.transitioning = true;
  ui.setStartBusy(true);

  try {
    if (state.running) {
      await stopAll({ announce: false });
    }

    await demo.start();

    state.session += 1;
    resetTrackingState();
    state.source = 'demo';
    state.running = true;

    ui.setCameraRunning(true, 'demo');
    ui.showDemoBanner(true, demoBannerText());
    ui.setCameraStatus('Demo', 'demo');
    ui.setSwitchCameraEnabled(false);
    ui.setFps('Demo', 'demo');
    ui.setLatency('Simulada', 'demo');
    setHint(defaultRunningHint(), 'info');

    announce('Modo demostración activo. La escena, las detecciones y el dinero son simulados; no hay inferencia real sobre la cámara.', {
      key: 'demo-start',
      critical: true,
      haptic: 'tap',
    });

    startLoop();
  } catch (error) {
    console.error('[AFV] No se pudo iniciar la demostración:', error);
    await stopAll({ announce: false });
    ui.setCameraStatus('Error', 'error');
    setHint('No se pudo iniciar la escena simulada.', 'error');
    ui.showAlert({
      tone: 'error',
      title: 'No se pudo iniciar la demostración',
      message: 'Este navegador no permitió crear la escena simulada. Puedes intentarlo de nuevo o usar la cámara real.',
      actions: [
        { label: 'Reintentar demostración', variant: 'button--primary', onClick: () => void startDemo() },
        { label: 'Usar cámara real', onClick: () => void startCamera() },
      ],
      focus: true,
    });
    voice.speak('No se pudo iniciar la demostración.', {
      priority: 'critical',
      key: 'demo-error',
      force: true,
    });
    haptics.critical();
  } finally {
    state.transitioning = false;
    ui.setStartBusy(false);
  }
}

async function switchCamera() {
  if (state.transitioning || !state.running || state.source !== 'camera') return;

  state.transitioning = true;
  ui.setStartBusy(true);
  stopLoop();
  state.session += 1;

  try {
    await camera.switchCamera();
    resetTrackingState();
    ui.clearResult();
    ui.renderTracks([]);
    ui.updateTotal([]);
    ui.setCameraStatus('Activa', 'active');
    ui.setSwitchCameraEnabled(camera.hasMultipleCameras);
    setHint('Cámara cambiada. Vuelve a colocar la pieza dentro del marco.', 'success', 3500);
    announce('Cámara cambiada. Vuelve a colocar la pieza dentro del marco.', {
      key: 'camera-switched',
      critical: true,
      haptic: 'tap',
    });
    startLoop();
  } catch (error) {
    await stopAll({ announce: false });
    ui.setCameraStatus('Error', 'error');
    showCameraError(error, { focus: true });
  } finally {
    state.transitioning = false;
    ui.setStartBusy(false);
  }
}

async function stopAll({ announce: announceStop = true } = {}) {
  const previousSource = state.source;
  state.session += 1;
  stopLoop();
  state.running = false;
  state.source = null;

  try {
    await camera.stop();
  } catch {
    // La cámara pudo haberse detenido ya.
  }
  demo.stop();

  resetTrackingState();
  overlay.clear();
  clearTimeout(state.hintTimer);
  state.hintTimer = 0;

  ui.setCameraRunning(false);
  ui.showDemoBanner(false);
  ui.setCameraStatus(previousSource === 'error' ? 'Error' : 'Apagada', 'idle');
  ui.setSwitchCameraEnabled(false);
  ui.setFps('—', 'idle');
  ui.setLatency('—', 'idle');
  ui.clearResult();
  ui.renderTracks([]);
  ui.updateTotal([]);
  setHint(defaultOffHint(), 'neutral');

  voice.cancel();

  if (announceStop && previousSource) {
    announce(previousSource === 'demo' ? 'Demostración detenida.' : 'Cámara detenida.', {
      key: 'source-stopped',
      critical: true,
      haptic: 'tap',
    });
  }
}

function handleCameraEnded() {
  if (!state.running || state.source !== 'camera' || state.transitioning) return;

  state.transitioning = true;
  void (async () => {
    await stopAll({ announce: false });
    ui.setCameraStatus('Error', 'error');
    ui.showAlert({
      tone: 'error',
      title: 'La cámara se detuvo',
      message: 'La cámara se desconectó o el navegador la liberó. Cierra otras aplicaciones que la estén usando y vuelve a intentarlo.',
      actions: [
        { label: 'Reintentar cámara', variant: 'button--primary', onClick: () => void startCamera() },
        { label: 'Probar demostración', onClick: () => void startDemo() },
      ],
      focus: true,
    });
    voice.speak('La cámara se detuvo. Revisa los permisos y vuelve a intentarlo.', {
      priority: 'critical',
      key: 'camera-ended',
      force: true,
    });
    haptics.critical();
  })().finally(() => {
    state.transitioning = false;
    ui.setStartBusy(false);
  });
}

function showCameraError(error, { focus = true } = {}) {
  const camError = normalizeCameraError(error);
  const title = CAMERA_ERROR_TITLES[camError.code] || CAMERA_ERROR_TITLES.unknown;
  const message = camError.help ? `${camError.userMessage} ${camError.help}` : camError.userMessage;

  state.lastAnnouncementText = `${title}. ${camError.userMessage}`;
  ui.setLastAnnouncement(state.lastAnnouncementText);
  setHint(camError.userMessage, 'error');
  ui.showAlert({
    tone: 'error',
    title,
    message,
    actions: [
      { label: 'Reintentar cámara', variant: 'button--primary', onClick: () => void startCamera() },
      { label: 'Probar demostración', onClick: () => void startDemo() },
      { label: 'Ver ayuda', href: '#instrucciones', variant: 'button--outline' },
    ],
    focus,
  });

  voice.speak(`${title}. ${camError.userMessage}`, {
    priority: 'critical',
    key: 'camera-error',
    force: true,
  });
  haptics.critical();
}

async function loadModel({ manual = false } = {}) {
  if (!detector || state.model === 'loading') return;

  state.model = 'loading';
  state.modelError = null;
  state.modelInfo = null;
  state.modelAlertOpen = false;

  if (manual) {
    detector.dispose();
    ui.setModelStatus('Cargando…', 'loading', 'Reintentando cargar TensorFlow.js y el modelo.');
  } else {
    ui.setModelStatus('Cargando…', 'loading', 'Cargando TensorFlow.js y el modelo local.');
  }

  try {
    const info = await detector.load({
      onProgress: (progress) => {
        if (progress?.phase === 'download' && progress.percent > 0) {
          ui.setModelStatus(`Descargando ${progress.percent}%`, 'loading', 'Descargando los pesos del modelo.');
        } else if (progress?.phase === 'warmup') {
          ui.setModelStatus('Calentando…', 'loading', 'Preparando el modelo para la primera inferencia.');
        }
      },
    });

    state.model = 'ready';
    state.modelInfo = info;
    ui.setModelStatus('Listo', 'active', `Backend ${info.backend}. Entrada ${info.inputSize}.`);

    if (state.running && state.source === 'camera') {
      setHint(defaultRunningHint(), 'neutral');
    }
    if (state.running && state.source === 'demo') {
      ui.setDemoBannerText(demoBannerText());
    }
    if (state.modelAlertOpen && ui.alertVisible) {
      ui.hideAlert();
    }

    console.info(`[AFV] Modelo listo: backend ${info.backend}, entrada ${info.inputSize}.`);
  } catch (error) {
    state.model = 'unavailable';
    state.modelError = error;
    const detail = error?.message || 'No se encontró el modelo en ./model/model.json.';
    ui.setModelStatus('Sin modelo', 'error', `${detail} ${error?.detail || ''}`.trim());

    if (state.running && state.source === 'camera') {
      await stopAll({ announce: false });
      ui.setCameraStatus('Error', 'error');
      setHint('El modelo de detección no está disponible. Puedes probar la demostración.', 'warning');
    }

    if (state.running && state.source === 'demo') {
      ui.setDemoBannerText(demoBannerText());
    } else if (!ui.alertVisible) {
      showModelAlert({ focus: false });
    }

    console.warn('[AFV] Modelo no disponible:', error);
  }
}

function showModelAlert({ focus = false } = {}) {
  const isCrash = state.model === 'error';
  const detail = state.modelError?.message || 'No se encontró un modelo entrenado en ./model/model.json.';
  const title = isCrash ? 'El detector dejó de responder' : 'Todavía no hay un modelo entrenado';
  const message = isCrash
    ? `La inferencia se detuvo: ${detail} Recarga la página o vuelve a intentarlo. La demostración sigue disponible.`
    : `${detail} La app puede probarse ahora mismo con la escena simulada. Para usar la cámara, exporta tu modelo de TensorFlow.js a ./model/model.json y revisa la configuración de ./model/model-config.json.`;

  state.modelAlertOpen = true;
  ui.showAlert({
    tone: 'warning',
    title,
    message,
    actions: [
      { label: 'Probar demostración', variant: 'button--primary', onClick: () => void startDemo() },
      { label: 'Reintentar carga', onClick: () => void loadModel({ manual: true }) },
      { label: 'Guía de entrenamiento', href: './training/README.md', external: true, variant: 'button--outline' },
    ],
    focus,
  });

  if (focus) {
    state.lastAnnouncementText = `${title}. ${detail}`;
    ui.setLastAnnouncement(state.lastAnnouncementText);
    voice.speak(`${title}. ${detail}`, {
      priority: 'critical',
      key: 'model-unavailable',
      force: true,
    });
    haptics.warning();
  }
}

function demoBannerText() {
  if (state.model === 'ready') {
    return 'Modo demostración. El modelo real está cargado, pero esta escena y sus detecciones son simuladas.';
  }
  if (state.model === 'loading') {
    return 'Modo demostración. El modelo real se está cargando en segundo plano; las detecciones de esta escena son simuladas.';
  }
  return 'Modo demostración. No hay un modelo entrenado. La escena, las detecciones y el dinero son simulados.';
}

/* -------------------------------------------------------------------------- */
/* Bucle de inferencia                                                        */
/* -------------------------------------------------------------------------- */

function startLoop() {
  stopLoop();
  const session = state.session;
  state.loopActive = true;
  state.lastInferenceAt = 0;
  state.lastUiAt = 0;
  state.lastStatsAt = 0;
  state.fpsTimes = [];
  state.latencyEMA = 0;

  const tick = (now) => {
    if (!state.loopActive || !state.running || session !== state.session) return;
    state.raf = requestAnimationFrame(tick);
    if (state.inferenceBusy) return;
    if (now - state.lastInferenceAt < 1000 / APP.runtime.targetInferenceFps) return;

    state.lastInferenceAt = now;
    state.inferenceBusy = true;
    processFrame(now, session)
      .catch((error) => handleLoopError(error, session))
      .finally(() => {
        state.inferenceBusy = false;
      });
  };

  state.raf = requestAnimationFrame(tick);
}

function stopLoop() {
  state.loopActive = false;
  if (state.raf) {
    cancelAnimationFrame(state.raf);
    state.raf = 0;
  }
}

async function processFrame(now, session) {
  if (!state.running || session !== state.session) return;

  const video = ui.els.video;
  if (!video || video.readyState < 2 || !video.videoWidth) {
    setHint('Esperando la imagen de la cámara…', 'info', 2000);
    return;
  }

  const isDemo = state.source === 'demo';
  let detections = [];
  let latency = 0;

  if (isDemo) {
    const scene = demo.scene(now);
    if (scene.id !== state.demoSceneId) {
      state.demoSceneId = scene.id;
      resetTrackingState({ keepDemoScene: true });
      ui.clearResult();
      ui.renderTracks([]);
      ui.updateTotal([]);
      setHint('Escena simulada en movimiento. Observa cómo se anuncian las denominaciones.', 'info', 2800);
    }
    detections = demo.getDetections(now);
  } else {
    if (state.model !== 'ready') {
      if (state.model === 'loading' || state.model === 'idle') {
        ui.setModelStatus('Cargando…', 'loading', 'El modelo aún se está preparando.');
        setHint('Cargando el modelo de detección…', 'info', 2500);
      } else {
        ui.setModelStatus('Sin modelo', 'error', state.modelError?.message || '');
        setHint('El modelo de detección no está disponible.', 'warning', 4000);
      }
      return;
    }

    const startedAt = performance.now();
    try {
      detections = await detector.detect(video);
      state.inferenceErrors = 0;
    } catch (error) {
      if (session !== state.session || !state.running) return;
      await handleInferenceError(error);
      return;
    }

    if (session !== state.session || !state.running) return;

    latency = performance.now() - startedAt;
    state.latencyEMA = state.latencyEMA
      ? state.latencyEMA * 0.8 + latency * 0.2
      : latency;
  }

  if (session !== state.session || !state.running) return;

  const result = tracker.update(detections, now, {
    confidence: state.settings.confidence,
    stabilization: state.settings.stabilization,
    iouThreshold: APP.runtime.trackerIou,
    maxAgeMs: APP.runtime.trackerMaxAgeMs,
    distanceRatio: APP.runtime.trackerDistanceRatio,
  });

  overlay.draw(result.active);

  if (!isDemo && now - state.lastAnalysisAt >= APP.runtime.analysisIntervalMs) {
    state.lastAnalysisAt = now;
    state.analysis = analyzer.analyze();
  }

  updateCameraFrozen(now, isDemo);
  evaluateAlerts(now, detections, result, isDemo);

  if (state.mode === 'sum') {
    updateSumAnnouncements(now, result);
  } else {
    queueIndividualAnnouncements(now, result);
  }
  drainAnnouncementQueue(now);

  if (now - state.lastUiAt >= APP.runtime.resultUpdateIntervalMs) {
    state.lastUiAt = now;
    const latest = tracker.getLatestStable(now);
    if (latest) ui.updateResult(latest);
    else ui.clearResult();
    ui.renderTracks(result.stable);
    ui.updateTotal(result.stable);
  }

  updateStats(now, latency, isDemo);
}

async function handleLoopError(error, session) {
  if (session !== state.session) return;
  console.error('[AFV] Error en el bucle de inferencia:', error);
  state.inferenceBusy = false;
  stopLoop();
  setHint('La detección se detuvo por un error. Revisa la consola o recarga la página.', 'error');

  if (state.running) {
    await stopAllSafely({ announce: false });
    state.model = 'error';
    state.modelError = error;
    ui.setModelStatus('Error', 'error', error?.message || 'Error de inferencia.');
    ui.setCameraStatus('Error', 'error');
    ui.showAlert({
      tone: 'error',
      title: 'La detección se detuvo',
      message: 'Ocurrió un error al procesar la imagen. Recarga la página o prueba la escena simulada.',
      actions: [
        { label: 'Recargar app', variant: 'button--primary', onClick: () => window.location.reload() },
        { label: 'Probar demostración', onClick: () => void startDemo() },
      ],
      focus: true,
    });
    voice.speak('La detección se detuvo por un error. Recarga la página o prueba la demostración.', {
      priority: 'critical',
      key: 'loop-error',
      force: true,
    });
    haptics.critical();
  }
}

async function handleInferenceError(error) {
  state.inferenceErrors += 1;
  console.warn(`[AFV] Error de inferencia ${state.inferenceErrors}:`, error);

  if (state.inferenceErrors < APP.runtime.maxInferenceErrors) {
    setHint('No pude procesar la imagen. Reintentando…', 'warning', 3000);
    return;
  }

  await stopAllSafely({ announce: false });
  state.model = 'error';
  state.modelError = error;
  ui.setModelStatus('Error', 'error', error?.message || 'Error de inferencia.');
  ui.setCameraStatus('Error', 'error');
  ui.showAlert({
    tone: 'error',
    title: 'El detector dejó de responder',
    message: 'La inferencia falló varias veces seguidas. Recarga la página o prueba la demostración mientras revisas el modelo.',
    actions: [
      { label: 'Recargar app', variant: 'button--primary', onClick: () => window.location.reload() },
      { label: 'Probar demostración', onClick: () => void startDemo() },
    ],
    focus: true,
  });
  voice.speak('El detector dejó de responder. Recarga la página o prueba la demostración.', {
    priority: 'critical',
    key: 'inference-error',
    force: true,
  });
  haptics.critical();
}

/* -------------------------------------------------------------------------- */
/* Alertas de accesibilidad                                                   */
/* -------------------------------------------------------------------------- */

function evaluateAlerts(now, detections, result, isDemo) {
  if (isDemo) return;

  const analysis = state.analysis;
  const recentAnalysis = analysis && now - analysis.sampledAt < 2500;
  let raised = false;

  if (recentAnalysis) {
    const dark = analysis.luminance < APP.runtime.lowLightThreshold;
    if (dark) {
      if (!state.lowLightSince) state.lowLightSince = now;
      if (now - state.lowLightSince >= APP.runtime.lowLightAfterMs) {
        state.lowLightActive = true;
        raised = raiseCritical(
          'low-light',
          'Hay poca luz. Busca una lámpara o un lugar más iluminado para reconocer el billete.',
          {
            cooldown: APP.runtime.lowLightCooldownMs,
            hint: 'Hay poca luz. Acerca una lámpara o busca un lugar más iluminado.',
            tone: 'warning',
          },
        ) || raised;
      }
    } else if (analysis.luminance >= APP.runtime.lowLightRecover) {
      state.lowLightSince = 0;
      if (state.lowLightActive) {
        state.lowLightActive = false;
        setHint('La luz es suficiente. Puedes continuar.', 'success', 2600);
      }
    }
  }

  const hasLowConfidence = detections.some(
    (detection) => detection.score >= APP.runtime.lowConfidenceFloor
      && detection.score < state.settings.confidence,
  );

  if (!raised && result.stable.length === 0 && hasLowConfidence) {
    if (!state.lowConfidenceSince) state.lowConfidenceSince = now;
    if (now - state.lowConfidenceSince >= APP.runtime.lowConfidenceAfterMs) {
      raised = raiseCritical(
        'low-confidence',
        'Veo un objeto, pero no tengo suficiente confianza. Acércalo un poco y evita los reflejos.',
        {
          cooldown: APP.runtime.lowConfidenceCooldownMs,
          hint: 'Acerca la pieza y evita reflejos; todavía no tengo una lectura segura.',
          tone: 'warning',
          haptic: 'warning',
        },
      ) || raised;
    }
  } else {
    state.lowConfidenceSince = 0;
  }

  if (!raised && recentAnalysis && result.stable.length === 0 && detections.length === 0) {
    const hasDetail = analysis.detail >= APP.runtime.unrecognizedDetailThreshold
      && analysis.luminance >= APP.runtime.unrecognizedMinLuminance;

    if (hasDetail) {
      if (!state.noObjectSince) state.noObjectSince = now;
      if (now - state.noObjectSince >= APP.runtime.unrecognizedAfterMs) {
        raiseCritical(
          'unrecognized',
          'No reconozco este objeto. Intenta con un billete o una moneda de México, con buena luz y sin reflejos.',
          {
            cooldown: APP.runtime.unrecognizedCooldownMs,
            hint: 'No reconozco el objeto. Prueba con un billete o moneda de México.',
            tone: 'warning',
          },
        );
      }
    } else {
      state.noObjectSince = 0;
    }
  } else {
    state.noObjectSince = 0;
  }
}

function raiseCritical(key, text, { cooldown = 15000, hint = '', tone = 'warning', haptic = 'critical' } = {}) {
  const now = performance.now();
  const last = state.alertCooldowns.get(key) || 0;
  if (now - last < cooldown) return false;

  state.alertCooldowns.set(key, now);
  announce(text, { key: `alert-${key}`, critical: true, haptic });
  if (hint) setHint(hint, tone, 8000);
  return true;
}

function updateCameraFrozen(now, isDemo) {
  if (isDemo) return;

  if (document.visibilityState !== 'visible') {
    state.lastVideoTimeAt = now;
    return;
  }

  const video = ui.els.video;
  const currentTime = Number(video.currentTime);

  // Algunos navegadores exponen 0 hasta que el flujo está realmente activo.
  if (!Number.isFinite(currentTime) || currentTime <= 0) {
    state.lastVideoTimeAt = now;
    return;
  }

  if (currentTime !== state.lastVideoTime) {
    state.lastVideoTime = currentTime;
    state.lastVideoTimeAt = now;
    return;
  }

  if (!state.lastVideoTimeAt) {
    state.lastVideoTimeAt = now;
    return;
  }

  if (now - state.lastVideoTimeAt >= APP.runtime.cameraFrozenMs) {
    raiseCritical(
      'camera-frozen',
      'La imagen de la cámara parece congelada. Detén la cámara y vuelve a iniciarla.',
      {
        cooldown: APP.runtime.cameraFrozenCooldownMs,
        hint: 'La imagen parece congelada. Detén y vuelve a iniciar la cámara.',
        tone: 'error',
      },
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Anuncios                                                                   */
/* -------------------------------------------------------------------------- */

function queueIndividualAnnouncements(now, result) {
  const cooldown = state.settings.cooldown * 1000;
  const stable = [...result.stable].sort((a, b) => (a.stableAt - b.stableAt) || (a.id - b.id));

  for (const track of stable) {
    if (track.announced || track.queued) continue;

    // En la primera detección no hay un anuncio previo que esperar.
    const last = state.lastAnnouncedByKey.has(track.classKey)
      ? state.lastAnnouncedByKey.get(track.classKey)
      : Number.NEGATIVE_INFINITY;
    if (now - last < cooldown) continue;
    if (state.announceQueue.length >= APP.runtime.announcementQueueLimit) break;

    const cls = track.cls;
    if (!cls) continue;

    track.queued = true;
    state.lastAnnouncedByKey.set(track.classKey, now);
    state.announceQueue.push({
      track,
      text: `${track.demo ? 'Demostración: ' : ''}${cls.voice}.`,
    });
  }
}

function drainAnnouncementQueue(now) {
  if (!state.announceQueue.length || now < state.nextAnnounceAt) return;

  // La cola de voz ya tiene prioridad y evita atropellar anuncios normales.
  // Se espera a que termine para que cada denominación se escuche completa.
  if (voice?.isSupported && state.settings.voiceEnabled && voice.busy) return;

  const item = state.announceQueue.shift();
  const track = item?.track;
  if (!track || track.announced) return;

  if (now - track.lastSeen > APP.runtime.trackerMaxAgeMs) {
    track.queued = false;
    return;
  }

  track.queued = false;
  track.announced = true;
  state.nextAnnounceAt = now + APP.runtime.individualAnnouncementGapMs;

  announce(item.text, {
    key: `detection-${track.id}`,
    critical: false,
    haptic: 'success',
  });

  if (!track.demo) {
    setHint('Lectura estable. Escucha la denominación.', 'success', 2600);
  }
}

function updateSumAnnouncements(now, result) {
  const signature = [...result.stable]
    .sort((a, b) => a.id - b.id)
    .map((track) => `${track.id}:${track.classKey}`)
    .join('|');

  if (signature !== state.sumSignature) {
    state.sumSignature = signature;
    state.sumAnnouncedSignature = null;
    state.sumChangedAt = now;
  }

  if (signature === state.sumAnnouncedSignature) return;
  if (now - state.sumChangedAt < APP.runtime.totalAnnounceDebounceMs) return;
  if (state.lastTotalAnnounceAt && now - state.lastTotalAnnounceAt < APP.runtime.totalAnnounceCooldownMs) return;

  if (signature) {
    const composition = describeStable(result.stable);
    announce(`Total en escena: ${speakMoney(result.total)}. ${composition}`.trim(), {
      key: `total-${signature}`,
      critical: false,
      haptic: 'success',
    });
    state.sumAnnouncedSignature = signature;
    state.lastTotalAnnounceAt = now;
    state.sumHadObjects = true;
  } else if (state.sumHadObjects) {
    announce('No quedan objetos en escena. La suma está en cero pesos.', {
      key: 'total-empty',
      critical: false,
      haptic: 'warning',
    });
    state.sumAnnouncedSignature = signature;
    state.lastTotalAnnounceAt = now;
    state.sumHadObjects = false;
  }
}

function describeStable(stable) {
  const count = stable.length;
  if (!count) return 'No hay objetos estables.';

  const bills = stable.filter((track) => track.cls?.type === 'billete').length;
  const coins = count - bills;
  const parts = [];
  if (bills) parts.push(`${bills} ${bills === 1 ? 'billete' : 'billetes'}`);
  if (coins) parts.push(`${coins} ${coins === 1 ? 'moneda' : 'monedas'}`);
  return `${count} ${count === 1 ? 'objeto' : 'objetos'}: ${parts.join(' y ')}.`;
}

/** Vacía la cola de anuncios y libera las pistas que aún esperaban su turno. */
function clearAnnounceQueue() {
  for (const item of state.announceQueue) {
    if (item?.track) item.track.queued = false;
  }
  state.announceQueue = [];
  state.nextAnnounceAt = 0;
}

function announce(text, { key = '', critical = false, haptic = 'tap' } = {}) {
  if (!text) return;

  state.lastAnnouncementText = text;
  ui.setLastAnnouncement(text);

  if (critical) ui.announceAssertive(text);
  else ui.announcePolite(text);

  if (voice?.isSupported) {
    voice.speak(text, {
      key: key || text,
      priority: critical ? 'critical' : 'normal',
      force: critical,
    });
  }

  if (haptic === 'critical') haptics.critical();
  else if (haptic === 'warning') haptics.warning();
  else if (haptic === 'success') haptics.success();
  else if (haptic === 'tap') haptics.tap();
}

function repeatLastAnnouncement() {
  if (!state.lastAnnouncementText) {
    const message = 'Todavía no hay un anuncio para repetir. Inicia la cámara o la demostración.';
    ui.announceAssertive(message);
    voice.speak(message, {
      priority: 'critical',
      key: 'nothing-to-repeat',
      force: true,
      ignoreEnabled: true,
    });
    haptics.warning();
    return;
  }

  ui.setLastAnnouncement(state.lastAnnouncementText);
  ui.announcePolite(state.lastAnnouncementText);
  voice.speak(state.lastAnnouncementText, {
    priority: 'critical',
    key: 'repeat',
    force: true,
    ignoreEnabled: true,
  });
  haptics.tap();
}

function speakInstructions() {
  state.lastAnnouncementText = INSTRUCTIONS_TEXT;
  ui.setLastAnnouncement('Instrucciones de uso. Pulsa Repetir para escucharlas otra vez.');
  ui.announcePolite(INSTRUCTIONS_TEXT);
  voice.speak(INSTRUCTIONS_TEXT, {
    priority: 'critical',
    key: 'instructions',
    force: true,
    ignoreEnabled: true,
  });
  haptics.tap();
}

/* -------------------------------------------------------------------------- */
/* Modo y reinicio                                                            */
/* -------------------------------------------------------------------------- */

function setMode(mode) {
  const next = mode === 'sum' ? 'sum' : 'individual';
  if (next === state.mode) return;

  state.mode = next;
  ui.setMode(next);
  state.sumSignature = '';
  state.sumAnnouncedSignature = null;
  state.sumChangedAt = 0;
  state.lastTotalAnnounceAt = 0;
  state.sumHadObjects = false;
  clearAnnounceQueue();

  if (state.running) {
    const stable = tracker.getStable(performance.now());
    const latest = tracker.getLatestStable(performance.now());
    if (latest) ui.updateResult(latest);
    ui.renderTracks(stable);
    ui.updateTotal(stable);
    setHint(defaultRunningHint(), 'neutral');
  }

  announce(
    next === 'sum'
      ? 'Modo suma activo. Escucharás el total de todas las piezas estables en escena.'
      : 'Modo individual activo. Escucharás cada billete o moneda cuando la lectura sea estable.',
    { key: 'mode-change', critical: true, haptic: 'tap' },
  );
}

function resetScene({ announce: announceReset = true } = {}) {
  const now = performance.now();
  tracker.reset();
  analyzer.reset();
  state.analysis = null;
  state.lastAnalysisAt = 0;
  state.demoSceneId = state.source === 'demo' && demo ? demo.scene(now).id : '';
  state.lastAnnouncedByKey.clear();
  clearAnnounceQueue();
  state.sumSignature = '';
  state.sumAnnouncedSignature = null;
  state.sumChangedAt = 0;
  state.lastTotalAnnounceAt = 0;
  state.sumHadObjects = false;
  state.lowLightSince = 0;
  state.lowLightActive = false;
  state.lowConfidenceSince = 0;
  state.noObjectSince = 0;
  state.alertCooldowns.clear();
  state.lastUiAt = 0;
  state.inferenceErrors = 0;

  overlay.clear();
  ui.clearResult();
  ui.renderTracks([]);
  ui.updateTotal([]);

  if (state.running) setHint(defaultRunningHint(), 'neutral');

  if (announceReset) {
    announce(
      state.mode === 'sum'
        ? 'Suma reiniciada. Vuelve a colocar las piezas en escena para contar de nuevo.'
        : 'Lectura reiniciada. Vuelve a colocar la pieza en escena.',
      { key: 'scene-reset', critical: true, haptic: 'tap' },
    );
  }
}

function resetTrackingState({ keepDemoScene = false } = {}) {
  tracker.reset();
  analyzer.reset();
  state.analysis = null;
  state.lastAnalysisAt = 0;
  state.lastUiAt = 0;
  state.lastStatsAt = 0;
  state.fpsTimes = [];
  state.latencyEMA = 0;
  state.inferenceErrors = 0;
  if (!keepDemoScene) state.demoSceneId = '';
  state.lastAnnouncedByKey.clear();
  clearAnnounceQueue();
  state.sumSignature = '';
  state.sumAnnouncedSignature = null;
  state.sumChangedAt = 0;
  state.lastTotalAnnounceAt = 0;
  state.sumHadObjects = false;
  state.lowLightSince = 0;
  state.lowLightActive = false;
  state.lowConfidenceSince = 0;
  state.noObjectSince = 0;
  state.alertCooldowns.clear();
  state.lastVideoTime = -1;
  state.lastVideoTimeAt = 0;
  state.lastInferenceAt = 0;
}

/* -------------------------------------------------------------------------- */
/* Rendimiento, hints y PWA                                                   */
/* -------------------------------------------------------------------------- */

function updateStats(now, latency, isDemo) {
  if (isDemo) {
    if (now - state.lastStatsAt >= 1000) {
      state.lastStatsAt = now;
      ui.setFps('Demo', 'demo');
      ui.setLatency('Simulada', 'demo');
    }
    return;
  }

  state.fpsTimes.push(now);
  while (state.fpsTimes.length && now - state.fpsTimes[0] > APP.runtime.fpsWindowMs) {
    state.fpsTimes.shift();
  }

  if (now - state.lastStatsAt < 1000) return;
  state.lastStatsAt = now;

  const span = state.fpsTimes.length > 1
    ? state.fpsTimes[state.fpsTimes.length - 1] - state.fpsTimes[0]
    : 0;
  const fps = span > 0 ? ((state.fpsTimes.length - 1) * 1000) / span : 0;

  ui.setFps(fps > 0 ? `${Math.round(fps)} fps` : '—', fps > 0 ? 'active' : 'idle');
  ui.setLatency(
    state.latencyEMA > 0 ? `${Math.round(state.latencyEMA)} ms` : '—',
    state.latencyEMA > 0 ? 'active' : 'idle',
  );
  if (latency > 0 && state.latencyEMA === 0) {
    state.latencyEMA = latency;
  }
}

function defaultOffHint() {
  return 'Coloca el billete o la moneda dentro del marco y mantén el teléfono estable.';
}

function defaultRunningHint() {
  if (state.source === 'demo') {
    return 'Escena simulada en movimiento. Observa cómo se anuncian las denominaciones.';
  }
  if (state.model === 'loading' || state.model === 'idle') {
    return 'Cargando el modelo de detección. La cámara ya está activa.';
  }
  if (state.model !== 'ready') {
    return 'El modelo no está disponible. Detén la cámara y prueba la demostración.';
  }
  return 'Coloca el billete o la moneda dentro del marco y mantén el teléfono estable.';
}

function setHint(text, tone = 'neutral', temporaryMs = 0) {
  if (!ui) return;
  window.clearTimeout(state.hintTimer);
  state.hintTimer = 0;
  ui.setCameraHint(text, tone);

  if (temporaryMs > 0) {
    state.hintTimer = window.setTimeout(() => {
      state.hintTimer = 0;
      if (!state.running) {
        ui.setCameraHint(defaultOffHint(), 'neutral');
      } else {
        ui.setCameraHint(defaultRunningHint(), 'neutral');
      }
    }, temporaryMs);
  }
}

function updateOnlineStatus() {
  ui.setOffline(!navigator.onLine);
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

  try {
    const registration = await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
    state.swRegistration = registration;

    if (registration.waiting) {
      state.updateReady = true;
      ui.setUpdateAvailable(true);
    }

    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          state.updateReady = true;
          ui.setUpdateAvailable(true);
        }
      });
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!state.reloadingForUpdate) return;
      state.reloadingForUpdate = false;
      window.location.reload();
    });

    // En la primera visita, espera a que el worker activo controle la página
    // antes de descargar el modelo. Así el modelo queda en la caché del SW.
    if (!navigator.serviceWorker.controller) {
      await Promise.race([
        navigator.serviceWorker.ready.catch(() => null),
        new Promise((resolve) => window.setTimeout(resolve, 4000)),
      ]);
    }
  } catch (error) {
    console.warn('[AFV] No se pudo registrar el service worker:', error);
  }
}

function applyServiceWorkerUpdate() {
  const waiting = state.swRegistration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }

  state.reloadingForUpdate = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });

  // Respaldo por si el navegador no emite controllerchange.
  window.setTimeout(() => {
    if (state.reloadingForUpdate) {
      state.reloadingForUpdate = false;
      window.location.reload();
    }
  }, 2500);
}
