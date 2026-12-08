# Dataset de billetes y monedas

Esta carpeta no incluye imágenes. El dataset debe construirse con fotos propias
o con una fuente pública cuya licencia permita entrenamiento y uso académico.
No subas el dataset al repositorio si contiene personas, números de serie,
documentos, ubicaciones u otros datos sensibles.

## Estructura esperada

La app se entrenó pensando en Pascal VOC, el formato que exporta LabelImg:

```text
training/dataset/
├── raw/
│   ├── images/              # fotos originales, sin dividir
│   └── annotations/         # un XML Pascal VOC por imagen
├── images/
│   ├── train/
│   ├── val/
│   └── test/                # opcional
├── annotations/
│   ├── train/
│   ├── val/
│   └── test/                # opcional
└── tfrecords/               # generado por prepare_tfrecords.py
```

Cada `images/<split>/foo.jpg` debe tener su `annotations/<split>/foo.xml`.
Los nombres base deben coincidir exactamente. Se aceptan `.jpg`, `.jpeg`,
`.png` y `.webp`; para entrenamiento se recomienda JPEG de alta calidad.

## Clases y orden

El orden es obligatorio y coincide con `js/config.js`,
`training/label_map.pbtxt` y el contrato del modelo:

| ID TFOD | Clase | Denominación |
| --- | --- | --- |
| 1 | `billete_20` | Billete de 20 pesos |
| 2 | `billete_50` | Billete de 50 pesos |
| 3 | `billete_100` | Billete de 100 pesos |
| 4 | `billete_200` | Billete de 200 pesos |
| 5 | `billete_500` | Billete de 500 pesos |
| 6 | `billete_1000` | Billete de 1,000 pesos |
| 7 | `moneda_1` | Moneda de 1 peso |
| 8 | `moneda_2` | Moneda de 2 pesos |
| 9 | `moneda_5` | Moneda de 5 pesos |
| 10 | `moneda_10` | Moneda de 10 pesos |
| 11 | `moneda_20` | Moneda de 20 pesos |

El ID 0 queda reservado para fondo. La app aplica `classIdOffset: 1` a las
salidas TFOD.

**Anverso y reverso comparten clase.** No crees `billete_100_frente` ni
`billete_100_reverso`: el modelo debe aprender ambas caras como la misma
denominación. Las series y firmas distintas tampoco son clases separadas.

No anotes el valor escrito como texto suelto. La etiqueta debe ser el nombre
exacto de la clase. Si una imagen contiene un billete y una moneda, anota ambos;
el modo suma los contará por separado.

## Protocolo de captura

Se necesitan **al menos 100 imágenes por clase** para un prototipo y **300–500
por clase** para una versión más robusta. Las monedas de 1, 2 y 5 pesos suelen
ser las más difíciles por su tamaño y desgaste; no las dejes para el final.

Para cada denominación, captura:

1. Anverso y reverso, al menos 25 imágenes de cada cara.
2. Luz natural, luz cálida, luz fría y luz baja; sin flash directo.
3. Fondo claro, oscuro, de madera, tela y escritorio.
4. Ángulos de 0°, 15°, 30° y 45°; ligeramente inclinado y plano.
5. Distancias de 15, 25 y 40 cm; en horizontal y vertical.
6. Billetes planos, con un doblez suave, arrugados y con una esquina levantada.
7. Monedas limpias, desgastadas, oscurecidas y con reflejos.
8. Oclusión parcial: un dedo en el borde, otra pieza encima, un objeto que tapa
   menos del 30 % de la pieza.
9. Varias piezas en la misma escena, separadas y sin superposición total.
10. Fondos negativos: manos vacías, escritorio, otras monedas no mexicanas,
    tarjetas, recibos y objetos metálicos que no sean dinero.

Para cada sesión, cambia la persona que sostiene la pieza, la mano, la mesa y
la iluminación. Si todas las fotos las toma la misma persona con el mismo fondo,
el modelo aprenderá ese contexto y fallará en el mundo real.

### Evita fugas entre splits

- Divide por **sesión de captura**, no por fotograma. Si dos fotos del mismo
  billete, en la misma mesa y con la misma luz quedan una en train y otra en
  val, la validación será optimista.
- No dupliques la misma imagen con recortes o aumentos entre splits.
- Mantén una clase rara (por ejemplo `moneda_20`) en train y val.
- Reserva un `test` con al menos 15 % de las imágenes y úsalo una sola vez al
  final. No ajustes hiperparámetros mirando test.

Puedes dividir con:

```powershell
python training/scripts/split_dataset.py `
  --images training/dataset/raw/images `
  --annotations training/dataset/raw/annotations `
  --output training/dataset
```

## Etiquetado con LabelImg

1. Instala LabelImg: `pip install labelImg` y ejecuta `labelImg`.
2. Abre `training/dataset/raw/images`.
3. En `View`, activa `Auto Save mode`.
4. En el selector de formato, elige **PascalVOC** (XML).
5. Crea las 11 clases con los nombres exactos de la tabla.
6. Dibuja la caja completa de la pieza. Incluye el borde visible, pero no el
   fondo sobrante. Si la pieza está doblada, la caja debe cubrir la silueta
   visible, no solo la parte plana.
7. Si una pieza está cortada por el borde de la foto, no la anotes a medias:
   descarta la imagen o vuelve a capturarla.
8. Guarda y revisa 20 XML al azar con `validate_dataset.py`.

Consejos de caja:

- Una caja por pieza. No anotes el número de serie, la firma ni el escudo.
- En monedas, la caja debe ser un cuadrado ajustado al círculo.
- En billetes rotados, la caja puede ser el rectángulo alineado a los ejes que
  contiene la pieza; no hace falta una caja rotada.
- No anotes objetos que no sean billetes o monedas mexicanas.
- Si una imagen no tiene ninguna pieza, déjala sin objetos; sirve como negativo.

## Balance de clases

El desbalance importa más que el número total. Un modelo con 500 fotos de
`billete_200` y 30 de `moneda_1` aprenderá a ignorar la moneda. Apunta a un
ratio máximo/mínimo menor o igual a **8×**; idealmente menor o igual a **3×**.

Si una clase tiene pocos ejemplos:

- captura más imágenes reales antes de recurrir a aumentos;
- repite la clase minoritaria en el muestreo del entrenamiento;
- aplica aumentos solo en train, nunca en val/test;
- no inventes ejemplos con imágenes generadas sin revisión.

## Aumentos recomendados

La pipeline de TFOD ya aplica aumentos aleatorios. Además, para este dominio:

- brillo y contraste suaves (±20 %);
- ruido gaussiano leve y desenfoque de movimiento pequeño;
- rotaciones de -10° a +10° y recortes que mantengan la pieza completa;
- cambios de temperatura de color;
- JPEG de baja calidad simulando cámaras de gama media;
- oclusiones sintéticas con rectángulos pequeños, sin tapar más del 25 %.

No uses volteo horizontal en billetes si eso confunde el anverso con el
reverso; como ambas caras son la misma clase, un espejo no cambia la etiqueta,
pero puede crear texto ilegible. Es aceptable con moderación, no como aumento
principal.

## Verificación

```powershell
python training/scripts/validate_dataset.py `
  --root training/dataset `
  --strict `
  --json-out training/dataset/report.json
```

El reporte debe mostrar 11 clases, cero errores y un balance razonable. Revisa
las advertencias de duplicados: una imagen repetida entre train y val invalida
la métrica.

## Privacidad, consentimiento y seguridad

- Pide consentimiento escrito a cualquier persona que aparezca en las fotos,
  aunque sea parcialmente. Guarda el consentimiento fuera del dataset público.
- No fotografíes números de serie, documentos, direcciones, placas ni pantallas.
- No publiques fotos con rostros, voces, ubicaciones o dinero real de alto valor.
- No transportes dinero real de alto valor para una sesión de fotos. Usa
  réplicas de entrenamiento o billetes de baja denominación cuando sea posible.
- Trabaja en un espacio privado y con acompañante si manipulas efectivo.
- Si una persona pide eliminar sus datos, borra las imágenes y los XML asociados
  y vuelve a entrenar si esas fotos ya estaban en el modelo.

Plantilla de consentimiento en [`../../TESTING.md`](../../TESTING.md).
