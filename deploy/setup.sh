#!/usr/bin/env bash
# Первая установка CRM на чистый сервер Ubuntu 22.04/24.04. Запускать от root:
#   bash /opt/crm/deploy/setup.sh <адрес>
# <адрес> — домен (crm.example.kg) или IP сервера. Для IP адрес будет вида 1-2-3-4.sslip.io,
# чтобы получить бесплатный HTTPS-сертификат без покупки домена.
# Повторный запуск безопасен: .env и база не перезаписываются.
set -euo pipefail

APP=/opt/crm
HOST_ARG="${1:?Укажите домен или IP сервера}"
if [[ "$HOST_ARG" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then HOST="${HOST_ARG//./-}.sslip.io"; else HOST="$HOST_ARG"; fi

echo "== Пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q curl ca-certificates gnupg sqlite3 build-essential python3 ufw debian-keyring debian-archive-keyring apt-transport-https

echo "== Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi

echo "== Caddy (HTTPS и прокси)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi

echo "== Пользователь crm"
id crm >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin crm
mkdir -p "$APP/data" /var/backups/crm
chown -R crm:crm "$APP" /var/backups/crm

echo "== Зависимости"
cd "$APP"
sudo -u crm -H npm ci --omit=dev --no-audit --no-fund

echo "== .env"
if [ ! -f "$APP/.env" ]; then
  ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
  sed -e "s#^NODE_ENV=.*#NODE_ENV=production#" \
      -e "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$HOST#" \
      -e "s#^ADMIN_PASSWORD=.*#ADMIN_PASSWORD=$ADMIN_PASSWORD#" \
      "$APP/.env.example" > "$APP/.env"
  # Номера компании и режим телефонии переносим из присланного .env.server, если он есть
  if [ -f "$APP/.env.server" ]; then
    while IFS='=' read -r k v; do
      [[ -z "$k" || "$k" =~ ^# ]] && continue
      if grep -q "^$k=" "$APP/.env"; then sed -i "s#^$k=.*#$k=$v#" "$APP/.env"; else echo "$k=$v" >> "$APP/.env"; fi
    done < "$APP/.env.server"
    rm -f "$APP/.env.server"
  fi
  chown crm:crm "$APP/.env"; chmod 600 "$APP/.env"
  echo "Пароль администратора (логин admin): $ADMIN_PASSWORD"
  echo "$ADMIN_PASSWORD" > /root/crm-admin-password.txt; chmod 600 /root/crm-admin-password.txt
fi

echo "== Служба systemd"
install -m 644 "$APP/deploy/crm.service" /etc/systemd/system/crm.service
systemctl daemon-reload
systemctl enable --now crm
systemctl restart crm

echo "== Caddy"
sed "s#{HOST}#$HOST#" "$APP/deploy/Caddyfile" > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

echo "== Ежедневная резервная копия (03:30, хранится 30 дней)"
install -m 755 "$APP/deploy/backup.sh" /usr/local/bin/crm-backup
echo "30 3 * * * root /usr/local/bin/crm-backup" > /etc/cron.d/crm-backup

echo "== Firewall: только SSH и веб"
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo
echo "Готово: https://$HOST"
