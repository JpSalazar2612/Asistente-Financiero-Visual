/**
 * Dibujo de cajas de detección sobre el video.
 *
 * El video se muestra con object-fit: cover. Para que las cajas coincidan con
 * la imagen visible se calcula la escala y el desplazamiento que aplica el
 * navegador, en lugar de estirar las coordenadas normalizadas al marco.
 * El lienzo se ajusta al devicePixelRatio para que el trazo sea nítido.
 */

import { formatPercent } from './utils.js';

const MAX_LABELS = 8;

export class OverlayRenderer {
  constructor(canvas, video, frame) {
    if (!(canvas instanceof HTMLCanvasElement)) {
      throw new TypeError('OverlayRenderer necesita un <canvas>.');
    }
    if (!(video instanceof HTMLVideoElement)) {
      throw new TypeError('OverlayRenderer necesita un <video>.');
    }

    this.canvas = canvas;
    this.video = video;
    this.frame = frame || canvas.parentElement;
    this.ctx = canvas.getContext('2d');
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this._resizeObserver = null;

    this.resize = this.resize.bind(this);
    this._observe();
    window.addEventListener('resize', this.resize, { passive: true });
    window.visualViewport?.addEventListener('resize', this.resize, { passive: true });
    this.resize();
  }

  _observe() {
    if (!this.frame || typeof ResizeObserver === 'undefined') return;
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.frame);
  }

  resize() {
    if (!this.canvas || !this.frame) return;
    const rect = this.frame.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));

    if (width === this.width && height === this.height && dpr === this.dpr) return;

    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.clear();
  }

  /** Calcula el rectángulo que ocupa el video dentro del marco con object-fit: cover. */
  _videoRect() {
    const width = this.width || this.frame?.clientWidth || 1;
    const height = this.height || this.frame?.clientHeight || 1;
    const videoWidth = this.video.videoWidth || 1280;
    const videoHeight = this.video.videoHeight || 720;
    const scale = Math.max(width / videoWidth, height / videoHeight);
    const displayWidth = videoWidth * scale;
    const displayHeight = videoHeight * scale;

    return {
      x: (width - displayWidth) / 2,
      y: (height - displayHeight) / 2,
      width: displayWidth,
      height: displayHeight,
    };
  }

  /**
   * @param {Array<{box:{x:number,y:number,w:number,h:number}, classKey:string, score:number, scoreAvg?:number, stable?:boolean, demo?:boolean, cls?:object}>} tracks
   */
  draw(tracks = []) {
    if (!this.ctx) return;
    if (!this.width || !this.height) this.resize();

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    if (!tracks.length) return;

    const source = this.video;
    if (source.readyState < 2 && !source.videoWidth) return;

    const rect = this._videoRect();
    const visible = [];
    const pad = 46;

    for (const track of tracks) {
      if (!track?.box) continue;
      const x = rect.x + track.box.x * rect.width;
      const y = rect.y + track.box.y * rect.height;
      const w = track.box.w * rect.width;
      const h = track.box.h * rect.height;

      if (x + w < -pad || y + h < -pad || x > this.width + pad || y > this.height + pad) continue;

      visible.push({ track, x, y, w, h });
    }

    // Primero las cajas no estabilizadas, para que las estables queden encima.
    visible.sort((a, b) => Number(a.track.stable) - Number(b.track.stable));

    const fontSize = Math.max(12, Math.min(15, this.width / 54));
    const labelHeight = Math.round(fontSize + 10);
    let labelsDrawn = 0;

    for (const item of visible) {
      const { track, x, y, w, h } = item;
      const stable = Boolean(track.stable);
      const demo = Boolean(track.demo);

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Contorno oscuro para que la caja se lea sobre cualquier imagen.
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.88)';
      ctx.lineWidth = stable ? 6.5 : 4;
      ctx.setLineDash(stable ? [] : [8, 5]);
      ctx.strokeRect(x, y, w, h);

      ctx.strokeStyle = stable ? '#F5C542' : '#F8FAFC';
      ctx.lineWidth = stable ? 3.5 : 1.75;
      ctx.strokeRect(x, y, w, h);
      ctx.restore();

      // Las cajas inestables solo muestran el contorno discontinuo. La etiqueta
      // aparece cuando la lectura se estabiliza, para no tapar la imagen con
      // textos que cambian en cada fotograma.
      if (!stable) continue;
      if (labelsDrawn >= MAX_LABELS) continue;
      if (w < 34 || h < 24) continue;

      const cls = track.cls;
      const label = cls
        ? `${demo ? 'DEMO · ' : ''}${cls.typeLabel} ${cls.short} · ${formatPercent(track.scoreAvg ?? track.score)}`
        : `${demo ? 'DEMO · ' : ''}${track.classKey}`;

      drawLabel(ctx, label, {
        x,
        y,
        w,
        h,
        fontSize,
        labelHeight,
        stable,
        demo,
        frameWidth: this.width,
        frameHeight: this.height,
      });
      labelsDrawn += 1;
    }
  }

  clear() {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  destroy() {
    window.removeEventListener('resize', this.resize);
    window.visualViewport?.removeEventListener('resize', this.resize);
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this.clear();
  }
}

function drawLabel(ctx, text, { x, y, fontSize, labelHeight, stable, demo, frameWidth, frameHeight }) {
  ctx.save();
  ctx.font = `650 ${fontSize}px Lexend, "Segoe UI", sans-serif`;
  const padding = 7;
  const textWidth = ctx.measureText(text).width;

  // La etiqueta nunca sale del marco. Si el texto no cabe, se recorta con
  // puntos suspensivos; el contenido completo sigue disponible en Resultados.
  const frameLimit = Math.max(1, frameWidth - 12);
  const desiredWidth = Math.ceil(textWidth) + padding * 2;
  const labelWidth = Math.min(desiredWidth, frameLimit);
  const labelX = Math.max(6, Math.min(x, frameWidth - labelWidth - 6));
  let labelY = y - labelHeight - 3;
  if (labelY < 4) labelY = y + 4;
  const maxY = Math.max(4, frameHeight - labelHeight - 4);
  labelY = Math.max(4, Math.min(labelY, maxY));

  ctx.fillStyle = stable ? 'rgba(15, 23, 42, 0.94)' : 'rgba(2, 6, 23, 0.82)';
  roundRect(ctx, labelX, labelY, labelWidth, labelHeight, 6);
  ctx.fill();

  ctx.strokeStyle = stable ? '#F5C542' : 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = stable ? 2 : 1;
  ctx.stroke();

  if (demo) {
    ctx.strokeStyle = 'rgba(245, 197, 66, 0.9)';
    ctx.setLineDash([4, 3]);
    ctx.stroke();
  }

  const available = Math.max(0, labelWidth - padding * 2);
  const displayText = fitText(ctx, text, available);
  ctx.fillStyle = stable ? '#FFFFFF' : '#E2E8F0';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(displayText, labelX + padding, labelY + labelHeight / 2 + 0.5);
  ctx.restore();
}

/** Recorta un texto con puntos suspensivos sin salir del ancho disponible. */
function fitText(ctx, text, maxWidth) {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;

  const ellipsis = '…';
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, middle)}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return low > 0 ? `${text.slice(0, low)}${ellipsis}` : '';
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
