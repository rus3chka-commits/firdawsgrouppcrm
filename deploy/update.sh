#!/usr/bin/env bash
# Выкладка кода с этого компьютера на сервер с несколькими CRM:
#   deploy/update.sh root@<IP> [имя CRM | all] [ключ ssh]
#   deploy/update.sh root@1.2.3.4              — только загрузить код в /srv/crm/_release (первый раз)
#   deploy/update.sh root@1.2.3.4 firdaws      — загрузить и обновить CRM firdaws
#   deploy/update.sh root@1.2.3.4 all          — обновить все CRM сервера
# Выкладываются файлы рабочей папки без .env, data, node_modules и .git. База и настройки CRM на сервере не трогаются.
set -euo pipefail
TARGET="${1:?Укажите сервер: root@1.2.3.4}"
WHICH="${2:-}"
KEY="${3:-$HOME/.ssh/ant-crm}"
SSH=(ssh -o StrictHostKeyChecking=accept-new)
[ -f "$KEY" ] && SSH+=(-i "$KEY")
cd "$(dirname "$0")/.."

echo "== Загрузка кода в /srv/crm/_release"
tar -c --exclude=./node_modules --exclude=./data --exclude=./.env --exclude=./.git --exclude=./.claude --exclude='*.zip' -f - . \
  | "${SSH[@]}" "$TARGET" 'set -e; rm -rf /srv/crm/_release.new; mkdir -p /srv/crm/_release.new; tar -x -C /srv/crm/_release.new; rm -rf /srv/crm/_release; mv /srv/crm/_release.new /srv/crm/_release'

[ -z "$WHICH" ] && { echo "Код загружен. Первая установка: server-init.sh, затем add-crm <имя> <домен>"; exit 0; }

"${SSH[@]}" "$TARGET" "WHICH='$WHICH' bash -s" <<'EOF'
set -euo pipefail
ROOT=/srv/crm
command -v add-crm >/dev/null || { echo "Сервер не подготовлен: bash $ROOT/_release/deploy/server-init.sh"; exit 1; }
# Скрипты управления обновляются вместе с кодом
install -m 755 "$ROOT/_release/deploy/add-crm.sh" /usr/local/bin/add-crm
install -m 755 "$ROOT/_release/deploy/crm-list.sh" /usr/local/bin/crm-list
install -m 755 "$ROOT/_release/deploy/backup.sh" /usr/local/bin/crm-backup
if ! cmp -s "$ROOT/_release/deploy/crm@.service" /etc/systemd/system/crm@.service; then
  install -m 644 "$ROOT/_release/deploy/crm@.service" /etc/systemd/system/crm@.service && systemctl daemon-reload
fi
if [ "$WHICH" = all ]; then
  NAMES=$(for d in "$ROOT"/*/; do n=$(basename "$d"); [[ "$n" != _* && -f "$d/.env" ]] && echo "$n"; done)
else
  NAMES="$WHICH"
fi
for n in $NAMES; do
  [ -f "$ROOT/$n/.env" ] || { echo "CRM $n не найдена: add-crm $n <домен>"; exit 1; }
  echo "== Обновление $n"
  # Резервная копия базы перед обновлением
  mkdir -p "/var/backups/crm/$n"
  sqlite3 "$ROOT/$n/data/crm.sqlite" ".backup '/var/backups/crm/$n/before-update-$(date +%F-%H%M).sqlite'" 2>/dev/null || true
  rsync -a --delete --exclude '/.env' --exclude '/data' --exclude '/node_modules' "$ROOT/_release/" "$ROOT/$n/"
  chown -R crm:crm "$ROOT/$n"
  (cd "$ROOT/$n" && sudo -u crm -H env npm_config_cache=/var/cache/crm-npm npm ci --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
  systemctl restart "crm@$n"
  PORT=$(grep -E '^PORT=' "$ROOT/$n/.env" | cut -d= -f2 | tr -dc 0-9)
  ok=0; for i in $(seq 1 20); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && { ok=1; break; }; sleep 1; done
  [ "$ok" = 1 ] && echo "$n: работает" || { echo "$n: не отвечает — journalctl -u crm@$n -n 50"; exit 1; }
done
EOF
