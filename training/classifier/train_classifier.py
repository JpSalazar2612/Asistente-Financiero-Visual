"""Entrena un clasificador de denominaciones con TensorFlow/Keras.

Arquitectura: MobileNetV3Small preentrenada en ImageNet + cabeza densa.
Entrada: 224x224 RGB con letterbox. Salida: 10 clases.
"""

from __future__ import annotations

import json
import os
import random
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import numpy as np
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers

ROOT = Path(__file__).resolve().parents[2]
DATASET = ROOT / "training" / "classifier" / "dataset"
OUT = ROOT / "training" / "classifier" / "artifacts"
LABELS = json.loads((ROOT / "training" / "classifier" / "labels.json").read_text())
IMAGE_SIZE = (224, 224)
BATCH = 32
SEED = 42

random.seed(SEED)
np.random.seed(SEED)
tf.random.set_seed(SEED)


def make_dataset(split: str, shuffle: bool) -> tf.data.Dataset:
    return keras.utils.image_dataset_from_directory(
        DATASET / split,
        labels="inferred",
        label_mode="categorical",
        class_names=LABELS,
        color_mode="rgb",
        image_size=IMAGE_SIZE,
        batch_size=BATCH,
        shuffle=shuffle,
        seed=SEED,
    )


train_ds = make_dataset("train", shuffle=True)
val_ds = make_dataset("val", shuffle=False)
test_ds = make_dataset("test", shuffle=False)

AUTOTUNE = tf.data.AUTOTUNE
train_ds = train_ds.prefetch(AUTOTUNE)
val_ds = val_ds.prefetch(AUTOTUNE)
test_ds = test_ds.prefetch(AUTOTUNE)

counts = np.array([len(list((DATASET / "train" / label).glob("*.jpg"))) for label in LABELS])
total = counts.sum()
class_weight = {index: float(total / (len(LABELS) * counts[index])) for index in range(len(LABELS))}
print("Conteo train:", dict(zip(LABELS, counts.tolist())))
print("Pesos de clase:", class_weight)

augmentation = keras.Sequential(
    [
        layers.RandomFlip("horizontal"),
        layers.RandomRotation(0.04),
        # Zoom moderado: ayuda a recortes de detección sin destruir el contexto de monedas.
        layers.RandomZoom((-0.18, 0.18)),
        layers.RandomTranslation(0.06, 0.06),
        layers.RandomBrightness(0.12),
        layers.RandomContrast(0.12),
    ],
    name="augmentation",
)

base = keras.applications.MobileNetV3Small(
    include_top=False,
    weights="imagenet",
    input_shape=(*IMAGE_SIZE, 3),
    include_preprocessing=False,
)
base.trainable = False

inputs = keras.Input(shape=(*IMAGE_SIZE, 3))
x = augmentation(inputs)
x = layers.Rescaling(1.0 / 127.5, offset=-1.0)(x)
x = base(x, training=False)
x = layers.GlobalAveragePooling2D()(x)
x = layers.Dropout(0.3)(x)
outputs = layers.Dense(len(LABELS), activation="softmax", name="predictions")(x)
model = keras.Model(inputs, outputs, name="money_classifier")

model.compile(
    optimizer=keras.optimizers.Adam(1e-3),
    loss="categorical_crossentropy",
    metrics=["accuracy"],
)
model.summary()

OUT.mkdir(parents=True, exist_ok=True)
best_path = OUT / "best.keras"
callbacks = [
    keras.callbacks.ModelCheckpoint(best_path, monitor="val_accuracy", save_best_only=True, verbose=1),
    keras.callbacks.EarlyStopping(monitor="val_accuracy", patience=5, restore_best_weights=True, verbose=1),
    keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=2, min_lr=1e-5, verbose=1),
]

print("\n=== Fase 1: cabeza con base congelada ===")
history1 = model.fit(
    train_ds,
    validation_data=val_ds,
    epochs=14,
    class_weight=class_weight,
    callbacks=callbacks,
    verbose=2,
)

print("\n=== Fase 2: ajuste fino de las últimas capas ===")
base.trainable = True
for layer in base.layers[:-45]:
    layer.trainable = False
for layer in base.layers:
    if isinstance(layer, layers.BatchNormalization):
        layer.trainable = False

model.compile(
    optimizer=keras.optimizers.Adam(2e-5),
    loss="categorical_crossentropy",
    metrics=["accuracy"],
)
history2 = model.fit(
    train_ds,
    validation_data=val_ds,
    epochs=12,
    class_weight=class_weight,
    callbacks=callbacks,
    verbose=2,
)

best = keras.models.load_model(best_path)
test_loss, test_accuracy = best.evaluate(test_ds, verbose=0)
print(f"\nTest accuracy: {test_accuracy:.4f} (loss {test_loss:.4f})")

predictions = best.predict(test_ds, verbose=0)
y_pred = np.argmax(predictions, axis=1)
y_true = np.concatenate([np.argmax(y, axis=1) for _, y in test_ds], axis=0)
matrix = np.zeros((len(LABELS), len(LABELS)), dtype=int)
for true, pred in zip(y_true, y_pred):
    matrix[true, pred] += 1

print("\nMatriz de confusión (filas = verdad, columnas = predicción)")
print(" " * 13 + " ".join(f"{label[:6]:>6s}" for label in LABELS))
for index, label in enumerate(LABELS):
    print(f"{label:12s} " + " ".join(f"{value:6d}" for value in matrix[index]))

per_class = {}
for index, label in enumerate(LABELS):
    tp = matrix[index, index]
    support = matrix[index].sum()
    predicted = matrix[:, index].sum()
    precision = tp / predicted if predicted else 0.0
    recall = tp / support if support else 0.0
    per_class[label] = {"precision": float(precision), "recall": float(recall), "support": int(support)}
    print(f"{label:12s} precision={precision:.3f} recall={recall:.3f} n={support}")

best.save(OUT / "money_classifier.keras")
best.export(OUT / "saved_model")

(OUT / "metrics.json").write_text(
    json.dumps(
        {
            "test_accuracy": float(test_accuracy),
            "test_loss": float(test_loss),
            "per_class": per_class,
            "labels": LABELS,
            "train_counts": dict(zip(LABELS, counts.tolist())),
            "history_1": {key: [float(v) for v in values] for key, values in history1.history.items()},
            "history_2": {key: [float(v) for v in values] for key, values in history2.history.items()},
        },
        indent=2,
    ),
    encoding="utf-8",
)
print("\nListo:", OUT)
