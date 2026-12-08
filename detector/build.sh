#!/bin/zsh
set -euo pipefail

# Construye la app nativa macOS Detector de Billetes desde este repositorio.
# Requiere Xcode Command Line Tools (swiftc) y macOS.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

APP_NAME="Detector de Billetes.app"
APP="/Applications/$APP_NAME"

# Modelo Core ML: usa MONEY_MODEL si se exporta, si no el del repositorio.
MODEL="${MONEY_MODEL:-$REPO_ROOT/detector/Resources/MoneyClassifier.mlmodelc}"

BUILD_DIR="$REPO_ROOT/build"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

echo "Compilando DetectorBilletes.swift..."
swiftc -O -swift-version 5 "$SCRIPT_DIR/DetectorBilletes.swift" -o "$BUILD_DIR/DetectorBilletes" \
  -framework AppKit -framework AVFoundation -framework Vision -framework CoreML

echo "Empaquetando app..."
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$SCRIPT_DIR/Info.plist" "$APP/Contents/Info.plist"
cp "$BUILD_DIR/DetectorBilletes" "$APP/Contents/MacOS/DetectorBilletes"
cp "$SCRIPT_DIR/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns" 2>/dev/null || true

if [[ -d "$MODEL" ]]; then
  cp -R "$MODEL" "$APP/Contents/Resources/MoneyClassifier.mlmodelc"
  echo "Modelo Core ML embebido: $MODEL"
else
  echo "AVISO: No se encontró modelo Core ML en $MODEL. La app usará solo OCR."
fi

codesign --force --deep --sign - "$APP" >/dev/null
echo "Construida: $APP"
