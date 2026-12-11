#Requires -RunAsAdministrator
# Обновление CRM на компьютере-сервере. Если папка CRM — клон Git, скрипт сам заберёт новую версию (git pull).
# Иначе сначала скопируйте новые файлы поверх старых (кроме папки data и файла .env — их не трогайте).
# Запуск от имени администратора:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1
$ErrorActionPreference = 'Stop'
$App = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $App
$TaskName = 'FIRDAWS CRM'

Write-Host '==> Резервная копия перед обновлением' -ForegroundColor Cyan
& node deploy\windows\backup.js
if ($LASTEXITCODE -ne 0) { throw 'Копия не сделана — обновление остановлено.' }

if (Test-Path (Join-Path $App '.git')) {
  Write-Host '==> Забираю новую версию из Git' -ForegroundColor Cyan
  & git pull --ff-only
  if ($LASTEXITCODE -ne 0) { throw 'git pull не удался: на этом компьютере есть свои изменения в коде или нет доступа к репозиторию.' }
}

Write-Host '==> Останавливаю CRM' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*server\index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Write-Host '==> Устанавливаю зависимости' -ForegroundColor Cyan
& npm ci --omit=dev --no-audit --no-fund --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'npm ci не удался.' }

Write-Host '==> Запускаю CRM' -ForegroundColor Cyan
Start-ScheduledTask -TaskName $TaskName
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://localhost:3000/api/health').StatusCode -eq 200) { Write-Host 'CRM обновлена и работает.' -ForegroundColor Green; exit 0 } } catch { }
}
throw 'CRM не ответила за 30 секунд. Журнал: data\crm.log'
