/**
 * Escena simulada para el modo demostración.
 *
 * Dibuja billetes y monedas estilizados en un lienzo, los transmite al elemento
 * <video> mediante captureStream() y devuelve las cajas que el detector de
 * demostración debe mostrar. Es una simulación explícita: no pretende sustituir
 * al modelo real ni afirmar que hay una inferencia de IA en funcionamiento.
 */

import { CLASSES, CLASS_ORDER, DEMO_SCENES, APP } from './config.js';
import { clamp01, playVideoWithTimeout, prefersReducedMotion } from './utils.js';

const WIDTH = 1280;
const HEIGHT = 720;

function hexToRgb(hex) {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((char) => char + char).join('') : clean;
  const value = Number.parseInt(full, 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function shade(hex, amount) {
  const { r, g, b } = hexToRgb(hex);
  const mix = amount >= 0 ? 255 : 0;
  const ratio = Math.abs(amount);
  const channel = (value) => Math.round(value + (mix - value) * ratio);
  return `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
}

function roundedRect(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class DemoScene {
  constructor(video) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.ctx = this.canvas.getContext('2d');
    this.stream = null;
    this.running = false;
    this.raf = 0;
    this.lastDrawAt = 0;
    this.sceneStartedAt = 0;
    this._reducedMotion = prefersReducedMotion();
  }

  get active() {
    return this.running && Boolean(this.stream?.active);
  }

  async start() {
    if (!this.canvas.captureStream) {
      throw new Error('Este navegador no permite crear una escena simulada en video.');
    }

    this.running = true;
    this.sceneStartedAt = performance.now();
    this.stream = this.canvas.captureStream(15);
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;

    // Se dibuja un primer fotograma antes de reproducir. Chrome necesita al
    // menos un frame en el flujo del lienzo para resolver video.play().
    const now = performance.now();
    this.draw(now);
    this.lastDrawAt = now;

    try {
      await playVideoWithTimeout(this.video, 6000);
    } catch {
      this.stop();
      throw new Error('No fue posible reproducir la escena simulada.');
    }

    this.loop(performance.now());
  }

  stop() {
    this.running = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Pista ya detenida.
        }
      }
      this.stream = null;
    }
    try {
      this.video.pause();
    } catch {
      // Sin fuente de video.
    }
    if (this.video.srcObject) this.video.srcObject = null;
  }

  loop = (now) => {
    if (!this.running) return;
    if (now - this.lastDrawAt >= 1000 / 15) {
      this.draw(now);
      this.lastDrawAt = now;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Devuelve la escena activa y su identificador de ciclo. */
  scene(now = performance.now()) {
    const elapsed = Math.max(0, now - this.sceneStartedAt);
    const duration = APP.runtime.demoSceneDurationMs;
    const cycle = Math.floor(elapsed / duration);
    const index = cycle % DEMO_SCENES.length;
    const local = (elapsed % duration) / duration;
    return {
      ...DEMO_SCENES[index],
      index,
      cycle,
      local,
      id: `demo-${index}-${cycle}`,
    };
  }

  _geometry(object, index, now) {
    const reduced = this._reducedMotion;
    const floatPx = reduced ? 0 : Math.sin(now / 950 + index * 1.7) * 8;
    const angle = (object.rot || 0) + (reduced ? 0 : Math.sin(now / 1200 + index * 1.3) * 1.2);
    const cx = (object.x + object.w / 2) * WIDTH;
    const cy = (object.y + object.h / 2) * HEIGHT + floatPx;
    const bw = object.w * WIDTH;
    const bh = object.h * HEIGHT;
    const rad = (angle * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));
    const aabbW = bw * absCos + bh * absSin;
    const aabbH = bw * absSin + bh * absCos;

    return {
      cx,
      cy,
      bw,
      bh,
      rad,
      angle,
      box: {
        x: clamp01((cx - aabbW / 2) / WIDTH),
        y: clamp01((cy - aabbH / 2) / HEIGHT),
        w: clamp01(aabbW / WIDTH),
        h: clamp01(aabbH / HEIGHT),
      },
    };
  }

  /** Detecciones simuladas perfectamente alineadas con lo dibujado. */
  getDetections(now = performance.now()) {
    const scene = this.scene(now);
    return scene.objects.map((object, index) => {
      const geometry = this._geometry(object, index, now);
      const score = Math.min(0.97, 0.9 + Math.sin(now / 700 + index * 2.1) * 0.035);
      return {
        classKey: object.key,
        classId: CLASS_ORDER.indexOf(object.key),
        score,
        box: geometry.box,
        demo: true,
        sceneId: scene.id,
      };
    });
  }

  draw(now = performance.now()) {
    const ctx = this.ctx;
    const scene = this.scene(now);

    this._drawBackground(now);

    scene.objects.forEach((object, index) => {
      const cls = CLASSES[object.key];
      if (!cls) return;
      const geometry = this._geometry(object, index, now);
      if (cls.type === 'moneda') {
        this._drawCoin(geometry, cls);
      } else {
        this._drawBill(geometry, cls);
      }
    });

    // Rótulo de seguridad visual: deja claro que no es una escena real.
    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
    roundedRect(ctx, WIDTH / 2 - 210, HEIGHT - 54, 420, 34, 17);
    ctx.fill();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.font = '600 15px Lexend, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ESCENA SIMULADA · MODO DEMOSTRACIÓN', WIDTH / 2, HEIGHT - 37);
    ctx.restore();

    // Transición breve entre escenas para que el cambio no sea brusco.
    if (scene.local < 0.035 && !this._reducedMotion) {
      ctx.save();
      ctx.globalAlpha = 0.5 * (1 - scene.local / 0.035);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.restore();
    }
  }

  _drawBackground(now) {
    const ctx = this.ctx;
    const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    gradient.addColorStop(0, '#26344A');
    gradient.addColorStop(0.55, '#111C30');
    gradient.addColorStop(1, '#070B14');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Textura sutil de escritorio.
    ctx.save();
    ctx.globalAlpha = 0.055;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    for (let i = -2; i < 14; i += 1) {
      const x = i * 140 + (now / 90) % 140;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x - 220, HEIGHT);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.strokeStyle = '#F5C542';
    ctx.lineWidth = 1;
    for (let y = 90; y < HEIGHT; y += 120) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(WIDTH, y);
      ctx.stroke();
    }
    ctx.restore();

    const vignette = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, HEIGHT * 0.2, WIDTH / 2, HEIGHT / 2, HEIGHT * 0.82);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Marca de agua diagonal.
    ctx.save();
    ctx.translate(WIDTH * 0.72, HEIGHT * 0.32);
    ctx.rotate(-0.32);
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 170px Lexend, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DEMO', 0, 0);
    ctx.restore();
  }

  _drawBill(geometry, cls) {
    const ctx = this.ctx;
    const { cx, cy, bw, bh, rad } = geometry;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 14;

    const noteGradient = ctx.createLinearGradient(-bw / 2, -bh / 2, bw / 2, bh / 2);
    noteGradient.addColorStop(0, shade(cls.tint, 0.22));
    noteGradient.addColorStop(0.52, cls.tint);
    noteGradient.addColorStop(1, shade(cls.tint, -0.24));
    ctx.fillStyle = noteGradient;
    roundedRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.07);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.lineWidth = Math.max(4, bh * 0.025);
    ctx.strokeStyle = 'rgba(255, 248, 220, 0.92)';
    ctx.stroke();

    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    roundedRect(ctx, -bw / 2 + bh * 0.08, -bh / 2 + bh * 0.08, bw - bh * 0.16, bh - bh * 0.16, bh * 0.04);
    ctx.stroke();

    // Guilloches y elementos de seguridad estilizados.
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.ellipse(-bw * 0.02, 0, bw * (0.18 + i * 0.05), bh * (0.16 + i * 0.05), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(bw * 0.06, -bh / 2 + 8);
    ctx.lineTo(bw * 0.06, bh / 2 - 8);
    ctx.stroke();
    ctx.restore();

    // Retrato abstracto.
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-bw * 0.3, 0, bh * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.max(11, bh * 0.065)}px Lexend, Segoe UI, sans-serif`;
    ctx.fillText('BANCO DE MÉXICO', -bw * 0.05, -bh * 0.36);

    ctx.textAlign = 'right';
    ctx.font = `700 ${Math.max(24, bh * 0.31)}px Lexend, Segoe UI, sans-serif`;
    ctx.fillText(cls.short, bw * 0.43, bh * 0.02);

    ctx.textAlign = 'center';
    ctx.font = `600 ${Math.max(10, bh * 0.055)}px Lexend, Segoe UI, sans-serif`;
    ctx.fillText('MÉXICO', 0, bh * 0.36);

    // Sello DEMO tenue sobre el billete.
    ctx.save();
    ctx.rotate(-0.18);
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${bh * 0.36}px Lexend, Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DEMO', 0, 0);
    ctx.restore();

    ctx.restore();
  }

  _drawCoin(geometry, cls) {
    const ctx = this.ctx;
    const { cx, cy, bw, bh, rad } = geometry;
    const radius = Math.min(bw, bh) / 2;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);

    const isBimetal = cls.value === 20;
    const isSilver = cls.value === 1 || cls.value === 2;
    const outerLight = isSilver ? '#E2E8F0' : '#FFE07A';
    const outerDark = isSilver ? '#94A3B8' : '#B8860B';

    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 12;

    const coinGradient = ctx.createRadialGradient(-radius * 0.28, -radius * 0.32, radius * 0.1, 0, 0, radius);
    coinGradient.addColorStop(0, outerLight);
    coinGradient.addColorStop(0.62, isSilver ? '#CBD5E1' : '#F5C542');
    coinGradient.addColorStop(1, outerDark);
    ctx.fillStyle = coinGradient;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.lineWidth = Math.max(4, radius * 0.06);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.stroke();

    if (isBimetal) {
      const inner = ctx.createRadialGradient(-radius * 0.2, -radius * 0.2, radius * 0.05, 0, 0, radius * 0.66);
      inner.addColorStop(0, '#F8FAFC');
      inner.addColorStop(1, '#CBD5E1');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.66, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.stroke();
    } else {
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.32)';
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.76, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.max(18, radius * 0.62)}px Lexend, Segoe UI, sans-serif`;
    ctx.fillText(cls.short, 0, radius * 0.02);

    ctx.font = `600 ${Math.max(9, radius * 0.16)}px Lexend, Segoe UI, sans-serif`;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillText('MÉXICO', 0, radius * 0.5);

    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 ${radius * 0.2}px Lexend, Segoe UI, sans-serif`;
    ctx.fillText('DEMO', 0, -radius * 0.52);
    ctx.restore();

    ctx.restore();
  }
}
