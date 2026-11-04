#!/usr/bin/env bash
# Выкладка новой версии с этого компьютера на сервер (код из git, без .env, базы и node_modules):
#   deploy/update.sh root@<IP сервера> [ключ ssh]
# Первый раз после выкладки на сервере запускается setup.sh, дальше — только этот скрипт.
set -euo pipefail
TARGET="${1:?Укажите сервер: root@1.2.3.4}"
KEY="${2:-$HOME/.ssh/dastan-crm}"
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new"
cd "$(dirname "$0")/.."
git archive --format=tar HEAD | $SSH "$TARGET" 'mkdir -p /opt/crm && tar -x -C /opt/crm'
$SSH "$TARGET" 'set -e; cd /opt/crm; if id crm >/dev/null 2>&1; then chown -R crm:crm /opt/crm && sudo -u crm -H npm ci --omit=dev --no-audit --no-fund && systemctl restart crm && systemctl is-active crm; else echo "Сервер ещё не настроен: запустите deploy/setup.sh"; fi'
