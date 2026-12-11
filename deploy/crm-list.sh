#!/usr/bin/env bash
# Список CRM на сервере: имя, домен, порт, состояние, размер данных
ROOT=/srv/crm
printf '%-16s %-34s %-6s %-9s %s\n' ИМЯ ДОМЕН ПОРТ СТАТУС ДАННЫЕ
for d in "$ROOT"/*/; do
  n="$(basename "$d")"
  [[ "$n" == _* || ! -f "$d/.env" ]] && continue
  dom="$(grep -E '^PUBLIC_URL=' "$d/.env" | cut -d= -f2 | sed 's#https\?://##')"
  port="$(grep -E '^PORT=' "$d/.env" | cut -d= -f2)"
  st="$(systemctl is-active "crm@$n" 2>/dev/null)"
  size="$(du -sh "$d/data" 2>/dev/null | cut -f1)"
  printf '%-16s %-34s %-6s %-9s %s\n' "$n" "$dom" "$port" "$st" "$size"
done
df -h / | awk 'NR==2 {print "\nДиск: занято " $3 " из " $2 " (" $5 ")"}'
