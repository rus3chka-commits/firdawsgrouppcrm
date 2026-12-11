#!/usr/bin/env bash
# Ночная копия всех CRM сервера: целостный снимок базы (sqlite3 .backup, хранится 30 дней)
# и докопирование новых записей разговоров. Копии: /var/backups/crm/<имя>/
set -uo pipefail
ROOT=/srv/crm
for d in "$ROOT"/*/; do
  n="$(basename "$d")"
  [[ "$n" == _* ]] && continue
  db="$d/data/crm.sqlite"
  [ -f "$db" ] || continue
  out="/var/backups/crm/$n"
  mkdir -p "$out"
  f="$out/crm-$(date +%F).sqlite"
  if sqlite3 "$db" ".backup '$f'"; then
    gzip -f "$f"
  else
    echo "Копия $n не удалась" >&2
  fi
  find "$out" -name 'crm-*.sqlite.gz' -mtime +30 -delete
  if [ -d "$d/data/recordings" ]; then
    mkdir -p "$out/recordings"
    cp -an "$d/data/recordings/." "$out/recordings/"
  fi
done
