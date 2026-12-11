#!/usr/bin/env bash
# Новая CRM на сервере (отдельные код, база, записи, .env, порт, служба и домен). От root:
#   add-crm <имя> <домен> [файл с настройками]
#   add-crm firdaws crm.firdawsgroup.com
#   add-crm firdaws crm.firdawsgroup.com /root/firdaws.env   — строки KEY=VALUE для .env (АТС, Meta и т.п.)
# Домен заранее направьте A-записью на IP сервера: Caddy сам получит HTTPS-сертификат.
# Повторный запуск для существующей CRM безопасен: .env и база не трогаются, обновляются домен и служба.
set -euo pipefail
ROOT=/srv/crm
REL="$ROOT/_release"
NAME="${1:?Укажите имя CRM латиницей, например firdaws}"
DOMAIN="${2:?Укажите домен, например crm.firdawsgroup.com}"
EXTRA="${3:-}"
[[ "$NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || { echo "Имя: латиница в нижнем регистре, цифры и дефис (2–31 символ)"; exit 1; }
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Домен указан неверно: $DOMAIN"; exit 1; }
[ -f "$REL/package.json" ] || { echo "Нет кода в $REL: выложите его (deploy/update.sh)"; exit 1; }
[ -z "$EXTRA" ] || [ -f "$EXTRA" ] || { echo "Нет файла $EXTRA"; exit 1; }
DIR="$ROOT/$NAME"

# Домен не должен быть занят другой CRM
if grep -lqs "^$DOMAIN " /etc/caddy/sites/*.caddy && ! grep -qs "^$DOMAIN " "/etc/caddy/sites/$NAME.caddy"; then
  echo "Домен $DOMAIN уже используется другой CRM"; exit 1
fi

echo "== Код"
mkdir -p "$DIR/data"
rsync -a --delete --exclude '/.env' --exclude '/data' --exclude '/node_modules' "$REL/" "$DIR/"
chown -R crm:crm "$DIR"
cd "$DIR"
sudo -u crm -H env npm_config_cache=/var/cache/crm-npm npm ci --omit=dev --no-audit --no-fund --ignore-scripts

NEW=0
if [ ! -f "$DIR/.env" ]; then
  NEW=1
  echo "== .env"
  # Свободный порт: следующий после самого большого из уже занятых CRM (начиная с 3001)
  PORT=3000
  for f in "$ROOT"/*/.env; do
    [ -f "$f" ] || continue
    p="$(grep -E '^PORT=' "$f" | cut -d= -f2 | tr -dc 0-9)"
    [ -n "$p" ] && [ "$p" -gt "$PORT" ] && PORT="$p"
  done
  PORT=$((PORT + 1))
  ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
  cp .env.example .env
  setenv() {
    # Экранируем \, & и # — они особые в замене sed
    local v; v="$(printf '%s' "$2" | sed -e 's/[\\&#]/\\&/g')"
    if grep -q "^$1=" .env; then sed -i "s#^$1=.*#$1=$v#" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi
  }
  setenv NODE_ENV production
  setenv PORT "$PORT"
  setenv PUBLIC_URL "https://$DOMAIN"
  setenv COOKIE_SECURE true
  setenv ADMIN_PASSWORD "$ADMIN_PASSWORD"
  if [ -n "$EXTRA" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      line="${line%$'\r'}"
      [[ -z "$line" || "$line" =~ ^# || "$line" != *=* ]] && continue
      setenv "${line%%=*}" "${line#*=}"
    done < "$EXTRA"
  fi
  chown crm:crm .env; chmod 600 .env
  echo "$ADMIN_PASSWORD" > "/root/crm-$NAME-admin.txt"; chmod 600 "/root/crm-$NAME-admin.txt"
fi
PORT="$(grep -E '^PORT=' "$DIR/.env" | cut -d= -f2 | tr -dc 0-9)"
# Домен мог смениться — держим PUBLIC_URL в соответствии
sed -i "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$DOMAIN#" "$DIR/.env"

echo "== Служба crm@$NAME (порт $PORT)"
sudo -u crm -H node server/db/migrate.js >/dev/null
systemctl enable "crm@$NAME" >/dev/null 2>&1
systemctl restart "crm@$NAME"

echo "== Домен $DOMAIN"
cat > "/etc/caddy/sites/$NAME.caddy" <<EOF
$DOMAIN {
	encode gzip
	request_body {
		max_size 250MB
	}
	reverse_proxy 127.0.0.1:$PORT
}
EOF
caddy validate --config /etc/caddy/Caddyfile >/dev/null
systemctl reload caddy

for i in $(seq 1 20); do
  curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break
  sleep 1
done
if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo "CRM запущена"; else echo "CRM не ответила: journalctl -u crm@$NAME -n 50"; exit 1; fi

echo
echo "Готово: https://$DOMAIN"
if [ "$NEW" = 1 ]; then
  echo "Логин: admin   Пароль: $ADMIN_PASSWORD   (сохранён в /root/crm-$NAME-admin.txt — смените после входа)"
fi
echo "Webhook для АТС: https://$DOMAIN/api/webhooks/telephony"
