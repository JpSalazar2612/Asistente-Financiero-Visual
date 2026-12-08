"""Exporta el clasificador entrenado a Core ML.

1. Reconstruye el modelo sin capas de aumento.
2. Exporta SavedModel de inferencia.
3. Convierte a ONNX y luego a Core ML con etiquetas de clase.
4. Evalúa el modelo Core ML contra el split de test.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers

ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / "training" / "classifier" / "artifacts"
DATASET = ROOT / "training" / "classifier" / "dataset"
LABELS = json.loads((ROOT / "training" / "classifier" / "labels.json").read_text())
IMAGE_SIZE = (224, 224)


def build_inference_model() -> keras.Model:
    base = keras.applications.MobileNetV3Small(
        include_top=False,
        weights=None,
        input_shape=(*IMAGE_SIZE, 3),
        include_preprocessing=False,
        name="MobileNetV3Small",
    )
    base.trainable = False
    inputs = keras.Input(shape=(*IMAGE_SIZE, 3), name="image_input")
    x = layers.Rescaling(1.0 / 127.5, offset=-1.0)(inputs)
    x = base(x, training=False)
    x = layers.GlobalAveragePooling2D()(x)
    x = layers.Dropout(0.3)(x)
    outputs = layers.Dense(len(LABELS), activation="softmax", name="predictions")(x)
    return keras.Model(inputs, outputs, name="money_classifier_inference")


def main() -> None:
    best = keras.models.load_model(ARTIFACTS / "best.keras")
    inference = build_inference_model()
    inference.set_weights(best.get_weights())

    sample = np.random.rand(4, 224, 224, 3).astype("float32") * 255
    original = best(sample, training=False).numpy()
    rebuilt = inference(sample, training=False).numpy()
    difference = float(np.max(np.abs(original - rebuilt)))
    print(f"diferencia máxima entre modelos: {difference:.6f}")
    if difference > 1e-4:
        raise SystemExit("El modelo reconstruido no coincide con el entrenado")

    saved_model = ARTIFACTS / "saved_model_inference"
    if saved_model.exists():
        subprocess.run(["rm", "-rf", str(saved_model)], check=True)
    inference.export(saved_model)

    onnx_path = ARTIFACTS / "money_classifier.onnx"
    subprocess.run(
        [
            sys.executable,
            "-m",
            "tf2onnx.convert",
            "--saved-model",
            str(saved_model),
            "--output",
            str(onnx_path),
            "--opset",
            "13",
        ],
        check=True,
    )

    import coremltools as ct

    coreml_model = ct.convert(
        str(onnx_path),
        inputs=[ct.ImageType(name="image", shape=(1, 224, 224, 3), scale=1.0)],
        classifier_config=ct.ClassifierConfig(LABELS),
        minimum_deployment_target=ct.target.macOS13,
        convert_to="mlprogram",
    )
    coreml_model.author = "Asistente Financiero Visual"
    coreml_model.short_description = "Clasificador de billetes y monedas mexicanas"
    mlpackage = ARTIFACTS / "MoneyClassifier.mlpackage"
    if mlpackage.exists():
        subprocess.run(["rm", "-rf", str(mlpackage)], check=True)
    coreml_model.save(str(mlpackage))
    print("Core ML guardado:", mlpackage)

    # Evaluación con coremltools sobre el split de test.
    predictions = coreml_model.get_spec().description.output[0].name
    print("salida del modelo:", predictions)

    correct = 0
    total = 0
    confusion: dict[str, dict[str, int]] = {label: {other: 0 for other in LABELS} for label in LABELS}
    from PIL import Image

    for label in LABELS:
        folder = DATASET / "test" / label
        for image_path in sorted(folder.glob("*.jpg")):
            image = Image.open(image_path).convert("RGB")
            output = coreml_model.predict({"image": image})
            scores = np.array(output["classLabel_probs"])
            predicted_index = int(np.argmax(scores))
            predicted = LABELS[predicted_index]
            total += 1
            correct += predicted == label
            confusion[label][predicted] += 1

    print(f"Core ML test accuracy: {correct / max(1, total):.4f} ({correct}/{total})")
    for label in LABELS:
        row = confusion[label]
        hits = row[label]
        support = sum(row.values())
        if support:
            print(f"  {label:12s} {hits}/{support}")


if __name__ == "__main__":
    main()
