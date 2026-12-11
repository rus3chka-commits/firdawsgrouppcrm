#!/usr/bin/env bash
# Отправка звонка и его записи из Asterisk / FreePBX / Issabel в CRM FIRDAWS GROUP.
# Положите на сервер АТС в /usr/local/bin/asterisk-crm.sh (chmod +x) и пропишите адрес и ключ ниже.
# Вызывается из диалплана после окончания звонка (см. README, «Подключение АТС → Asterisk»):
#   asterisk-crm.sh <in|out> <номер клиента> <внутренний номер> <длительность разговора, с> <DIALSTATUS> <UNIQUEID> [файл записи]
set -u
CRM_URL="${CRM_URL:-https://crm.example.com}"
CRM_KEY="${CRM_KEY:-ВАШ_PBX_WEBHOOK_SECRET}"

DIRECTION="$1"; PHONE="$2"; EXT="$3"; DURATION="${4:-0}"; STATUS="${5:-}"; CALL_ID="$6"; FILE="${7:-}"

# 1. Итог звонка (повторяем до 3 раз, если CRM недоступна)
for i in 1 2 3; do
  curl -fsS -m 15 -X POST "$CRM_URL/api/webhooks/telephony" \
    -H "X-Api-Key: $CRM_KEY" \
    --data-urlencode "event=end" --data-urlencode "call_id=$CALL_ID" --data-urlencode "direction=$DIRECTION" \
    --data-urlencode "phone=$PHONE" --data-urlencode "extension=$EXT" --data-urlencode "duration=$DURATION" \
    --data-urlencode "status=$STATUS" >/dev/null && break
  sleep 5
done

# 2. Файл записи (MixMonitor дописывает его в момент окончания звонка — ждём немного)
if [ -n "$FILE" ]; then
  sleep 3
  [ -f "$FILE" ] || exit 0
  case "$FILE" in *.mp3) TYPE=audio/mpeg ;; *.ogg) TYPE=audio/ogg ;; *) TYPE=audio/wav ;; esac
  for i in 1 2 3; do
    curl -fsS -m 120 -X POST "$CRM_URL/api/webhooks/telephony/recording?call_id=$CALL_ID&name=$(basename "$FILE")" \
      -H "X-Api-Key: $CRM_KEY" -H "Content-Type: $TYPE" --data-binary "@$FILE" >/dev/null && break
    sleep 10
  done
fi
