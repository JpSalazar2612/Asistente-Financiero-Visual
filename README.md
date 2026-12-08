# Asistente Financiero Visual

Detector de billetes y monedas mexicanas para macOS. Combina un clasificador de red neuronal (TensorFlow → Core ML) con OCR (Apple Vision) para reconocer denominaciones en tiempo real por cámara, suma varios billetes/monedas a la vez y anuncia el total por voz en español.

## Requisitos

- macOS (probado en macOS 27 / macOS Sequoia)
- Xcode Command Line Tools (`xcode-select --install`)
- Una cámara (integrada o externa)

## Instalación y compilación

1. Clona el repositorio:

```bash
git clone https://github.com/JpSalazar2612/Asistente-Financiero-Visual.git
cd Asistente-Financiero-Visual/detector
```

2. Dale permiso de ejecución al script de compilación:

```bash
chmod +x build.sh
```

3. Compila y empaqueta la app:

```bash
./build.sh
```

Esto genera `/Applications/Detector de Billetes.app`, firmado en modo ad-hoc.

4. Abre la app:

```bash
open "/Applications/Detector de Billetes.app"
```

Si macOS bloquea la apertura por ser de desarrollador no identificado, ve a **Ajustes del Sistema → Privacidad y Seguridad → Seguridad** y haz clic en "Abrir de todos modos".

## Uso

- **Cámara**: muestra billetes o monedas mexicanas frente a la cámara. La app dibuja una caja alrededor de cada uno con el valor y la confianza (ej. "Billete $100 · 96%"). Alterna entre modo "Individual" (anuncia cada uno) y "Suma" (acumula el total en escena).
- **Suma acumulada**: muestra el total en escena con el desglose por denominación.
- **Ajustes**: velocidad de la voz, tiempo de repetición, háptica y privacidad (todo se procesa localmente, sin internet).
- Usa los botones **Repetir** / **Pausar** para controlar la voz.

## Modelo

El clasificador está en `detector/Resources/MoneyClassifier.mlmodelc` (Core ML, `mlprogram`, macOS 13+).

- Arquitectura: MobileNetV3Small, entrada 224×224, 10 clases (billetes $20/$100/$200/$500/$1000 y monedas $1/$2/$5/$10/$20).
- Precisión en test: 87.9%.
- OCR cubre el billete de $50 (no existe en el dataset de entrenamiento) y refuerza monedas mediante texto impreso ("UN PESO", "DOS PESOS", etc.).

### Reentrenar el modelo

Desde la raíz del repositorio:

```bash
cd training/classifier
# Crea el venv y activa
python3 -m venv .venv-tf
source .venv-tf/bin/activate
pip install tensorflow==2.18.1 keras==3.8.0
# Prepara dataset (si no existe)
python prepare_dataset.py
# Entrena
python train_classifier.py
# Exporta a Core ML
python onnx_to_coreml.py
```

El modelo resultante va a `training/classifier/artifacts/MoneyClassifier.mlpackage`; compílalo a `.mlmodelc` y copia a `detector/Resources/`.

## Estructura del repositorio

```
detector/DetectorBilletes.swift   # Código fuente nativo de la app (Swift)
detector/build.sh                 # Script de compilación y empaquetado
detector/Resources/               # Modelo Core ML (MoneyClassifier.mlmodelc)
training/classifier/              # Scripts de entrenamiento y exportación
.gitignore                        # Ignora dataset, venv, artifacts y logs
```

## Notas

- Todo se procesa en el dispositivo (cámara + red neuronal + OCR). No se envía nada a internet.
- Las fotos de entrenamiento y el entorno virtual de TensorFlow no se suben al repo por su tamaño; se generan localmente con los scripts de `training/classifier/`.
