/**
 * Detector de objetos con TensorFlow.js.
 *
 * El formato principal es el de los modelos exportados desde TensorFlow Object
 * Detection API: cajas normalizadas [y1, x1, y2, x2], puntuaciones, clases y
 * número de detecciones. La configuración de entrada/salida es editable desde
 * model/model-config.json para adaptarse a EfficientDet-Lite, SSD MobileNet u
 * otra exportación compatible.
 */

import { APP, CLASSES, CLASS_ORDER, MODEL_DEFAULT_CONFIG } from './config.js';
import { clamp01, normalizeLabel } from './utils.js';

const LABEL_ALIASES = new Map();

for (const [key, cls] of Object.entries(CLASSES)) {
  LABEL_ALIASES.set(normalizeLabel(key), key);
  LABEL_ALIASES.set(normalizeLabel(cls.label), key);
  LABEL_ALIASES.set(normalizeLabel(cls.voice), key);
  LABEL_ALIASES.set(normalizeLabel(`${cls.type} de ${cls.value} pesos`), key);
  LABEL_ALIASES.set(normalizeLabel(`${cls.typeLabel} ${cls.value}`), key);
  LABEL_ALIASES.set(normalizeLabel(`${cls.type} ${cls.value}`), key);
}

export class ModelUnavailableError extends Error {
  constructor(code, message, detail = '') {
    super(message);
    this.name = 'ModelUnavailableError';
    this.code = code;
    this.detail = detail;
  }
}

let tfLoadPromise = null;

/** Carga TensorFlow.js desde el vendor local y cae al CDN si hace falta. */
export function loadTensorFlow() {
  if (window.tf) return Promise.resolve(window.tf);
  if (tfLoadPromise) return tfLoadPromise;

  tfLoadPromise = new Promise((resolve, reject) => {
    const inject = (src, { crossOrigin = false } = {}) => new Promise((res, rej) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      if (crossOrigin) script.crossOrigin = 'anonymous';
      const timeout = window.setTimeout(() => {
        script.remove();
        rej(new Error(`Tiempo de espera al cargar ${src}`));
      }, 25000);

      script.onload = () => {
        window.clearTimeout(timeout);
        if (window.tf) res(window.tf);
        else rej(new Error(`El script ${src} no expuso window.tf`));
      };

      script.onerror = () => {
        window.clearTimeout(timeout);
        script.remove();
        rej(new Error(`No se pudo cargar ${src}`));
      };

      document.head.appendChild(script);
    });

    inject(APP.model.tfLocal)
      .catch(() => inject(APP.model.tfCdn, { crossOrigin: true }))
      .then((tf) => resolve(tf))
      .catch((error) => {
        tfLoadPromise = null;
        reject(new ModelUnavailableError(
          'tf-missing',
          'No se pudo cargar TensorFlow.js.',
          error?.message || '',
        ));
      });
  });

  return tfLoadPromise;
}

/** Normaliza la configuración del modelo y aplica valores seguros. */
export function normalizeModelConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const input = { ...MODEL_DEFAULT_CONFIG.input, ...(source.input || {}) };
  const outputs = { ...MODEL_DEFAULT_CONFIG.outputs, ...(source.outputs || {}) };
  const labels = Array.isArray(source.labels) && source.labels.length
    ? source.labels.map((label) => String(label))
    : [...CLASS_ORDER];

  const normalizeMode = ['0-1', 'minus1-1', 'imagenet', 'none'].includes(input.normalize)
    ? input.normalize
    : '0-1';
  const inputType = ['float32', 'int32', 'uint8'].includes(input.type) ? input.type : 'float32';

  return {
    modelPath: typeof source.modelPath === 'string' && source.modelPath.trim()
      ? source.modelPath.trim()
      : MODEL_DEFAULT_CONFIG.modelPath,
    format: source.format === 'tensor' ? 'tensor' : 'tfod',
    input: {
      width: Math.max(32, Math.round(Number(input.width) || 320)),
      height: Math.max(32, Math.round(Number(input.height) || 320)),
      type: inputType,
      normalize: normalizeMode,
    },
    outputs: {
      boxes: String(outputs.boxes || 'detection_boxes'),
      scores: String(outputs.scores || 'detection_scores'),
      classes: String(outputs.classes || 'detection_classes'),
      count: String(outputs.count || 'num_detections'),
    },
    labels,
    classIdOffset: Number.isFinite(Number(source.classIdOffset))
      ? Math.round(Number(source.classIdOffset))
      : 1,
    minScore: Math.max(0.01, Math.min(1, Number(source.minScore) || 0.2)),
    maxDetections: Math.max(1, Math.min(100, Math.round(Number(source.maxDetections) || 25))),
    nmsIou: Math.max(0.1, Math.min(0.9, Number(source.nmsIou) || 0.45)),
    singleTensor: {
      boxFormat: source.singleTensor?.boxFormat === 'xyxy' ? 'xyxy' : 'yxyx',
      scoreIndex: Number.isFinite(Number(source.singleTensor?.scoreIndex))
        ? Number(source.singleTensor.scoreIndex)
        : 4,
      classIndex: Number.isFinite(Number(source.singleTensor?.classIndex))
        ? Number(source.singleTensor.classIndex)
        : 5,
    },
  };
}

function cleanTensorName(name) {
  return String(name || '')
    .replace(/:\d+$/, '')
    .split('/')
    .pop();
}

function compactTensorName(name) {
  return cleanTensorName(name).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tensorShape(tensor) {
  return Array.isArray(tensor?.shape) ? tensor.shape : [];
}

function isRank(tensor, rank) {
  return tensorShape(tensor).length === rank;
}

function sampleTensorStats(tensor) {
  if (!tensor || typeof tensor.dataSync !== 'function') {
    return { min: 0, max: 0, integerRatio: 0, count: 0 };
  }

  let data;
  try {
    data = tensor.dataSync();
  } catch {
    return { min: 0, max: 0, integerRatio: 0, count: 0 };
  }

  const stride = Math.max(1, Math.floor(data.length / 4096));
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let integral = 0;
  let count = 0;

  for (let index = 0; index < data.length; index += stride) {
    const value = Number(data[index]);
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
    if (Math.abs(value - Math.round(value)) < 0.001) integral += 1;
    count += 1;
  }

  return {
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
    integerRatio: count ? integral / count : 0,
    count,
  };
}

function uniqueTensorEntries(map) {
  const entries = [];
  const seen = new Set();

  for (const [key, tensor] of map.entries()) {
    if (!tensor || seen.has(tensor)) continue;
    seen.add(tensor);
    entries.push({
      key,
      compactKey: compactTensorName(key),
      tensor,
      shape: tensorShape(tensor),
    });
  }

  return entries;
}

function disposeValue(value) {
  if (!value) return;
  if (Array.isArray(value)) {
    value.forEach(disposeValue);
    return;
  }
  if (typeof value.dispose === 'function') {
    try {
      value.dispose();
    } catch {
      // Tensor ya liberado.
    }
  }
}

function disposeOutputs(raw) {
  if (!raw) return;
  if (Array.isArray(raw)) {
    raw.forEach(disposeValue);
  } else if (typeof raw === 'object' && !raw.dispose) {
    Object.values(raw).forEach(disposeValue);
  } else {
    disposeValue(raw);
  }
}

function resolveClassKey(label) {
  const normalized = normalizeLabel(label);
  if (LABEL_ALIASES.has(normalized)) return LABEL_ALIASES.get(normalized);
  if (CLASSES[normalized]) return normalized;

  // Acepta etiquetas como "billete_100_frente" o "moneda 10 pesos".
  if (/^(billete|moneda)/.test(normalized)) {
    const digits = normalized.match(/\d+/)?.[0];
    if (digits) {
      const candidate = `${normalized.startsWith('moneda') ? 'moneda' : 'billete'}_${Number(digits)}`;
      if (CLASSES[candidate]) return candidate;
    }
  }

  return null;
}

/** NMS por clase para no mezclar denominaciones distintas. */
function applyNms(detections, iouThreshold, maxDetections) {
  const byClass = new Map();
  for (const detection of detections) {
    if (!byClass.has(detection.classKey)) byClass.set(detection.classKey, []);
    byClass.get(detection.classKey).push(detection);
  }

  const kept = [];
  for (const group of byClass.values()) {
    group.sort((a, b) => b.score - a.score);
    const selected = [];

    for (const candidate of group) {
      let overlaps = false;
      for (const chosen of selected) {
        const a = candidate.box;
        const b = chosen.box;
        const x1 = Math.max(a.x, b.x);
        const y1 = Math.max(a.y, b.y);
        const x2 = Math.min(a.x + a.w, b.x + b.w);
        const y2 = Math.min(a.y + a.h, b.y + b.h);
        const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
        const union = a.w * a.h + b.w * b.h - inter;
        const iou = union > 0 ? inter / union : 0;
        if (iou > iouThreshold) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) selected.push(candidate);
      if (selected.length >= maxDetections) break;
    }

    kept.push(...selected);
  }

  return kept.sort((a, b) => b.score - a.score).slice(0, maxDetections);
}

export class ModelDetector {
  constructor() {
    this.tf = null;
    this.model = null;
    this.config = normalizeModelConfig();
    this.inputName = '';
    this.outputNames = [];
    this.outputInfo = [];
    this.backend = '';
    this.status = 'idle';
    this.lastError = null;
    this.modelUrl = '';
  }

  get ready() {
    return this.status === 'ready' && Boolean(this.model);
  }

  async load({ onProgress } = {}) {
    this.status = 'loading';
    this.lastError = null;

    try {
      const tf = await loadTensorFlow();
      this.tf = tf;

      try {
        tf.enableProdMode?.();
      } catch {
        // La versión de TensorFlow.js puede no exponer enableProdMode.
      }

      try {
        const ok = await tf.setBackend('webgl');
        if (!ok) await tf.setBackend('cpu');
      } catch {
        try {
          await tf.setBackend('cpu');
        } catch {
          // Se usará el backend que TensorFlow.js elija.
        }
      }
      await tf.ready();
      this.backend = tf.getBackend();

      // Configuración opcional; si no existe se usan los valores por defecto.
      try {
        const configResponse = await fetch(APP.model.configPath, { cache: 'no-cache' });
        if (configResponse.ok) {
          this.config = normalizeModelConfig(await configResponse.json());
        } else {
          this.config = normalizeModelConfig();
        }
      } catch {
        this.config = normalizeModelConfig();
      }

      this.modelUrl = new URL(this.config.modelPath, document.baseURI).href;

      // Detecta el caso más común: aún no hay modelo entrenado.
      try {
        const head = await fetch(this.modelUrl, { method: 'HEAD', cache: 'no-store' });
        if (head.status === 404) {
          throw new ModelUnavailableError(
            'not-found',
            'Todavía no hay un modelo entrenado en ./model/model.json.',
            'La app puede funcionar en modo demostración. Consulta training/README.md para entrenar y exportar tu modelo.',
          );
        }
      } catch (error) {
        if (error instanceof ModelUnavailableError) throw error;
        // Si la red falla pero el modelo está en caché, se intenta cargar igualmente.
      }

      onProgress?.({ phase: 'download', loaded: 0, total: 0, percent: 0 });

      this.model = await tf.loadGraphModel(this.modelUrl, {
        onProgress: (progress) => {
          const loaded = Number(progress?.loaded) || 0;
          const total = Number(progress?.total) || 0;
          onProgress?.({
            phase: 'download',
            loaded,
            total,
            percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0,
          });
        },
      });

      if (!this.model) {
        throw new ModelUnavailableError('load-failed', 'El modelo no pudo inicializarse.');
      }

      const inputs = this.model.inputs || [];
      if (inputs.length > 1) {
        throw new ModelUnavailableError(
          'unsupported',
          'El modelo tiene varias entradas y este visor espera una sola imagen.',
          'Exporta un modelo de detección de objetos estándar con una entrada de imagen.',
        );
      }

      const inputShape = inputs[0]?.shape || [];
      if (inputShape.length === 4) {
        if (Number.isFinite(inputShape[1]) && inputShape[1] > 0) {
          this.config.input.height = Number(inputShape[1]);
        }
        if (Number.isFinite(inputShape[2]) && inputShape[2] > 0) {
          this.config.input.width = Number(inputShape[2]);
        }
      }

      this.inputName = inputs[0]?.name || 'input_tensor';
      const outputInfos = this.model.outputs || this.model.outputNodes || [];
      this.outputNames = outputInfos.map((info) => info?.name || '');
      this.outputInfo = outputInfos.map((info) => ({
        name: info?.name || '',
        shape: Array.isArray(info?.shape) ? [...info.shape] : [],
        dtype: info?.dtype || '',
      }));

      onProgress?.({ phase: 'warmup', loaded: 0, total: 0, percent: 100 });
      await this._warmup();

      this.status = 'ready';
      return {
        backend: this.backend,
        config: this.config,
        inputSize: `${this.config.input.width}×${this.config.input.height}`,
        outputs: this.outputInfo,
      };
    } catch (error) {
      this.status = 'error';
      this.lastError = error;
      if (this.model) {
        try {
          this.model.dispose();
        } catch {
          // Modelo parcialmente cargado.
        }
        this.model = null;
      }
      if (error instanceof ModelUnavailableError) throw error;
      throw new ModelUnavailableError(
        'load-failed',
        'No se pudo cargar el modelo de detección.',
        error?.message || 'Revisa la consola para más detalles.',
      );
    }
  }

  async _warmup() {
    const { tf, config } = this;
    const inputDtype = config.input.type === 'float32'
      ? 'float32'
      : (config.input.type === 'uint8' ? 'uint8' : 'int32');
    const tensor = tf.tidy(() => tf.zeros(
      [1, config.input.height, config.input.width, 3],
      'float32',
    ).cast(inputDtype));

    let outputs = null;
    try {
      outputs = await this.model.executeAsync(tensor);
    } finally {
      tensor.dispose();
      disposeOutputs(outputs);
    }
  }

  _prepareInput(video) {
    const { tf, config } = this;

    return tf.tidy(() => {
      let tensor = tf.browser.fromPixels(video);
      tensor = tf.image.resizeBilinear(tensor.toFloat(), [config.input.height, config.input.width]);

      if (config.input.type === 'float32') {
        if (config.input.normalize === '0-1') {
          tensor = tensor.div(255);
        } else if (config.input.normalize === 'minus1-1') {
          tensor = tensor.div(127.5).sub(1);
        } else if (config.input.normalize === 'imagenet') {
          const mean = tf.tensor1d([123.68, 116.779, 103.939]);
          const std = tf.tensor1d([58.393, 57.12, 57.375]);
          tensor = tensor.sub(mean).div(std);
        }
      } else {
        const targetType = config.input.type === 'uint8' ? 'uint8' : 'int32';
        tensor = tensor.cast(targetType);
      }

      return tensor.expandDims(0);
    });
  }

  _mapOutputs(raw) {
    const map = new Map();

    if (Array.isArray(raw)) {
      raw.forEach((tensor, index) => {
        const fullName = String(this.outputNames[index] || `output_${index}`);
        map.set(cleanTensorName(fullName), tensor);
        map.set(fullName, tensor);
      });
    } else if (raw && typeof raw === 'object' && !raw.dispose) {
      Object.entries(raw).forEach(([name, tensor]) => {
        map.set(cleanTensorName(name), tensor);
        map.set(name, tensor);
      });
    } else if (raw) {
      map.set('__single__', raw);
    }

    return map;
  }

  /**
   * Busca un tensor por nombre y, si la exportación usa nombres numéricos
   * (por ejemplo "StatefulPartitionedCall:1"), infiere el papel de cada salida
   * por su forma. Así funcionan tanto las exportaciones TFOD con nombres
   * legibles como las que conservan nombres internos del grafo.
   */
  _resolveOutputs(map) {
    const entries = uniqueTensorEntries(map);
    const used = new Set();

    const byName = (wanted, { exclude = null } = {}) => {
      const compactWanted = compactTensorName(wanted);
      if (!compactWanted) return null;

      const candidates = entries
        .filter((entry) => !used.has(entry.tensor))
        .filter((entry) => !exclude || !exclude.test(entry.compactKey))
        .map((entry) => {
          let score = 0;
          if (entry.compactKey === compactWanted) score = 100;
          else if (entry.compactKey.startsWith(compactWanted)) score = 80;
          else if (entry.compactKey.endsWith(compactWanted)) score = 70;
          else if (entry.compactKey.includes(compactWanted)) score = 60;
          return { entry, score };
        })
        .filter((candidate) => candidate.score > 0)
        .sort((a, b) => b.score - a.score);

      if (!candidates.length) return null;
      used.add(candidates[0].entry.tensor);
      return candidates[0].entry;
    };

    const rawExclude = /raw|anchor|proposal|keypoint|mask|multiclass/;
    const plainExclude = /$^/;

    let boxes = byName(this.config.outputs.boxes, { exclude: rawExclude });
    let scores = byName(this.config.outputs.scores, { exclude: rawExclude });
    let classes = byName(this.config.outputs.classes, { exclude: plainExclude });
    let count = byName(this.config.outputs.count, { exclude: plainExclude });

    // Alias habituales de distintas versiones de la API de detección.
    if (!boxes) boxes = byName('detection_boxes', { exclude: rawExclude }) || byName('boxes', { exclude: rawExclude });
    if (!scores) scores = byName('detection_scores', { exclude: rawExclude }) || byName('scores', { exclude: rawExclude });
    if (!classes) classes = byName('detection_classes', { exclude: plainExclude }) || byName('classes', { exclude: plainExclude });
    if (!count) count = byName('num_detections', { exclude: plainExclude }) || byName('detection_count', { exclude: plainExclude });

    const remaining = () => entries.filter((entry) => !used.has(entry.tensor));

    if (!boxes) {
      boxes = remaining().find((entry) => (
        entry.shape.length === 3
        && entry.shape[2] === 4
        && !rawExclude.test(entry.compactKey)
      )) || remaining().find((entry) => entry.shape.length === 3 && entry.shape[2] === 4) || null;
      if (boxes) used.add(boxes.tensor);
    }

    if (!count) {
      count = remaining().find((entry) => (
        entry.shape.length === 0
        || (entry.shape.length === 1 && entry.shape[0] === 1)
      )) || null;
      if (count) used.add(count.tensor);
    }

    // Las salidas de puntuaciones y clases suelen ser [1, N]. Si no hay
    // nombres, se distinguen por sus valores: las clases son enteras.
    if (!scores || !classes) {
      const rank2 = remaining().filter((entry) => (
        entry.shape.length === 2
        && entry.shape[0] === 1
        && entry.shape[1] > 0
      ));
      const annotated = rank2.map((entry) => ({ ...entry, stats: sampleTensorStats(entry.tensor) }));
      const integral = annotated.filter((entry) => entry.stats.integerRatio > 0.98 && entry.stats.min >= 0);
      const fractional = annotated.filter((entry) => entry.stats.integerRatio <= 0.98);

      if (!classes && integral.length) {
        classes = integral[0];
        used.add(classes.tensor);
      }
      if (!scores && fractional.length) {
        scores = fractional[0];
        used.add(scores.tensor);
      }

      if (!scores && !classes && rank2.length >= 2) {
        // Último recurso: el orden de las salidas TFOD suele ser clases y luego
        // puntuaciones. Solo se aplica cuando ambas formas coinciden.
        const first = rank2[0];
        const second = rank2[1];
        classes = first;
        scores = second;
        used.add(first.tensor);
        used.add(second.tensor);
      }
    }

    return {
      boxes: boxes?.tensor || null,
      scores: scores?.tensor || null,
      classes: classes?.tensor || null,
      count: count?.tensor || null,
    };
  }

  async detect(video) {
    if (!this.ready) throw new Error('El modelo no está listo.');
    if (!video || video.readyState < 2) return [];

    const { tf } = this;
    const input = this._prepareInput(video);
    let raw = null;

    try {
      raw = await this.model.executeAsync(input);
    } finally {
      input.dispose();
    }

    try {
      const map = this._mapOutputs(raw);
      const outputs = this._resolveOutputs(map);
      const single = map.size === 1 ? [...map.values()][0] : null;
      const singleShape = tensorShape(single);
      const looksLikeSingleTensor = Boolean(single) && (
        singleShape.length === 2
        || (singleShape.length === 3 && singleShape[2] !== 4)
      );

      let detections;
      if (looksLikeSingleTensor) {
        detections = await this._parseSingleTensor(map);
      } else if (outputs.boxes && outputs.scores && outputs.classes) {
        detections = await this._parseTfod(
          outputs.boxes,
          outputs.scores,
          outputs.classes,
          outputs.count,
        );
      } else {
        detections = [];
      }

      return applyNms(detections, this.config.nmsIou, this.config.maxDetections);
    } finally {
      disposeOutputs(raw);
    }
  }

  async _parseTfod(boxesTensor, scoresTensor, classesTensor, countTensor) {
    const [boxes, scores, classes, counts] = await Promise.all([
      boxesTensor.array(),
      scoresTensor.array(),
      classesTensor ? classesTensor.array() : Promise.resolve([]),
      countTensor ? countTensor.data() : Promise.resolve([]),
    ]);

    const batchBoxes = Array.isArray(boxes?.[0]) ? boxes[0] : boxes;
    const batchScores = Array.isArray(scores?.[0]) ? scores[0] : scores;
    const batchClasses = Array.isArray(classes?.[0]) ? classes[0] : classes;
    const total = counts?.length ? Number(counts[0]) : batchScores.length;
    const limit = Math.min(batchBoxes.length, batchScores.length, Math.max(0, total));

    const detections = [];

    for (let index = 0; index < limit; index += 1) {
      const score = Number(batchScores[index]);
      if (!Number.isFinite(score) || score < this.config.minScore) continue;

      const box = batchBoxes[index];
      if (!Array.isArray(box) || box.length < 4) continue;

      const rawClass = Number(batchClasses[index] ?? -1);
      if (!Number.isFinite(rawClass)) continue;

      const classIndex = Math.round(rawClass) - this.config.classIdOffset;
      if (classIndex < 0 || classIndex >= this.config.labels.length) continue;

      const classKey = resolveClassKey(this.config.labels[classIndex]);
      if (!classKey || !CLASSES[classKey]) continue;

      // TF Object Detection API usa [y1, x1, y2, x2] normalizado.
      const y1 = clamp01(Number(box[0]));
      const x1 = clamp01(Number(box[1]));
      const y2 = clamp01(Number(box[2]));
      const x2 = clamp01(Number(box[3]));
      const w = x2 - x1;
      const h = y2 - y1;

      if (w <= 0.005 || h <= 0.005) continue;

      detections.push({
        classKey,
        classId: CLASS_ORDER.indexOf(classKey),
        score: clamp01(score),
        box: { x: x1, y: y1, w, h },
      });
    }

    return detections;
  }

  async _parseSingleTensor(map) {
    const single = map.get('__single__') || (map.size === 1 ? [...map.values()][0] : null);
    if (!single || typeof single.array !== 'function') return [];

    const data = await single.array();
    let rows = data;
    while (Array.isArray(rows) && rows.length === 1 && Array.isArray(rows[0])) {
      rows = rows[0];
    }
    if (!Array.isArray(rows)) return [];

    const { scoreIndex, classIndex, boxFormat } = this.config.singleTensor;
    const detections = [];

    for (const row of rows) {
      if (!Array.isArray(row) || row.length <= Math.max(scoreIndex, classIndex)) continue;
      const score = Number(row[scoreIndex]);
      if (!Number.isFinite(score) || score < this.config.minScore) continue;

      const rawClass = Number(row[classIndex]);
      const classIndexValue = Math.round(rawClass) - this.config.classIdOffset;
      if (classIndexValue < 0 || classIndexValue >= this.config.labels.length) continue;

      const classKey = resolveClassKey(this.config.labels[classIndexValue]);
      if (!classKey) continue;

      let x1;
      let y1;
      let x2;
      let y2;
      if (boxFormat === 'xyxy') {
        [x1, y1, x2, y2] = row.slice(0, 4).map(Number);
      } else {
        [y1, x1, y2, x2] = row.slice(0, 4).map(Number);
      }

      x1 = clamp01(x1);
      y1 = clamp01(y1);
      x2 = clamp01(x2);
      y2 = clamp01(y2);
      if (x2 - x1 <= 0.005 || y2 - y1 <= 0.005) continue;

      detections.push({
        classKey,
        classId: CLASS_ORDER.indexOf(classKey),
        score: clamp01(score),
        box: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
      });
    }

    return detections;
  }

  dispose() {
    if (this.model) {
      try {
        this.model.dispose();
      } catch {
        // Modelo ya liberado.
      }
    }
    this.model = null;
    this.status = 'idle';
    this.outputNames = [];
    this.outputInfo = [];
    this.inputName = '';
  }
}
