#!/usr/bin/env bash
# Копия базы CRM: целостный снимок через sqlite3 .backup, старше 30 дней удаляются
set -euo pipefail
DIR=/var/backups/crm
mkdir -p "$DIR"
sqlite3 /opt/crm/data/crm.sqlite ".backup '$DIR/crm-$(date +%F).sqlite'"
gzip -f "$DIR/crm-$(date +%F).sqlite"
find "$DIR" -name 'crm-*.sqlite.gz' -mtime +30 -delete
