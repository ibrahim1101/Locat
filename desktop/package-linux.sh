#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="$ROOT_DIR/desktop"
OUT_DIR="$DESKTOP_DIR/target/packages"

echo "Building Locat web bundle..."
(cd "$ROOT_DIR" && npm run build)

echo "Building Locat desktop binary (Linux)..."
(cd "$DESKTOP_DIR" && cargo tauri build --bundles deb,appimage)

mkdir -p "$OUT_DIR"
find "$DESKTOP_DIR/target/release/bundle" -type f \( -name "*.deb" -o -name "*.AppImage" \) -exec cp -f {} "$OUT_DIR/" \;

echo "Linux packages ready in $OUT_DIR"
ls -lh "$OUT_DIR"
