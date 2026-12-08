"""Convierte el ONNX entrenado en TensorFlow a Core ML vía PyTorch."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from onnx2torch import convert as onnx_to_torch

ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / "training" / "classifier" / "artifacts"
DATASET = ROOT / "training" / "classifier" / "dataset"
LABELS = json.loads((ROOT / "training" / "classifier" / "labels.json").read_text())


class Wrapper(torch.nn.Module):
    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # Core ML entrega NCHW; el modelo ONNX usa NHWC y valores 0..255.
        return self.model(x.permute(0, 2, 3, 1))


def main() -> None:
    torch_model = onnx_to_torch(str(ARTIFACTS / "money_classifier.onnx")).eval()
    wrapper = Wrapper(torch_model).eval()
    example = torch.rand(1, 3, 224, 224) * 255
    with torch.no_grad():
        traced = torch.jit.trace(wrapper, example)
        reference = wrapper(example).numpy()[0]

    import coremltools as ct

    model = ct.convert(
        traced,
        inputs=[ct.TensorType(name="image", shape=(1, 3, 224, 224))],
        classifier_config=ct.ClassifierConfig(LABELS),
        minimum_deployment_target=ct.target.macOS13,
        convert_to="mlprogram",
    )
    model.author = "Asistente Financiero Visual"
    model.short_description = "Clasificador de billetes y monedas mexicanas"
    package = ARTIFACTS / "MoneyClassifier.mlpackage"
    if package.exists():
        import shutil

        shutil.rmtree(package)
    model.save(str(package))
    print("Core ML guardado:", package)

    # Validación con coremltools y el split de test.
    correct = 0
    total = 0
    for label in LABELS:
        for image_path in sorted((DATASET / "test" / label).glob("*.jpg")):
            image = Image.open(image_path).convert("RGB")
            arr = np.asarray(image, dtype=np.float32).transpose(2, 0, 1)[None]
            output = model.predict({"image": arr})
            probs = output["classLabel_probs"]
            scores = np.array([probs[label] for label in LABELS])
            predicted = LABELS[int(np.argmax(scores))]
            total += 1
            correct += predicted == label
    print(f"Core ML test accuracy: {correct / max(1, total):.4f} ({correct}/{total})")

    sample = Image.open(next((DATASET / "test" / LABELS[1]).glob("*.jpg"))).convert("RGB")
    arr = np.asarray(sample, dtype=np.float32).transpose(2, 0, 1)[None]
    output = model.predict({"image": arr})
    probs = output["classLabel_probs"]
    scores = np.array([probs[label] for label in LABELS])
    print("suma de probabilidades:", float(scores.sum()))
    print("muestra:", [(LABELS[i], round(float(scores[i]), 3)) for i in np.argsort(scores)[::-1][:3]])
    array = np.asarray(sample, dtype=np.float32)
    with torch.no_grad():
        torch_scores = wrapper(torch.from_numpy(array).permute(2, 0, 1).unsqueeze(0)).numpy()[0]
    print("referencia torch:", [(LABELS[i], round(float(torch_scores[i]), 3)) for i in np.argsort(torch_scores)[::-1][:3]])


if __name__ == "__main__":
    main()
