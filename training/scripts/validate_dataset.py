#!/usr/bin/env python3
"""Valida un dataset Pascal VOC para el Asistente Financiero Visual.

Comprueba:
  - pares imagen/XML y nombres de clase;
  - cajas dentro de la imagen y con área positiva;
  - imágenes duplicadas por SHA-256;
  - conteo por clase y por split;
  - balance de clases y mínimos recomendados.

Uso:
  python training/scripts/validate_dataset.py --root training/dataset
  python training/scripts/validate_dataset.py --root training/dataset --strict
  python training/scripts/validate_dataset.py --root training/dataset --json-out reporte.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET

try:
    from PIL import Image
except ImportError:  # pragma: no cover - solo se ejecuta sin Pillow
    Image = None

from classes import (
    CLASS_ORDER,
    DISPLAY_NAMES,
    IMAGE_EXTENSIONS,
    load_label_map,
    validate_class_order,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("training/dataset"))
    parser.add_argument("--label-map", type=Path, default=Path("training/label_map.pbtxt"))
    parser.add_argument("--min-per-class", type=int, default=100)
    parser.add_argument("--max-balance-ratio", type=float, default=8.0)
    parser.add_argument("--strict", action="store_true", help="Falla también por advertencias.")
    parser.add_argument("--json-out", type=Path, default=None)
    return parser.parse_args()


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def find_images(folder: Path) -> list[Path]:
    if not folder.exists():
        return []
    return sorted(
        path for path in folder.rglob("*")
        if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS
    )


def read_annotation(xml_path: Path, image_path: Path, valid_classes: set[str]) -> tuple[list[dict], list[str]]:
    errors: list[str] = []
    objects: list[dict] = []

    try:
        tree = ET.parse(xml_path)
        root = tree.getroot()
    except ET.ParseError as error:
        return [], [f"{xml_path}: XML inválido ({error})"]

    size = root.find("size")
    width = height = None
    if size is not None:
        try:
            width = int(float(size.findtext("width", "")))
            height = int(float(size.findtext("height", "")))
        except (TypeError, ValueError):
            pass

    if Image is not None:
        try:
            with Image.open(image_path) as image:
                real_width, real_height = image.size
        except Exception as error:  # noqa: BLE001 - reportar cualquier imagen ilegible
            return [], [f"{image_path}: no se pudo abrir ({error})"]
        if width and height and (width, height) != (real_width, real_height):
            errors.append(
                f"{xml_path}: tamaño declarado {width}x{height}, real {real_width}x{real_height}."
            )
        width, height = real_width, real_height

    if not width or not height:
        return [], [f"{xml_path}: faltan dimensiones de la imagen."]

    for index, node in enumerate(root.findall("object")):
        name = (node.findtext("name") or "").strip()
        if name not in valid_classes:
            errors.append(f"{xml_path}: objeto {index} usa clase desconocida {name!r}.")
            continue

        box = node.find("bndbox")
        if box is None:
            errors.append(f"{xml_path}: objeto {name} sin bndbox.")
            continue

        try:
            xmin = float(box.findtext("xmin", ""))
            ymin = float(box.findtext("ymin", ""))
            xmax = float(box.findtext("xmax", ""))
            ymax = float(box.findtext("ymax", ""))
        except (TypeError, ValueError):
            errors.append(f"{xml_path}: coordenadas no numéricas en {name}.")
            continue

        if xmax <= xmin or ymax <= ymin:
            errors.append(f"{xml_path}: caja sin área en {name}.")
            continue
        if xmin < -1 or ymin < -1 or xmax > width + 1 or ymax > height + 1:
            errors.append(f"{xml_path}: caja fuera de la imagen en {name}.")
            continue

        objects.append({
            "class": name,
            "xmin": max(0.0, xmin),
            "ymin": max(0.0, ymin),
            "xmax": min(float(width), xmax),
            "ymax": min(float(height), ymax),
        })

    return objects, errors


def main() -> int:
    args = parse_args()
    root = args.root.resolve()
    warnings: list[str] = []
    errors: list[str] = []

    if not root.is_dir():
        print(f"ERROR: no existe {root}", file=sys.stderr)
        return 2

    label_map = load_label_map(args.label_map)
    label_errors = validate_class_order(label_map)
    errors.extend(label_errors)

    splits: list[str] = []
    for split in ("train", "val", "test"):
        if (root / "images" / split).is_dir() or (root / "annotations" / split).is_dir():
            splits.append(split)
    if not splits:
        errors.append(f"No se encontraron carpetas images/{'{train,val}'} dentro de {root}.")

    counts: dict[str, Counter] = {}
    total_counts: Counter = Counter()
    hashes: dict[str, Path] = {}
    duplicates: list[tuple[Path, Path]] = []
    image_count = 0
    object_count = 0

    for split in splits:
        image_dir = root / "images" / split
        annotation_dir = root / "annotations" / split
        images = find_images(image_dir)
        xmls = sorted(annotation_dir.rglob("*.xml")) if annotation_dir.is_dir() else []
        counts[split] = Counter()

        if not images:
            errors.append(f"{split}: no hay imágenes en {image_dir}.")
        if not xmls:
            errors.append(f"{split}: no hay XML en {annotation_dir}.")

        image_stems = {path.stem: path for path in images}
        xml_stems = {path.stem for path in xmls}

        for stem in sorted(image_stems.keys() - xml_stems):
            errors.append(f"{split}: falta XML para {image_stems[stem].name}.")
        for stem in sorted(xml_stems - image_stems.keys()):
            errors.append(f"{split}: falta imagen para {stem}.xml.")

        for xml_path in xmls:
            image_path = image_stems.get(xml_path.stem)
            if image_path is None:
                continue
            image_count += 1

            digest = sha256(image_path)
            if digest in hashes:
                duplicates.append((hashes[digest], image_path))
            else:
                hashes[digest] = image_path

            objects, annotation_errors = read_annotation(xml_path, image_path, set(CLASS_ORDER))
            errors.extend(annotation_errors)
            if not objects:
                warnings.append(f"{xml_path}: no contiene objetos anotados.")
            for obj in objects:
                counts[split][obj["class"]] += 1
                total_counts[obj["class"]] += 1
                object_count += 1

    if duplicates:
        warnings.append(
            f"Se encontraron {len(duplicates)} imágenes duplicadas por contenido; "
            "revisa que no estén en train y val a la vez."
        )
        for first, second in duplicates[:20]:
            warnings.append(f"Duplicada: {first} == {second}")

    for split in splits:
        missing = [name for name in CLASS_ORDER if counts[split][name] == 0]
        if missing:
            warnings.append(
                f"{split}: clases sin ejemplos: {', '.join(missing)}. "
                "No podrás medir su recall en ese split."
            )

    below_minimum = [
        f"{name} ({total_counts[name]} < {args.min_per_class})"
        for name in CLASS_ORDER
        if total_counts[name] < args.min_per_class
    ]
    if below_minimum:
        warnings.append(
            "Clases por debajo del mínimo recomendado: " + ", ".join(below_minimum)
        )

    nonzero = [count for count in total_counts.values() if count > 0]
    balance_ratio = (max(nonzero) / min(nonzero)) if nonzero else 0.0
    if balance_ratio > args.max_balance_ratio:
        warnings.append(
            f"Desbalance alto: la clase más frecuente tiene {balance_ratio:.1f}× "
            f"más ejemplos que la menos frecuente (umbral {args.max_balance_ratio:.1f}×)."
        )

    print("\nAsistente Financiero Visual · validación del dataset")
    print(f"Raíz: {root}")
    print(f"Imágenes: {image_count} | Objetos: {object_count}")
    print(f"Balance máx/mín: {balance_ratio:.2f}×\n")
    print(f"{'Clase':<14}{'Total':>8}" + "".join(f"{split:>8}" for split in splits))
    for name in CLASS_ORDER:
        print(
            f"{name:<14}{total_counts[name]:>8}"
            + "".join(f"{counts[split][name]:>8}" for split in splits)
        )

    if warnings:
        print("\nADVERTENCIAS")
        for warning in warnings:
            print(f"  - {warning}")

    if errors:
        print("\nERRORES")
        for error in errors:
            print(f"  - {error}")

    report = {
        "root": str(root),
        "images": image_count,
        "objects": object_count,
        "splits": splits,
        "counts": {split: dict(counts[split]) for split in splits},
        "totals": {name: total_counts[name] for name in CLASS_ORDER},
        "balance_ratio": balance_ratio,
        "warnings": warnings,
        "errors": errors,
    }
    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nReporte escrito en {args.json_out}")

    if errors:
        return 1
    if warnings and args.strict:
        return 1
    if not warnings:
        print("\nDataset válido. Continúa con prepare_tfrecords.py.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
