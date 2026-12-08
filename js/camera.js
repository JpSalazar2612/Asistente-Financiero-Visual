/**
 * Módulo de cámara. Solicita la cámara trasera en móvil, libera los recursos
 * al detener y traduce los errores del navegador a mensajes accionables.
 */

import { playVideoWithTimeout } from './utils.js';

export class CameraError extends Error {
  constructor(code, userMessage, help = '') {
    super(userMessage);
    this.name = 'CameraError';
    this.code = code;
    this.userMessage = userMessage;
    this.help = help;
  }
}

/** Convierte un error nativo de getUserMedia en un CameraError en español. */
export function normalizeCameraError(error) {
  if (error instanceof CameraError) return error;

  const name = error?.name || '';
  const insecure = !window.isSecureContext;

  if (insecure) {
    return new CameraError(
      'insecure',
      'La cámara solo funciona en HTTPS o en localhost.',
      'Abre la app desde https:// o desde http://localhost. En un teléfono, usa un túnel HTTPS o publica la app en GitHub Pages, Netlify o Vercel.',
    );
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return new CameraError(
      'permission',
      'No diste permiso para usar la cámara o el permiso fue bloqueado.',
      'Toca el ícono de la cámara en la barra de direcciones, permite el acceso y vuelve a intentarlo. En Android revisa Ajustes › Aplicaciones › Chrome › Permisos › Cámara.',
    );
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return new CameraError(
      'notfound',
      'No se encontró ninguna cámara disponible.',
      'Conecta una cámara o abre la app en un teléfono. Mientras tanto puedes probar la escena simulada.',
    );
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return new CameraError(
      'busy',
      'La cámara está siendo usada por otra aplicación.',
      'Cierra otras apps o pestañas que usen la cámara, como videollamadas o la app de cámara, y vuelve a intentarlo.',
    );
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return new CameraError(
      'constraints',
      'La cámara disponible no admite la configuración solicitada.',
      'Se intentará con una configuración más sencilla. Si persiste, cambia de cámara o usa la escena simulada.',
    );
  }

  if (name === 'SecurityError') {
    return new CameraError(
      'insecure',
      'El navegador bloqueó la cámara por seguridad.',
      'La cámara requiere HTTPS o localhost. Revisa la barra de direcciones y los permisos del sitio.',
    );
  }

  if (name === 'AbortError') {
    return new CameraError(
      'aborted',
      'La solicitud de cámara se interrumpió.',
      'Vuelve a intentarlo. Si el problema continúa, recarga la página.',
    );
  }

  return new CameraError(
    'unknown',
    'No fue posible iniciar la cámara.',
    'Revisa los permisos del navegador, cierra otras aplicaciones que usen la cámara y vuelve a intentarlo.',
  );
}

export class CameraController {
  constructor(video, { onTrackEnded } = {}) {
    if (!(video instanceof HTMLVideoElement)) {
      throw new TypeError('CameraController necesita un elemento <video>.');
    }

    this.video = video;
    this.onTrackEnded = onTrackEnded || (() => {});
    this.stream = null;
    this.facingMode = 'environment';
    this._stopping = false;
    this._playToken = 0;
  }

  get active() {
    return Boolean(
      this.stream
      && this.stream.active
      && this.stream.getVideoTracks().some((track) => track.readyState === 'live'),
    );
  }

  get hasMultipleCameras() {
    return this._videoInputs?.length > 1;
  }

  async listVideoInputs() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this._videoInputs = devices.filter((device) => device.kind === 'videoinput');
      return this._videoInputs;
    } catch {
      return [];
    }
  }

  /**
   * Inicia la cámara.
   * @param {{ facingMode?: 'environment'|'user', deviceId?: string }} options
   */
  async start(options = {}) {
    if (!window.isSecureContext) {
      throw new CameraError(
        'insecure',
        'La cámara solo funciona en HTTPS o en localhost.',
        'Abre la app desde https:// o desde http://localhost. En un teléfono, usa un túnel HTTPS o publica la app en GitHub Pages, Netlify o Vercel. También puedes usar la escena simulada.',
      );
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError(
        'unsupported',
        'Este navegador no permite acceder a la cámara desde la web.',
        'Actualiza Chrome o usa otro navegador compatible. La app también puede probarse en modo demostración.',
      );
    }

    if (options.facingMode === 'environment' || options.facingMode === 'user') {
      this.facingMode = options.facingMode;
    }

    await this.stop();
    this._stopping = false;

    const baseVideo = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 },
    };

    const primaryConstraints = options.deviceId
      ? { ...baseVideo, deviceId: { exact: options.deviceId } }
      : { ...baseVideo, facingMode: { ideal: this.facingMode } };

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: primaryConstraints });
    } catch (firstError) {
      // Algunos equipos no aceptan facingMode o frameRate; se reintenta simple.
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: options.deviceId
            ? { deviceId: { exact: options.deviceId } }
            : { facingMode: this.facingMode },
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } catch {
          throw normalizeCameraError(firstError);
        }
      }
    }

    this.stream = stream;
    const track = stream.getVideoTracks()[0];

    if (!track) {
      this.stop();
      throw new CameraError(
        'notfound',
        'La cámara no entregó una pista de video.',
        'Cierra otras aplicaciones y vuelve a intentarlo. También puedes usar la escena simulada.',
      );
    }

    const settings = track.getSettings?.() || {};
    if (settings.facingMode === 'environment' || settings.facingMode === 'user') {
      this.facingMode = settings.facingMode;
    }

    track.addEventListener('ended', () => {
      // Una pista antigua puede terminar después de cambiar de cámara. Solo se
      // notifica si sigue siendo la pista del flujo actual.
      if (this._stopping || this.stream !== stream) return;
      if (stream.getVideoTracks()[0] !== track) return;
      this.onTrackEnded();
    });

    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;

    try {
      await playVideoWithTimeout(this.video, 6000);
      await this._waitForVideoReady();
    } catch {
      await this.stop();
      throw new CameraError(
        'playback',
        'La cámara se encendió, pero el video no pudo reproducirse.',
        'Toca de nuevo el botón de inicio. Si persiste, recarga la página o prueba otro navegador.',
      );
    }

    await this.listVideoInputs();
    return { stream, track, facingMode: this.facingMode };
  }

  /** Espera a que el video tenga dimensiones reales antes de inferir. */
  async _waitForVideoReady() {
    const token = ++this._playToken;

    if (this.video.readyState >= 1 && this.video.videoWidth > 0) {
      return;
    }

    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('Tiempo de espera agotado al iniciar el video.'));
      }, 9000);

      const onReady = () => {
        if (token !== this._playToken) return;
        cleanup();
        resolve();
      };

      const onError = () => {
        cleanup();
        reject(new Error('El video de la cámara produjo un error.'));
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        this.video.removeEventListener('loadedmetadata', onReady);
        this.video.removeEventListener('canplay', onReady);
        this.video.removeEventListener('error', onError);
      };

      this.video.addEventListener('loadedmetadata', onReady);
      this.video.addEventListener('canplay', onReady);
      this.video.addEventListener('error', onError);
    });
  }

  /** Detiene todas las pistas y libera la cámara. */
  async stop() {
    this._stopping = true;
    this._playToken += 1;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // La pista ya estaba detenida.
        }
      }
      this.stream = null;
    }

    try {
      this.video.pause();
    } catch {
      // Algunos navegadores no permiten pausar un video sin fuente.
    }

    if (this.video.srcObject) {
      this.video.srcObject = null;
    }

    this._stopping = false;
  }

  /** Alterna entre cámara trasera y frontal (o entre dispositivos disponibles). */
  async switchCamera() {
    const nextFacing = this.facingMode === 'environment' ? 'user' : 'environment';
    return this.start({ facingMode: nextFacing });
  }
}
