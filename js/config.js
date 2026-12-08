/**
 * Configuración central del Asistente Financiero Visual.
 * Aquí se declaran las clases, los valores y los parámetros que comparten
 * todos los módulos. Cambiar un valor aquí afecta a toda la aplicación.
 */

export const APP = Object.freeze({
  name: 'Asistente Financiero Visual',
  version: '1.0.0',
  storageKey: 'afv:settings:v1',

  model: Object.freeze({
    // Ruta configurable del modelo. Si no existe, la app entra en modo demostración.
    defaultPath: './model/model.json',
    configPath: './model/model-config.json',
    tfLocal: './vendor/tf.min.js',
    tfCdn: 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
  }),

  runtime: Object.freeze({
    targetInferenceFps: 10,
    maxDetections: 25,
    nmsIou: 0.45,
    trackerIou: 0.30,
    trackerMaxAgeMs: 1400,
    trackerDistanceRatio: 0.16,
    lowConfidenceFloor: 0.25,
    lowConfidenceAfterMs: 2600,
    lowConfidenceCooldownMs: 16000,
    lowLightThreshold: 46,
    lowLightRecover: 58,
    lowLightAfterMs: 1600,
    lowLightCooldownMs: 18000,
    unrecognizedAfterMs: 7000,
    unrecognizedCooldownMs: 30000,
    unrecognizedDetailThreshold: 4.5,
    unrecognizedMinLuminance: 52,
    analysisIntervalMs: 650,
    individualAnnouncementGapMs: 1250,
    announcementQueueLimit: 6,
    fpsWindowMs: 1000,
    cameraFrozenMs: 3400,
    cameraFrozenCooldownMs: 20000,
    totalAnnounceDebounceMs: 450,
    totalAnnounceCooldownMs: 2600,
    resultUpdateIntervalMs: 180,
    demoSceneDurationMs: 12000,
    maxInferenceErrors: 8,
  }),
});

/**
 * Orden oficial de las clases. El modelo debe entrenarse con este mismo orden
 * o declarar el orden exacto en model/model-config.json (campo "labels").
 * Cada denominación incluye anverso y reverso en una sola clase.
 */
export const CLASS_ORDER = Object.freeze([
  'billete_20',
  'billete_50',
  'billete_100',
  'billete_200',
  'billete_500',
  'billete_1000',
  'moneda_1',
  'moneda_2',
  'moneda_5',
  'moneda_10',
  'moneda_20',
]);

export const CLASSES = Object.freeze({
  billete_20: {
    key: 'billete_20',
    type: 'billete',
    value: 20,
    short: '$20',
    label: 'Billete de 20 pesos',
    typeLabel: 'Billete',
    voice: 'billete de veinte pesos',
    tint: '#1E5AA8',
  },
  billete_50: {
    key: 'billete_50',
    type: 'billete',
    value: 50,
    short: '$50',
    label: 'Billete de 50 pesos',
    typeLabel: 'Billete',
    voice: 'billete de cincuenta pesos',
    tint: '#A63A6B',
  },
  billete_100: {
    key: 'billete_100',
    type: 'billete',
    value: 100,
    short: '$100',
    label: 'Billete de 100 pesos',
    typeLabel: 'Billete',
    voice: 'billete de cien pesos',
    tint: '#2E7D5B',
  },
  billete_200: {
    key: 'billete_200',
    type: 'billete',
    value: 200,
    short: '$200',
    label: 'Billete de 200 pesos',
    typeLabel: 'Billete',
    voice: 'billete de doscientos pesos',
    tint: '#2E7D5B',
  },
  billete_500: {
    key: 'billete_500',
    type: 'billete',
    value: 500,
    short: '$500',
    label: 'Billete de 500 pesos',
    typeLabel: 'Billete',
    voice: 'billete de quinientos pesos',
    tint: '#1E3A8A',
  },
  billete_1000: {
    key: 'billete_1000',
    type: 'billete',
    value: 1000,
    short: '$1,000',
    label: 'Billete de 1,000 pesos',
    typeLabel: 'Billete',
    voice: 'billete de mil pesos',
    tint: '#6D28D9',
  },
  moneda_1: {
    key: 'moneda_1',
    type: 'moneda',
    value: 1,
    short: '$1',
    label: 'Moneda de 1 peso',
    typeLabel: 'Moneda',
    voice: 'moneda de un peso',
    tint: '#64748B',
  },
  moneda_2: {
    key: 'moneda_2',
    type: 'moneda',
    value: 2,
    short: '$2',
    label: 'Moneda de 2 pesos',
    typeLabel: 'Moneda',
    voice: 'moneda de dos pesos',
    tint: '#64748B',
  },
  moneda_5: {
    key: 'moneda_5',
    type: 'moneda',
    value: 5,
    short: '$5',
    label: 'Moneda de 5 pesos',
    typeLabel: 'Moneda',
    voice: 'moneda de cinco pesos',
    tint: '#A16207',
  },
  moneda_10: {
    key: 'moneda_10',
    type: 'moneda',
    value: 10,
    short: '$10',
    label: 'Moneda de 10 pesos',
    typeLabel: 'Moneda',
    voice: 'moneda de diez pesos',
    tint: '#A16207',
  },
  moneda_20: {
    key: 'moneda_20',
    type: 'moneda',
    value: 20,
    short: '$20',
    label: 'Moneda de 20 pesos',
    typeLabel: 'Moneda',
    voice: 'moneda de veinte pesos',
    tint: '#A16207',
  },
});

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'auto', // auto | light | dark | contrast
  largeText: false,
  voiceEnabled: true,
  voiceURI: '',
  volume: 0.9,
  rate: 0.95,
  vibration: true,
  confidence: 0.55,
  stabilization: 5,
  cooldown: 7,
});

/**
 * Escenas de la demostración. Son composiciones dibujadas en un lienzo y
 * anunciadas como simuladas. Los valores x, y, w, h están normalizados (0-1)
 * respecto a un lienzo de 1280 × 720. Las monedas usan w/h con proporción 16:9
 * para verse circulares.
 */
export const DEMO_SCENES = Object.freeze([
  {
    name: 'Escena 1',
    total: 160,
    objects: [
      { key: 'billete_100', x: 0.06, y: 0.2, w: 0.4, h: 0.27, rot: -7 },
      { key: 'billete_50', x: 0.44, y: 0.55, w: 0.34, h: 0.23, rot: 5 },
      { key: 'moneda_10', x: 0.79, y: 0.14, w: 0.13, h: 0.231, rot: 0 },
    ],
  },
  {
    name: 'Escena 2',
    total: 220,
    objects: [
      { key: 'billete_200', x: 0.08, y: 0.14, w: 0.44, h: 0.29, rot: 6 },
      { key: 'billete_20', x: 0.52, y: 0.55, w: 0.38, h: 0.25, rot: -4 },
    ],
  },
  {
    name: 'Escena 3',
    total: 1500,
    objects: [
      { key: 'billete_1000', x: 0.05, y: 0.24, w: 0.44, h: 0.3, rot: -5 },
      { key: 'billete_500', x: 0.5, y: 0.16, w: 0.4, h: 0.27, rot: 8 },
    ],
  },
  {
    name: 'Escena 4',
    total: 27,
    objects: [
      { key: 'billete_20', x: 0.08, y: 0.18, w: 0.36, h: 0.24, rot: -6 },
      { key: 'moneda_5', x: 0.48, y: 0.56, w: 0.11, h: 0.196, rot: 0 },
      { key: 'moneda_2', x: 0.63, y: 0.6, w: 0.11, h: 0.196, rot: 0 },
    ],
  },
  {
    name: 'Escena 5',
    total: 800,
    objects: [
      { key: 'billete_500', x: 0.06, y: 0.14, w: 0.38, h: 0.26, rot: 5 },
      { key: 'billete_200', x: 0.34, y: 0.52, w: 0.36, h: 0.24, rot: -6 },
      { key: 'billete_100', x: 0.69, y: 0.18, w: 0.27, h: 0.19, rot: 10 },
    ],
  },
  {
    name: 'Escena 6',
    total: 85,
    objects: [
      { key: 'billete_50', x: 0.06, y: 0.15, w: 0.34, h: 0.23, rot: -5 },
      { key: 'moneda_20', x: 0.46, y: 0.18, w: 0.14, h: 0.249, rot: 0 },
      { key: 'moneda_10', x: 0.63, y: 0.22, w: 0.12, h: 0.213, rot: 0 },
      { key: 'moneda_5', x: 0.52, y: 0.58, w: 0.11, h: 0.196, rot: 0 },
    ],
  },
]);

export const MODEL_DEFAULT_CONFIG = Object.freeze({
  modelPath: './model/model.json',
  input: {
    width: 320,
    height: 320,
    type: 'float32',
    normalize: '0-1',
  },
  outputs: {
    boxes: 'detection_boxes',
    scores: 'detection_scores',
    classes: 'detection_classes',
    count: 'num_detections',
  },
  labels: [...CLASS_ORDER],
  classIdOffset: 1,
  minScore: 0.2,
  maxDetections: 25,
  nmsIou: 0.45,
});
