/**
 * Análisis ligero del fotograma para alertas de accesibilidad.
 *
 * No intenta reemplazar al detector: solo mide luminancia, contraste, detalle
 * y movimiento en una miniatura de 64 × 48. Sirve para avisar de poca luz,
 * objetos no reconocidos y una imagen congelada sin añadir carga perceptible.
 */

const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 48;
const DARK_PIXEL = 42;

export class FrameAnalyzer {
  constructor(video) {
    if (!(video instanceof HTMLVideoElement)) {
      throw new TypeError('FrameAnalyzer necesita un <video>.');
    }

    this.video = video;
    this.canvas = document.createElement('canvas');
    this.canvas.width = SAMPLE_WIDTH;
    this.canvas.height = SAMPLE_HEIGHT;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    this._previous = null;
  }

  reset() {
    this._previous = null;
  }

  /**
   * Mide el fotograma actual.
   * @returns {{luminance:number, variance:number, darkRatio:number, detail:number, motion:number, sampledAt:number}|null}
   */
  analyze() {
    const video = this.video;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
    if (!this.ctx) return null;

    let image;
    try {
      this.ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      image = this.ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    } catch {
      // El video aún no expone un fotograma legible (p. ej. justo al iniciar).
      return null;
    }

    const pixels = image.data;
    const count = SAMPLE_WIDTH * SAMPLE_HEIGHT;
    const luma = new Float32Array(count);

    let sum = 0;
    let sumSquares = 0;
    let dark = 0;

    for (let index = 0; index < count; index += 1) {
      const offset = index * 4;
      // Luminancia relativa ITU-R BT.709.
      const value = pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722;
      luma[index] = value;
      sum += value;
      sumSquares += value * value;
      if (value < DARK_PIXEL) dark += 1;
    }

    const luminance = sum / count;
    const variance = Math.max(0, sumSquares / count - luminance * luminance);
    const darkRatio = dark / count;

    // Gradiente horizontal y vertical en el interior de la miniatura.
    let detailSum = 0;
    let detailCount = 0;
    for (let y = 1; y < SAMPLE_HEIGHT - 1; y += 1) {
      for (let x = 1; x < SAMPLE_WIDTH - 1; x += 1) {
        const index = y * SAMPLE_WIDTH + x;
        const dx = Math.abs(luma[index] - luma[index - 1]);
        const dy = Math.abs(luma[index] - luma[index - SAMPLE_WIDTH]);
        detailSum += dx + dy;
        detailCount += 2;
      }
    }
    const detail = detailCount ? detailSum / detailCount : 0;

    // Movimiento medio respecto al análisis anterior.
    let motion = 0;
    if (this._previous) {
      let diff = 0;
      for (let index = 0; index < count; index += 1) {
        diff += Math.abs(luma[index] - this._previous[index]);
      }
      motion = diff / count;
    }
    this._previous = luma;

    return {
      luminance: Math.round(luminance * 10) / 10,
      variance: Math.round(variance * 10) / 10,
      darkRatio: Math.round(darkRatio * 1000) / 1000,
      detail: Math.round(detail * 100) / 100,
      motion: Math.round(motion * 100) / 100,
      sampledAt: performance.now(),
    };
  }

  dispose() {
    this._previous = null;
    this.canvas.width = 1;
    this.canvas.height = 1;
  }
}
