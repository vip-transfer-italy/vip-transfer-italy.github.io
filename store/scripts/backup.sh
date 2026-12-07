#!/usr/bin/env bash
# Ежедневный бэкап БД. Добавьте в crontab сервера:
#   15 4 * * * /opt/shop/store/scripts/backup.sh >> /var/log/shop-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
FILE="backups/shop-$(date +%F).sql.gz"
docker compose exec -T db pg_dump -U shop shop | gzip > "$FILE"
# хранить 14 последних
ls -1t backups/shop-*.sql.gz | tail -n +15 | xargs -r rm --
echo "$(date) backup ok: $FILE"
