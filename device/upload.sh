#!/bin/bash
# ESP32 (XIAO ESP32-S3) へ paperframe を書き込む。
# ボードは書き込み後にディープスリープで USB が切れるため、ポートが現れたらすぐ書き込む。
set -e

cd "$(dirname "$0")/.."
FQBN="esp32:esp32:XIAO_ESP32S3:PSRAM=opi"
SKETCH="device/paperframe"

arduino-cli compile --fqbn "$FQBN" "$SKETCH"

for attempt in 1 2 3; do
  echo "ボードを待っています（USB を挿し直してください）... 試行 $attempt"
  PORT=""
  for _ in $(seq 1 60); do
    PORT=$(ls /dev/cu.usbmodem* 2>/dev/null | head -1 || true)
    [ -n "$PORT" ] && break
    sleep 1
  done
  if [ -z "$PORT" ]; then
    echo "ボードが見つかりませんでした" >&2
    exit 1
  fi
  if arduino-cli upload --fqbn "$FQBN" -p "$PORT" "$SKETCH"; then
    echo "書き込み完了: $PORT"
    exit 0
  fi
  echo "書き込みに失敗しました。再試行します" >&2
  sleep 2
done

exit 1
