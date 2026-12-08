# Modelo local de detección

Esta carpeta contiene la configuración del modelo y, cuando ya lo hayas
entrenado, los archivos de TensorFlow.js. El repositorio **no incluye pesos
entrenados**: por eso la app abre en modo demostración claramente marcado hasta
que coloques un modelo real aquí.

## Archivos esperados

```
model/
├── model.json          ← se genera al convertir el modelo (obligatorio)
├── group1-shard1ofN.bin
├── group1-shard2ofN.bin
├── ...
└── model-config.json   ← configuración editable (incluida)
```

TensorFlow.js genera `model.json` y los fragmentos `.bin` con
`tensorflowjs_converter`. No renombres los fragmentos: `model.json` los
referencia por nombre.

## Contrato de entrada y salida

La app espera un **GraphModel** de TensorFlow.js con:

- una sola entrada de imagen de cuatro dimensiones `[1, alto, ancho, 3]`;
- salidas de detección de TensorFlow Object Detection API:
  - `detection_boxes`: `[1, N, 4]` en formato normalizado `[y1, x1, y2, x2]`;
  - `detection_scores`: `[1, N]`;
  - `detection_classes`: `[1, N]` con IDs numéricos;
  - `num_detections`: escalar o `[1]`.

La app también admite una salida única en formato de filas
`[y1, x1, y2, x2, score, class]` si se configura `format: "tensor"` y
`singleTensor` (ver más abajo). Para este proyecto se recomienda el contrato
TFOD porque es el que produce el flujo de entrenamiento incluido.

Las coordenadas se interpretan como `[y1, x1, y2, x2]`. Si tu exportación usa
`[x1, y1, x2, y2]`, no uses el contrato TFOD: usa `singleTensor.boxFormat` o
adapta la exportación.

## Configuración

`model-config.json` se carga antes que el modelo. Si no existe, la app usa los
valores de `js/config.js` (`MODEL_DEFAULT_CONFIG`). Los campos principales:

| Campo | Significado |
| --- | --- |
| `modelPath` | Ruta del `model.json`. Normalmente `./model/model.json`. |
| `input.width`, `input.height` | Tamaño usado para redimensionar cada fotograma. Si la entrada del grafo tiene tamaño fijo, la app adopta ese tamaño automáticamente. |
| `input.type` | `float32`, `uint8` o `int32`, según el dtype real del grafo de entrada. |
| `input.normalize` | Para `float32`: `0-1`, `minus1-1`, `imagenet` o `none`. Los tipos enteros usan el valor de píxel sin normalizar. |
| `outputs.*` | Nombres de los tensores de salida. Se comparan con el nombre limpio del grafo (sin `:0` ni prefijos de ruta). |
| `labels` | Orden **exacto** de las clases del modelo. No cambies el orden salvo que también reentrenes con ese orden. |
| `classIdOffset` | Normalmente `1` si el modelo reserva la clase 0 para fondo (TFOD). Usa `0` si tus clases empiezan en cero. |
| `minScore` | Piso mínimo de confianza antes del seguimiento. |
| `maxDetections` | Máximo de detecciones por fotograma. |
| `nmsIou` | Umbral de supresión de cajas superpuestas. |

### Ejemplo de salida única

```json
{
  "modelPath": "./model/model.json",
  "format": "tensor",
  "input": { "width": 640, "height": 640, "type": "float32", "normalize": "0-1" },
  "labels": ["billete_20", "billete_50", "billete_100", "billete_200", "billete_500", "billete_1000", "moneda_1", "moneda_2", "moneda_5", "moneda_10", "moneda_20"],
  "classIdOffset": 0,
  "singleTensor": { "boxFormat": "yxyx", "scoreIndex": 4, "classIndex": 5 },
  "minScore": 0.2,
  "maxDetections": 25,
  "nmsIou": 0.45
}
```

## Orden de clases

El modelo debe usar este orden (o declarar otro orden en `labels` y mapearlo a
las mismas claves). Cada denominación incluye anverso y reverso en una sola
clase:

```
0  billete_20
1  billete_50
2  billete_100
3  billete_200
4  billete_500
5  billete_1000
6  moneda_1
7  moneda_2
8  moneda_5
9  moneda_10
10 moneda_20
```

Con `classIdOffset: 1`, el modelo asigna 1 a `billete_20` y 11 a `moneda_20`;
el ID 0 queda reservado para fondo. Con `classIdOffset: 0` se usa la numeración
de la tabla directamente.

## Cómo comprobar que cargó

1. Sirve la app por HTTP (`python -m http.server 8000` en Windows).
2. Abre `http://localhost:8000`.
3. Activa la cámara. El estado **Modelo** debe mostrar `Listo` y el backend
   (`webgl` o `cpu`).
4. Si muestra `Sin modelo`, revisa la pestaña Red/Consola: normalmente falta
   `model.json`, un fragmento `.bin`, o la ruta del `modelPath` es incorrecta.
5. Si el detector carga pero no detecta, abre la consola de TensorFlow.js y
   revisa los nombres de salida. Ajusta `outputs` en `model-config.json`.
6. Para reemplazar el modelo, sustituye todos los archivos y actualiza la
   versión de caché en `service-worker.js`; en producción, publica de nuevo
   para que las PWA instaladas reciban el cambio.

## Privacidad

La inferencia se hace en el navegador con TensorFlow.js. `service-worker.js`
solo guarda los archivos del modelo en la caché local; ninguna imagen de la
cámara sale del dispositivo.
