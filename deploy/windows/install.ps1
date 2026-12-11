#Requires -RunAsAdministrator
# Установка CRM FIRDAWS GROUP на компьютер компании (Windows 10/11), который будет сервером.
# Запуск — PowerShell ОТ ИМЕНИ АДМИНИСТРАТОРА, из папки CRM:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
# Повторный запуск безопасен: .env и база не перезаписываются.
#
# Что делает:
#   1. Ставит Node.js LTS (через winget), если его нет
#   2. Устанавливает зависимости и создаёт .env (спросит пароль администратора)
#   3. Готовит базу данных
#   4. Регистрирует автозапуск CRM вместе с Windows (задача планировщика, перезапуск при сбое)
#   5. Ставит резервную копию базы каждую ночь в 03:30
#   6. Открывает порт в брандмауэре для компьютеров офиса и отключает спящий режим
$ErrorActionPreference = 'Stop'
$App = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $App
$TaskName = 'FIRDAWS CRM'
$BackupTask = 'FIRDAWS CRM backup'
$Port = 3000

function Step($text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Done($text) { Write-Host "    $text" -ForegroundColor Green }

# ---------- 1. Node.js ----------
Step 'Проверяю Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host '    Node.js не найден, устанавливаю через winget...'
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $node = Get-Command node -ErrorAction SilentlyContinue
  }
  if (-not $node) { throw 'Установите Node.js LTS с https://nodejs.org (кнопка LTS), затем запустите этот скрипт снова.' }
}
$major = [int]((& node -v).TrimStart('v').Split('.')[0])
if ($major -lt 20) { throw "Нужен Node.js 20 или новее, сейчас $(& node -v). Обновите его с https://nodejs.org" }
$NodeExe = $node.Source
Done "Node.js $(& node -v): $NodeExe"

# ---------- 2. Зависимости и .env ----------
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing -and $existing.State -eq 'Running') {
  Step 'Останавливаю запущенную CRM'
  Stop-ScheduledTask -TaskName $TaskName
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*server\index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
}

Step 'Устанавливаю зависимости (нужен интернет, 1–3 минуты)'
& npm ci --omit=dev --no-audit --no-fund --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'npm ci не удался — проверьте интернет и запустите скрипт снова.' }
Done 'Готово'

New-Item -ItemType Directory -Force -Path (Join-Path $App 'data') | Out-Null

# Адрес компьютера в сети офиса
$ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
  Sort-Object InterfaceMetric | Select-Object -First 1 -ExpandProperty IPAddress
if (-not $ip) { $ip = 'localhost' }

$envFile = Join-Path $App '.env'
if (-not (Test-Path $envFile)) {
  Step 'Создаю файл настроек .env'
  do {
    $pw = Read-Host '    Придумайте пароль администратора (не короче 8 символов)'
  } while ($pw.Length -lt 8)
  $text = [IO.File]::ReadAllText((Join-Path $App '.env.example'), [Text.Encoding]::UTF8)
  $text = $text -replace '(?m)^NODE_ENV=.*$', 'NODE_ENV=production'
  $text = $text -replace '(?m)^PUBLIC_URL=.*$', "PUBLIC_URL=http://${ip}:$Port"
  $text = $text -replace '(?m)^COOKIE_SECURE=.*$', 'COOKIE_SECURE=false'
  $text = $text -replace '(?m)^ADMIN_PASSWORD=.*$', "ADMIN_PASSWORD=$pw"
  $text = $text -replace '(?m)^TELEPHONY_PROVIDER=.*$', 'TELEPHONY_PROVIDER=manual'
  [IO.File]::WriteAllText($envFile, $text, (New-Object Text.UTF8Encoding($false)))
  Done ".env создан. Логин администратора: admin"
} else {
  Done '.env уже есть — оставляю как есть'
}

# ---------- 3. База ----------
Step 'Готовлю базу данных'
& $NodeExe server\db\migrate.js
if ($LASTEXITCODE -ne 0) { throw 'Не удалось подготовить базу.' }

# ---------- 4. Автозапуск ----------
Step "Регистрирую автозапуск: задача «$TaskName»"
$log = Join-Path $App 'data\crm.log'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$NodeExe`" server\index.js >> `"$log`" 2>&1`"" -WorkingDirectory $App
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Done 'CRM будет запускаться вместе с Windows, даже если никто не вошёл в систему'

# ---------- 5. Резервные копии ----------
Step "Резервная копия каждую ночь: задача «$BackupTask»"
$bAction = New-ScheduledTaskAction -Execute $NodeExe -Argument 'deploy\windows\backup.js' -WorkingDirectory $App
$bTrigger = New-ScheduledTaskTrigger -Daily -At '03:30'
$bSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $BackupTask -Action $bAction -Trigger $bTrigger -Settings $bSettings -Principal $principal -Force | Out-Null
Done 'Копии: data\backups (хранятся 30 дней). Другую папку задайте в .env: BACKUP_DIR=D:\CRM-backup'

# ---------- 6. Сеть и питание ----------
Step 'Открываю порт для компьютеров офиса и отключаю сон'
if (-not (Get-NetFirewallRule -DisplayName $TaskName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $TaskName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private, Domain | Out-Null
}
& powercfg /change standby-timeout-ac 0
& powercfg /change hibernate-timeout-ac 0
$public = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }
if ($public) {
  Write-Host '    ВНИМАНИЕ: сеть помечена как «Общедоступная» — другие компьютеры офиса не откроют CRM.' -ForegroundColor Yellow
  Write-Host '    Параметры Windows → Сеть и Интернет → свойства сети → «Частная сеть».' -ForegroundColor Yellow
}
Done 'Готово'

# ---------- Запуск ----------
Step 'Запускаю CRM'
Start-ScheduledTask -TaskName $TaskName
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://localhost:$Port/api/health"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch { }
}
if (-not $ok) { throw "CRM не ответила за 30 секунд. Посмотрите журнал: $log" }

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host ' CRM FIRDAWS GROUP установлена и запущена' -ForegroundColor Green
Write-Host "   На этом компьютере:        http://localhost:$Port"
Write-Host "   С других компьютеров офиса: http://${ip}:$Port"
Write-Host '   Логин: admin, пароль — тот, что вы ввели (он же в .env)'
Write-Host "   Журнал: $log"
Write-Host '============================================================' -ForegroundColor Green
Write-Host 'Совет: закрепите за этим компьютером постоянный IP в настройках роутера, чтобы адрес не менялся.'
