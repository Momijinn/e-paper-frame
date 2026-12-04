#!/bin/sh
set -eu

# CRON_SCHEDULE: 写真生成の周期 (デフォルト: 毎日 5:55, 8:55, 11:55, 14:55, 17:55, 20:55 / ESP32 の更新 6:00, 9:00, 12:00, 15:00, 18:00, 21:00 の 5 分前)
SCHEDULE="${CRON_SCHEDULE:-55 5,8,11,14,17,20 * * *}"
echo "$SCHEDULE cd /app && npm run build" > /tmp/crontab
echo "cron: $SCHEDULE"

npm run build || echo "initial build failed" >&2

supercronic /tmp/crontab &

exec node scripts/serve.mjs
