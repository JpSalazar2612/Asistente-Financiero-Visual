/**
 * Seguimiento de objetos y estabilización.
 *
 * Reglas principales:
 *  - Una detección debe mantenerse varios fotogramas seguidos para ser estable.
 *  - Cada objeto recibe un identificador y solo se cuenta una vez.
 *  - El total se calcula con los objetos estables presentes en escena.
 *  - El emparejamiento usa IoU y, como respaldo, distancia entre centros para
 *    tolerar movimiento rápido sin duplicar el mismo billete o moneda.
 */

import { CLASSES } from './config.js';
import { clamp01 } from './utils.js';

/** Intersección sobre unión de dos cajas normalizadas {x,y,w,h}. */
export function iouBoxes(a, b) {
  if (!a || !b) return 0;

  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;

  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(ax2, bx2);
  const y2 = Math.min(ay2, by2);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const intersection = interW * interH;
  if (intersection <= 0) return 0;

  const union = a.w * a.h + b.w * b.h - intersection;
  return union > 0 ? intersection / union : 0;
}

/** Distancia entre centros, corregida por la proporción 16:9 de la cámara. */
export function centerDistance(a, b) {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  const dx = (ax - bx) * 16;
  const dy = (ay - by) * 9;
  return Math.hypot(dx, dy) / Math.hypot(16, 9);
}

function blendBox(previous, next, weight = 0.58) {
  return {
    x: clamp01(previous.x + (next.x - previous.x) * weight),
    y: clamp01(previous.y + (next.y - previous.y) * weight),
    w: clamp01(previous.w + (next.w - previous.w) * weight),
    h: clamp01(previous.h + (next.h - previous.h) * weight),
  };
}

export class ObjectTracker {
  constructor() {
    this.tracks = [];
    this.nextId = 1;
    this.lastTotal = 0;
    this.lastCount = 0;
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
    this.lastTotal = 0;
    this.lastCount = 0;
  }

  /**
   * Actualiza el seguimiento con las detecciones del fotograma.
   * @param {Array<{classKey:string, score:number, box:{x:number,y:number,w:number,h:number}, demo?:boolean}>} detections
   * @param {number} now Marca de tiempo en milisegundos.
   * @param {{confidence:number, stabilization:number, iouThreshold?:number, maxAgeMs?:number, distanceRatio?:number}} options
   */
  update(detections, now, options = {}) {
    const confidence = Number(options.confidence) || 0.55;
    const stabilization = Math.max(1, Number(options.stabilization) || 5);
    const iouThreshold = Number(options.iouThreshold) || 0.3;
    const maxAgeMs = Number(options.maxAgeMs) || 1400;
    const distanceRatio = Number(options.distanceRatio) || 0.16;

    // Elimina pistas que llevan demasiado tiempo sin aparecer.
    this.tracks = this.tracks.filter((track) => now - track.lastSeen <= maxAgeMs);

    const usedDetections = new Set();
    const usedTracks = new Set();
    const pairs = [];

    for (const track of this.tracks) {
      for (let index = 0; index < detections.length; index += 1) {
        if (usedDetections.has(index)) continue;
        const detection = detections[index];
        if (detection.classKey !== track.classKey) continue;

        const iou = iouBoxes(track.box, detection.box);
        const distance = centerDistance(track.box, detection.box);

        if (iou >= iouThreshold) {
          pairs.push({ track, index, score: iou, iou });
        } else if (distance <= distanceRatio) {
          // Respaldo para objetos que se mueven rápido entre fotogramas.
          pairs.push({ track, index, score: (1 - distance) * 0.4, iou, distance });
        }
      }
    }

    pairs.sort((a, b) => b.score - a.score);

    for (const pair of pairs) {
      if (usedTracks.has(pair.track.id) || usedDetections.has(pair.index)) continue;

      const detection = detections[pair.index];
      const track = pair.track;

      track.box = blendBox(track.box, detection.box);
      track.score = detection.score;
      track.scoreAvg = track.scoreAvg * 0.68 + detection.score * 0.32;
      track.hits += 1;
      track.consecutiveHits += 1;
      track.missed = 0;
      track.lastSeen = now;
      track.demo = Boolean(detection.demo);
      if (detection.sceneId) track.sceneId = detection.sceneId;

      if (!track.stable && track.consecutiveHits >= stabilization && track.scoreAvg >= confidence) {
        track.stable = true;
        track.stableAt = now;
      }

      usedTracks.add(track.id);
      usedDetections.add(pair.index);
    }

    // Las pistas no vistas en este fotograma pierden la racha de estabilización.
    for (const track of this.tracks) {
      if (!usedTracks.has(track.id)) {
        track.consecutiveHits = 0;
        track.missed += 1;
        track.lastMissedAt = now;
      }
    }

    // Cada detección sin pareja inicia una pista nueva.
    for (let index = 0; index < detections.length; index += 1) {
      if (usedDetections.has(index)) continue;
      const detection = detections[index];
      if (!detection?.box) continue;
      const track = {
        id: this.nextId,
        classKey: detection.classKey,
        classId: detection.classId,
        cls: CLASSES[detection.classKey],
        box: { ...detection.box },
        score: detection.score,
        scoreAvg: detection.score,
        hits: 1,
        consecutiveHits: 1,
        missed: 0,
        firstSeen: now,
        lastSeen: now,
        stable: false,
        stableAt: 0,
        announced: false,
        demo: Boolean(detection.demo),
        sceneId: detection.sceneId || '',
      };
      this.nextId += 1;
      this.tracks.push(track);
    }

    const active = this.getActive(now, maxAgeMs);
    const stable = active.filter((track) => track.stable);
    const total = stable.reduce((sum, track) => sum + (track.cls?.value || 0), 0);

    this.lastTotal = total;
    this.lastCount = stable.length;

    return { active, stable, total, count: stable.length };
  }

  getActive(now, maxAgeMs = 1400) {
    return this.tracks.filter((track) => now - track.lastSeen <= maxAgeMs);
  }

  getStable(now, maxAgeMs = 1400) {
    return this.getActive(now, maxAgeMs).filter((track) => track.stable);
  }

  getLatestStable(now, maxAgeMs = 1400) {
    const stable = this.getStable(now, maxAgeMs);
    stable.sort((a, b) => (b.lastSeen - a.lastSeen) || (b.scoreAvg - a.scoreAvg));
    return stable[0] || null;
  }

  getTotal(now, maxAgeMs = 1400) {
    return this.getStable(now, maxAgeMs).reduce((sum, track) => sum + (track.cls?.value || 0), 0);
  }

  /** Busca una pista por clase (útil para depuración y pruebas). */
  findByClass(classKey) {
    return this.tracks.filter((track) => track.classKey === classKey);
  }
}
