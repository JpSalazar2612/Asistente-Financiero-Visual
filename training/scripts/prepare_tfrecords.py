#!/usr/bin/env python3
"""Convierte anotaciones Pascal VOC a TFRecords para TensorFlow Object Detection API.

Requiere TensorFlow 2.15 (o una versión compatible con la API TFOD):
  pip install -r training/requirements.txt

Uso:
  python training/scripts/prepare_tfrecords.py --root training/dataset
  python training/scripts/prepare_tfrecords.py --root training/dataset --output training/dataset/tfrecords

Genera train.record, val.record y, si existe, test.record.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET

try:
    import tensorflow as tf
except ImportError:
    print(
        "ERROR: falta TensorFlow. Instala TensorFlow 2.15 en un entorno Python "
        "3.10/3.11 con: pip install -r training/requirements.txt",
        file=sys.stderr,
    )
    raise SystemExit(2)

try:
    from PIL import Image
except ImportError:
    Image = None

from classes import CLASS_IDS, CLASS_ORDER, IMAGE_EXTENSIONS, load_label_map, validate_class_order


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("training/dataset"))
    parser.add_argument("--label-map", type=Path, default=Path("training/label_map.pbtxt"))
    parser.add_argument("--output", type=Path, default=None)
    parser.add_argument("--splits", nargs="+", default=["train", "val", "test"])
    return parser.parse_args()


def bytes_feature(values):
    if isinstance(values, (bytes, str)):
        values = [values]
    return tf.train.Feature(bytes_list=tf.train.BytesList(value=[
        value.encode("utf-8") if isinstance(value, str) else value for value in values
    ]))


def int64_feature(values):
    if not isinstance(values, (list, tuple)):
        values = [values]
    return tf.train.Feature(int64_list=tf.train.Int64List(value=[int(value) for value in values]))


def float_feature(values):
    if not isinstance(values, (list, tuple)):
        values = [values]
    return tf.train.Feature(float_list=tf.train.FloatList(value=[float(value) for value in values]))


def read_image_size(image_path: Path, xml_root: ET.Element) -> tuple[int, int]:
    if Image is not None:
        with Image.open(image_path) as image:
            return image.size
    size = xml_root.find("size")
    if size is None:
        raise ValueError("La imagen no tiene dimensiones y el XML no declara <size>.")
    return int(size.findtext("width", "0")), int(size.findtext("height", "0"))


def create_example(image_path: Path, xml_path: Path, valid_classes: set[str]) -> tuple[tf.train.Example, Counter]:
    root = ET.parse(xml_path).getroot()
    width, height = read_image_size(image_path, root)
    if width <= 0 or height <= 0:
        raise ValueError("Dimensiones de imagen inválidas.")

    encoded = image_path.read_bytes()
    if not encoded:
        raise ValueError("La imagen está vacía.")

    format_name = image_path.suffix.lower().lstrip(".").replace("jpeg", "jpg")

    xmins, xmaxs, ymins, ymaxs = [], [], [], []
    classes_text, classes = [], []
    counts: Counter = Counter()

    for node in root.findall("object"):
        name = (node.findtext("name") or "").strip()
        if name not in valid_classes:
            raise ValueError(f"Clase desconocida {name!r} en {xml_path.name}.")

        box = node.find("bndbox")
        if box is None:
            raise ValueError(f"Objeto {name!r} sin bndbox en {xml_path.name}.")

        xmin = float(box.findtext("xmin", "0"))
        ymin = float(box.findtext("ymin", "0"))
        xmax = float(box.findtext("xmax", "0"))
        ymax = float(box.findtext("ymax", "0"))

        xmin = max(0.0, min(xmin, width - 1))
        ymin = max(0.0, min(ymin, height - 1))
        xmax = max(0.0, min(xmax, width - 1))
        ymax = max(0.0, min(ymax, height - 1))
        if xmax <= xmin or ymax <= ymin:
            raise ValueError(f"Caja sin área para {name!r} en {xml_path.name}.")

        xmins.append(xmin / width)
        xmaxs.append(xmax / width)
        ymins.append(ymin / height)
        ymaxs.append(ymax / height)
        classes_text.append(name)
        classes.append(CLASS_IDS[name])
        counts[name] += 1

    example = tf.train.Example(features=tf.train.Features(feature={
        "image/height": int64_feature(height),
        "image/width": int64_feature(width),
        "image/filename": bytes_feature(image_path.name),
        "image/source_id": bytes_feature(image_path.stem),
        "image/encoded": bytes_feature(encoded),
        "image/format": bytes_feature(format_name),
        "image/object/bbox/xmin": float_feature(xmins),
        "image/object/bbox/xmax": float_feature(xmaxs),
        "image/object/bbox/ymin": float_feature(ymins),
        "image/object/bbox/ymax": float_feature(ymaxs),
        "image/object/class/text": bytes_feature(classes_text),
        "image/object/class/label": int64_feature(classes),
        "image/object/is_crowd": int64_feature([0] * len(classes)),
    }))
    return example, counts


def main() -> int:
    args = parse_args()
    root = args.root.resolve()
    label_map = load_label_map(args.label_map)
    errors = validate_class_order(label_map)
    if errors:
        print("ERROR: label map inválido:", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 2

    output_dir = (args.output or (root / "tfrecords")).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    total = 0
    for split in args.splits:
        image_dir = root / "images" / split
        annotation_dir = root / "annotations" / split
        if not image_dir.is_dir() or not annotation_dir.is_dir():
            if split == "test":
                print(f"AVISO: no hay split {split}; se omite.")
                continue
            print(f"ERROR: faltan carpetas para el split {split}.", file=sys.stderr)
            return 1

        images = {
            path.stem: path for path in image_dir.iterdir()
            if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS
        }
        xmls = sorted(annotation_dir.glob("*.xml"))
        if not xmls:
            print(f"ERROR: no hay XML en {annotation_dir}.", file=sys.stderr)
            return 1

        record_path = output_dir / f"{split}.record"
        counts: Counter = Counter()
        written = 0
        skipped: list[str] = []

        with tf.io.TFRecordWriter(str(record_path)) as writer:
            for xml_path in xmls:
                image_path = images.get(xml_path.stem)
                if image_path is None:
                    skipped.append(f"{xml_path.stem}: falta imagen")
                    continue
                try:
                    example, object_counts = create_example(image_path, xml_path, set(CLASS_ORDER))
                    writer.write(example.SerializeToString())
                    counts.update(object_counts)
                    written += 1
                except Exception as error:  # noqa: BLE001 - se informa y se continúa
                    skipped.append(f"{xml_path.name}: {error}")

        total += written
        print(f"\n{split}: {written} imágenes -> {record_path}")
        print(f"Objetos: {sum(counts.values())}")
        for name in CLASS_ORDER:
            if counts[name]:
                print(f"  {name:<14} {counts[name]}")
        if skipped:
            print(f"AVISO: {len(skipped)} archivos omitidos:")
            for item in skipped[:10]:
                print(f"  - {item}")

    if total == 0:
        print("ERROR: no se escribió ningún ejemplo.", file=sys.stderr)
        return 1

    print("\nListo. Siguiente paso: configura y lanza el entrenamiento TFOD.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
