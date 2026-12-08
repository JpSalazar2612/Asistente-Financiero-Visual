# Asistente Financiero Visual

Aplicación web/PWA que reconoce billetes y monedas mexicanas con
**TensorFlow.js** en el dispositivo, dibuja las detecciones y anuncia la
denominación en voz alta. Está pensada para personas ciegas o con baja visión:
la voz, el contraste, el tamaño de los controles y la navegación por teclado
son parte del diseño, no un extra.

> **Estado:** prototipo académico. No incluye un modelo entrenado. Sin
> `model/model.json`, la app abre en **modo demostración** claramente marcado
> con escenas simuladas. Para usar la cámara real hay que entrenar y colocar un
> modelo (ver [`training/README.md`](training/README.md)).

## Lo que hace

- Detecta **billetes de $20, $50, $100, $200, $500 y $1,000** y **monedas de
  $1, $2, $5, $10 y $20**, anverso y reverso.
- Usa la cámara trasera en tiempo real y dibuja cajas con etiqueta y confianza.
- Anuncia cada denominación en **español de México** con `speechSynthesis`.
- Tiene **modo individual** (una pieza a la vez) y **modo suma** (total de las
  piezas estables en escena).
- Controla la repetición con umbral de confianza, estabilización de N
  fotogramas, espera por denominación y seguimiento de objetos únicos.
- Las alertas críticas (poca luz, cámara congelada, objeto no reconocido)
  interrumpen la voz normal y pueden vibrar.
- Funciona **sin internet** después de la primera carga, incluido el modelo si
  ya se descargó una vez.
- No sube imágenes a ningún servidor: la inferencia ocurre en el navegador.

## Captura

La app tiene tema claro, oscuro, automático y de alto contraste. El área de
cámara, la tarjeta de resultado, el total, la lista de objetos y el último
anuncio se actualizan en vivo. En modo demostración, un banner y una marca de
agua indican que la escena es simulada.

## Arquitectura

```mermaid
flowchart LR
  C[Camera / demo canvas] --> D[detector.js\nTensorFlow.js]
  D --> T[tracker.js\nestabilización + IDs]
  T --> A[app.js\nanuncios, suma, alertas]
  A --> V[voice.js\nspeechSynthesis + vibración]
  A --> O[overlay.js\ncajas en canvas]
  A --> U[ui.js\nARIA, tarjetas, temas]
  C --> F[frame-analyzer.js\nluz y detalle]
  F --> A
  A --> S[storage.js\nlocalStorage]
  SW[service-worker.js] --> CACHE[(Caché PWA)]
  CACHE --> A
```

| Módulo | Responsabilidad |
| --- | --- |
| `js/app.js` | Orquesta cámara, demo, inferencia, anuncios, suma, alertas y PWA. |
| `js/camera.js` | `getUserMedia`, cámara trasera, cambio de cámara y errores accionables. |
| `js/detector.js` | Carga TFJS, prepara la entrada, parsea salidas TFOD o tensor único y aplica NMS. |
| `js/tracker.js` | Asocia detecciones entre fotogramas, exige estabilidad y evita contar dos veces. |
| `js/voice.js` | Cola de voz con prioridades, tokens de cancelación, es-MX y haptics. |
| `js/overlay.js` | Dibuja cajas y etiquetas normalizadas, con recorte y elipsis. |
| `js/frame-analyzer.js` | Mide luminancia, nitidez y detalle para alertas de luz/objeto. |
| `js/demo-scene.js` | Genera una escena simulada con `captureStream()` y detecciones falsas marcadas. |
| `js/ui.js` | Caché del DOM, temas, texto grande, regiones vivas, alertas y foco. |
| `js/storage.js` | Guarda ajustes solo en `localStorage`. |
| `js/config.js` | Clases, escenas, umbrales y configuración del modelo. |
| `service-worker.js` | Caché de la app, navegación network-first y modelo network-first. |

## Por qué este modelo y esta interfaz

**Modelo.** El contrato principal es el de TensorFlow Object Detection API:
`detection_boxes`, `detection_scores`, `detection_classes` y `num_detections`.
La ruta de entrenamiento usa **SSD MobileNetV2 FPNLite 320** porque:

- corre en WebGL en teléfonos de gama media;
- tiene un tamaño manejable para una PWA;
- es suficientemente preciso para 11 clases con miles de imágenes;
- su salida se integra sin adaptadores.

El detector también acepta una salida única `[1, N, 6]` y, si la exportación
usa nombres internos del grafo, infiere cajas/puntuaciones/clases por forma.
Eso evita quedar atado a un único exportador.

**Interfaz.** El diseño es suizo/minimalista, con azul marino y dorado, tipografía
Lexend para títulos y Source Sans 3 para texto. Los controles miden al menos
48 px, el foco es visible, los estados usan `aria-pressed`/`aria-live` y hay
temas de alto contraste y texto grande. La voz se prioriza sobre lo visual
porque el usuario objetivo puede no ver la pantalla.

## Inicio rápido en Windows

Requisitos: Python 3.10+ o Node.js 18+. La cámara solo funciona en **HTTPS o
localhost**; abrir `index.html` con doble clic (`file://`) no sirve porque los
módulos ES y `fetch` están bloqueados. Si abres `index.html` directamente, la
app muestra un aviso con esta misma explicación.

### La forma más fácil

Haz doble clic en `ABRIR-APP.bat`. El archivo inicia el servidor local y abre
la app en `http://127.0.0.1:8000/`. No cierres la ventana minimizada del
servidor mientras uses la aplicación.

Si prefieres hacerlo manualmente:

```powershell
cd C:\Users\santi\OneDrive\Documents\IA\proyecto
python -m http.server 8000 --bind 127.0.0.1
```

Abre <http://127.0.0.1:8000/>. Para detener el servidor, `Ctrl+C`.

Alternativa con Node:

```powershell
npx serve . -l 8000
```

Si el puerto está ocupado:

```powershell
Get-NetTCPConnection -LocalPort 8000 -State Listen
```

### Probar en un teléfono

La cámara no se permite en `http://192.168.x.x`. Usa HTTPS:

```powershell
# Opción A: túnel temporal
npx localtunnel --port 8000
# o
cloudflared tunnel --url http://localhost:8000

# Opción B: publicar en GitHub Pages, Netlify o Vercel
```

Abre la URL HTTPS en el teléfono, acepta el permiso de cámara y usa la cámara
trasera. Si el túnel bloquea el service worker, prueba la app publicada.

## Modelo

### Sin modelo: modo demostración

Si `model/model.json` no existe, la app:

1. muestra un aviso de que no hay modelo;
2. permite iniciar una escena simulada;
3. marca el banner, el video, las cajas y los anuncios como **DEMO**;
4. nunca afirma que la escena simulada sea una inferencia real.

### Con modelo: cámara real

Coloca en `model/`:

```text
model/
├── model.json
├── group1-shard1ofN.bin
├── group1-shard2ofN.bin
├── ...
└── model-config.json
```

`model/model-config.json` ya está incluido con valores TFOD. Ajusta:

| Campo | Qué revisar |
| --- | --- |
| `modelPath` | Normalmente `./model/model.json`. |
| `input.width`, `input.height` | 320×320 para SSD FPNLite; la app adopta el tamaño fijo del grafo si existe. |
| `input.type` | `uint8` o `float32` según la firma del modelo. |
| `input.normalize` | `none` para uint8; `0-1` para float32. |
| `outputs.*` | Nombres reales de las cuatro salidas. |
| `labels` | Orden exacto de las 11 clases. |
| `classIdOffset` | `1` si el fondo es la clase 0; `0` si tus clases empiezan en 0. |
| `minScore` | Piso mínimo antes del seguimiento. |

Contrato recomendado:

```text
entrada:  [1, 320, 320, 3]  uint8 o float32
salidas:  detection_boxes    [1, N, 4]  [y1, x1, y2, x2] normalizado
          detection_scores   [1, N]
          detection_classes  [1, N]
          num_detections     [1] o escalar
```

Si el modelo carga pero no detecta, revisa `input.type`, `input.normalize`,
`outputs`, `classIdOffset` y el orden de `labels`. La consola informa los
nombres y formas de salida detectados.

### Entrenar y reemplazar el modelo

Sigue [`training/README.md`](training/README.md). Resumen:

```powershell
python training\scripts\validate_dataset.py --root training\dataset --strict
python training\scripts\prepare_tfrecords.py --root training\dataset
# ... entrenar con TFOD API (ver guía)
python training\scripts\convert_to_tfjs.py `
  --saved-model training\exported_model\saved_model `
  --output model --model-config model\model-config.json --force
```

Después de publicar un modelo nuevo, incrementa `CACHE_VERSION` en
`service-worker.js` para que las PWA instaladas reciban la actualización.

## PWA y funcionamiento sin conexión

- `manifest.json` declara nombre, iconos, colores, orientación y atajos.
- `service-worker.js` precarga la interfaz, fuentes, iconos y TFJS.
- Las navegaciones usan **network-first** con respaldo en `index.html`.
- El modelo usa **network-first** con respaldo en caché: se puede actualizar sin
  quedar atado a una versión vieja, y funciona offline si ya se cargó una vez.
- La app muestra un banner de **Sin conexión** y otro de **Actualizar** cuando
  hay una versión nueva.
- El service worker no guarda imágenes de la cámara ni datos personales.

Para probar offline: carga la app una vez, espera a que el modelo esté `Listo`,
cierra la pestaña, desconecta la red y vuelve a abrir. Si el modelo no se cargó
nunca, la demo sigue funcionando pero la cámara real no tendrá detector.

## Accesibilidad

- Voz en **es-MX** prioritaria; si no hay voz mexicana, elige otra voz española.
- Anuncios normales en cola; alertas críticas con `priority: 'critical'` y
  cancelación segura.
- Regiones vivas `#live-polite` y `#live-assertive` equivalentes a la voz.
- Botones con nombre accesible, `aria-pressed` en modos/temas y foco visible.
- Atajos: `Alt+C` cámara, `Alt+M` modo, `Alt+R` repetir, `Alt+S` reiniciar;
  `Escape` cierra el aviso.
- Temas automático, claro, oscuro y alto contraste; texto grande; movimiento
  reducido vía `prefers-reduced-motion`.
- Controles de al menos 48 px y diseño mobile-first.
- Compatible con TalkBack y VoiceOver. Si se escuchan dos voces, desactiva
  “Voz de la app” y deja que el lector de pantalla anuncie las regiones vivas.

Pruebas detalladas y plantilla de consentimiento: [`TESTING.md`](TESTING.md).

## Estructura del proyecto

```text
proyecto/
├── index.html
├── estilos.css
├── escripts.js                 # entrada que arranca app.js
├── manifest.json
├── service-worker.js
├── js/
│   ├── app.js
│   ├── camera.js
│   ├── config.js
│   ├── demo-scene.js
│   ├── detector.js
│   ├── frame-analyzer.js
│   ├── overlay.js
│   ├── storage.js
│   ├── tracker.js
│   ├── ui.js
│   ├── utils.js
│   └── voice.js
├── assets/
│   ├── fonts/
│   └── icons/
├── vendor/
│   ├── tf.min.js
│   └── TFJS-LICENSE.txt
├── model/
│   ├── model-config.json
│   └── README.md
├── training/
│   ├── README.md
│   ├── Asistente_Financiero_Visual_Entrenamiento.ipynb
│   ├── requirements.txt
│   ├── label_map.pbtxt
│   ├── dataset/README.md
│   └── scripts/
├── tools/
│   ├── check-notebook.cjs
│   ├── check-references.cjs
│   └── generate-icons.ps1
├── README.md
└── TESTING.md
```

## Pruebas y verificación

```powershell
# Sintaxis JavaScript
Get-ChildItem js\*.js, escripts.js, service-worker.js | ForEach-Object {
  node --check $_.FullName
}

# JSON válido
Get-Content manifest.json -Raw | ConvertFrom-Json | Out-Null
Get-Content model\model-config.json -Raw | ConvertFrom-Json | Out-Null

# Referencias locales, assets offline y anclas de la documentación
node tools\check-references.cjs

# Notebook de entrenamiento (estructura y sintaxis de sus celdas)
node tools\check-notebook.cjs

# Servir y abrir
python -m http.server 8000 --bind 127.0.0.1
```

La matriz manual incluye luz baja, distancia, billetes doblados/arrugados,
oclusión, monedas desgastadas, reflejos, ambas caras, modo suma, teclado,
TalkBack/VoiceOver, temas, texto grande y offline. Consulta
[`TESTING.md`](TESTING.md) para los pasos y las métricas.

## Despliegue

Es una app estática; no necesita backend:

1. Publica la carpeta del proyecto en GitHub Pages, Netlify, Vercel, Cloudflare
   Pages o cualquier hosting HTTPS.
2. Asegura que `.js` se sirva como `text/javascript` y `.json` como
   `application/json`.
3. No pongas `model/` detrás de autenticación si quieres que la PWA lo cachee.
4. Tras cambiar assets, incrementa `CACHE_VERSION` en `service-worker.js`.
5. Prueba la instalación desde el navegador móvil y el modo offline.

No se requiere configurar CORS porque todo es del mismo origen. Si usas un CDN
para TFJS, el service worker no cachea recursos de terceros; el archivo local
`vendor/tf.min.js` es la ruta principal y el CDN solo es respaldo.

## Rendimiento y límites

- La inferencia se limita a ~10 FPS para no saturar el hilo principal; la UI y
  el video siguen a 60 FPS.
- La latencia depende de WebGL, resolución y modelo. En un teléfono de gama
  media, SSD 320 suele dar 80–250 ms por inferencia.
- La app exige varios fotogramas estables antes de hablar; es intencional.
- Monedas muy desgastadas, billetes doblados, reflejos y poca luz siguen siendo
  casos difíciles. La matriz de pruebas documenta el comportamiento esperado.
- No es un verificador de autenticidad. No uses la app para aceptar o rechazar
  billetes en una transacción financiera.

## Seguridad y ética

- Las imágenes nunca salen del dispositivo.
- No se guardan fotos, video ni audio; solo ajustes en `localStorage`.
- No uses la app para certificar billetes, defraudar o reproducir dinero.
- Pide consentimiento a las personas que aparezcan en el dataset.
- Prueba con acompañante y en un lugar privado si manipulas efectivo.
- Reporta falsos positivos: un anuncio equivocado puede afectar el cambio que
  alguien recibe.

## Créditos y licencias

- TensorFlow.js 4.22.0, Apache-2.0. Licencia local en
  [`vendor/TFJS-LICENSE.txt`](vendor/TFJS-LICENSE.txt).
- Fuentes Lexend y Source Sans 3, SIL Open Font License; los archivos están en
  `assets/fonts/`.
- El código de la app es un proyecto académico. Revisa la licencia de cualquier
  dataset o checkpoint que incorpores; no se distribuye ningún peso entrenado.
- TensorFlow Object Detection API se usa solo en el entrenamiento; su código y
  licencia pertenecen a TensorFlow Models (Apache-2.0).

## Documentos relacionados

- [`training/README.md`](training/README.md): pipeline completo, métricas,
  exportación TFJS y datasets públicos.
- [`training/dataset/README.md`](training/dataset/README.md): captura,
  etiquetado, balance y consentimiento.
- [`model/README.md`](model/README.md): contrato del modelo, configuración y
  diagnóstico.
- [`TESTING.md`](TESTING.md): matriz de pruebas, métricas de latencia/FPS,
  accesibilidad, consentimiento y seguridad.
