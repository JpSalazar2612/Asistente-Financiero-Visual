"""Prepara el dataset de clasificación a partir de los nombres de archivo.

Lee training/dataset/raw/images, agrupa por denominación y guarda imágenes
224x224 con letterbox en training/classifier/dataset/{train,val,test}/clase/.
"""

from __future__ import annotations

import json
import random
import re
import shutil
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "training" / "dataset" / "raw" / "images"
OUT = ROOT / "training" / "classifier" / "dataset"
SIZE = 224
SEED = 42

CLASSES = [
    "billete_20",
    "billete_100",
    "billete_200",
    "billete_500",
    "billete_1000",
    "moneda_1",
    "moneda_2",
    "moneda_5",
    "moneda_10",
    "moneda_20",
]

PATTERN = re.compile(r"^(billete|moneda)-(\d+)-", re.IGNORECASE)
SPLITS = {"train": 0.8, "val": 0.1, "test": 0.1}


def label_for(name: str) -> str | None:
    match = PATTERN.match(name)
    if match:
        value = f"{match.group(1).lower()}_{int(match.group(2))}"
        if value in CLASSES:
            return value
    low = name.lower()
    if low.startswith("500-"):
        return "billete_500"
    return None


def letterbox(image: Image.Image) -> Image.Image:
    image = ImageOps.exif_transpose(image).convert("RGB")
    return ImageOps.pad(image, (SIZE, SIZE), color=(0, 0, 0), method=Image.Resampling.LANCZOS)


def main() -> None:
    files = sorted(p for p in RAW.iterdir() if p.is_file())
    by_class: dict[str, list[Path]] = {name: [] for name in CLASSES}
    skipped: list[str] = []
    for path in files:
        label = label_for(path.name)
        if label is None:
            skipped.append(path.name)
            continue
        by_class[label].append(path)

    if OUT.exists():
        shutil.rmtree(OUT)

    rng = random.Random(SEED)
    manifest: list[dict[str, str]] = []
    for label in CLASSES:
        items = by_class[label][:]
        rng.shuffle(items)
        count = len(items)
        if count == 0:
            print(f"AVISO: {label} no tiene imágenes")
            continue
        n_test = max(1, int(round(count * SPLITS["test"])))
        n_val = max(1, int(round(count * SPLITS["val"])))
        if n_test + n_val >= count:
            n_val = max(1, count - n_test - 1)
        parts = {
            "test": items[:n_test],
            "val": items[n_test:n_test + n_val],
            "train": items[n_test + n_val:],
        }
        for split, paths in parts.items():
            folder = OUT / split / label
            folder.mkdir(parents=True, exist_ok=True)
            for index, path in enumerate(paths):
                try:
                    with Image.open(path) as image:
                        processed = letterbox(image)
                except Exception as error:  # noqa: BLE001
                    print(f"error {path.name}: {error}")
                    continue
                target = folder / f"{label}_{index:04d}.jpg"
                processed.save(target, "JPEG", quality=92)
                manifest.append({"path": str(target), "label": label, "split": split})

    (ROOT / "training" / "classifier" / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    (ROOT / "training" / "classifier" / "labels.json").write_text(
        json.dumps(CLASSES, indent=2), encoding="utf-8"
    )

    print("Clases:")
    for label in CLASSES:
        counts = {split: len(list((OUT / split / label).glob("*.jpg"))) for split in SPLITS}
        print(f"  {label:12s} train={counts['train']:3d} val={counts['val']:3d} test={counts['test']:3d}")
    print(f"Total: {len(manifest)}")
    if skipped:
        print(f"Omitidos sin etiqueta: {skipped}")


if __name__ == "__main__":
    main()
