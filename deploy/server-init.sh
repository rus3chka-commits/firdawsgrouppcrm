#!/usr/bin/env bash
# Подготовка чистого сервера Ubuntu 22.04/24.04 под несколько CRM. Один раз, от root:
#   bash /srv/crm/_release/deploy/server-init.sh
# Ставит Node.js 22, Caddy (HTTPS), службу-шаблон crm@<имя>, ночные копии, firewall, swap.
# Повторный запуск безопасен. Сами CRM добавляются потом: deploy/add-crm.sh <имя> <домен>
set -euo pipefail
ROOT=/srv/crm
REL="$ROOT/_release"
[ -f "$REL/package.json" ] || { echo "Нет кода в $REL: сначала выложите его (deploy/update.sh root@IP)"; exit 1; }

echo "== Пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q curl ca-certificates gnupg sqlite3 rsync ufw unattended-upgrades \
  debian-keyring debian-archive-keyring apt-transport-https

echo "== Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi

echo "== Caddy (HTTPS для каждого домена автоматически)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi
mkdir -p /etc/caddy/sites
cat > /etc/caddy/Caddyfile <<'EOF'
# Каждая CRM — отдельный файл в /etc/caddy/sites (создаёт add-crm.sh)
import /etc/caddy/sites/*.caddy
EOF
systemctl enable caddy >/dev/null
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "== Пользователь crm и папки"
id crm >/dev/null 2>&1 || useradd --system --home "$ROOT" --shell /usr/sbin/nologin crm
mkdir -p "$ROOT" /var/backups/crm /var/cache/crm-npm
chown crm:crm /var/cache/crm-npm
chmod 750 /var/backups/crm

echo "== Служба-шаблон crm@<имя>"
install -m 644 "$REL/deploy/crm@.service" /etc/systemd/system/crm@.service
systemctl daemon-reload

echo "== Ночные копии всех CRM (03:30, база хранится 30 дней)"
install -m 755 "$REL/deploy/backup.sh" /usr/local/bin/crm-backup
echo "30 3 * * * root /usr/local/bin/crm-backup" > /etc/cron.d/crm-backup

echo "== Скрипты управления"
install -m 755 "$REL/deploy/add-crm.sh" /usr/local/bin/add-crm
install -m 755 "$REL/deploy/crm-list.sh" /usr/local/bin/crm-list

echo "== Swap 2 ГБ (запас памяти)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== Автоматические обновления безопасности Ubuntu"
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

echo "== Firewall: только SSH и веб"
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo
echo "Сервер готов. Добавить CRM:  add-crm <имя> <домен>   например: add-crm firdaws crm.firdawsgroup.com"
