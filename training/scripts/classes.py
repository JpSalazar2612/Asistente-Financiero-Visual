"""Clases compartidas por las utilidades de entrenamiento.

El orden debe coincidir con js/config.js y con training/label_map.pbtxt.
Cada denominación agrupa anverso y reverso en una sola clase.
"""

from __future__ import annotations

from pathlib import Path
import re

CLASS_ORDER = [
    "billete_20",
    "billete_50",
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

CLASS_VALUES = {
    "billete_20": 20,
    "billete_50": 50,
    "billete_100": 100,
    "billete_200": 200,
    "billete_500": 500,
    "billete_1000": 1000,
    "moneda_1": 1,
    "moneda_2": 2,
    "moneda_5": 5,
    "moneda_10": 10,
    "moneda_20": 20,
}

CLASS_IDS = {name: index + 1 for index, name in enumerate(CLASS_ORDER)}
ID_TO_CLASS = {index: name for name, index in CLASS_IDS.items()}

DISPLAY_NAMES = {
    "billete_20": "Billete de 20 pesos",
    "billete_50": "Billete de 50 pesos",
    "billete_100": "Billete de 100 pesos",
    "billete_200": "Billete de 200 pesos",
    "billete_500": "Billete de 500 pesos",
    "billete_1000": "Billete de 1,000 pesos",
    "moneda_1": "Moneda de 1 peso",
    "moneda_2": "Moneda de 2 pesos",
    "moneda_5": "Moneda de 5 pesos",
    "moneda_10": "Moneda de 10 pesos",
    "moneda_20": "Moneda de 20 pesos",
}

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


def load_label_map(path: str | Path) -> dict[str, int]:
    """Lee un label_map.pbtxt sencillo y devuelve {nombre: id}."""
    text = Path(path).read_text(encoding="utf-8")
    items = re.findall(r"item\s*\{(.*?)\}", text, flags=re.DOTALL)
    result: dict[str, int] = {}
    for item in items:
        name_match = re.search(r"name\s*:\s*['\"]([^'\"]+)['\"]", item)
        id_match = re.search(r"id\s*:\s*(\d+)", item)
        if name_match and id_match:
            result[name_match.group(1)] = int(id_match.group(1))
    return result


def validate_class_order(label_map: dict[str, int]) -> list[str]:
    """Devuelve errores si el label map no coincide con CLASS_ORDER."""
    errors: list[str] = []
    if set(label_map) != set(CLASS_ORDER):
        missing = sorted(set(CLASS_ORDER) - set(label_map))
        extra = sorted(set(label_map) - set(CLASS_ORDER))
        if missing:
            errors.append(f"Faltan clases en label_map: {missing}")
        if extra:
            errors.append(f"Clases desconocidas en label_map: {extra}")
    for expected, name in enumerate(CLASS_ORDER, start=1):
        if label_map.get(name) != expected:
            errors.append(
                f"{name} debe tener id {expected}, pero tiene {label_map.get(name)!r}."
            )
    return errors
