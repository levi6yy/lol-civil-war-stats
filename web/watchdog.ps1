# 看门狗：每 2 分钟检查「本机服务 + Tailscale 服务 + Funnel + 公网可达性」，异常自动拉起
# 由计划任务 CivilWarStats-Watchdog 调用
$ErrorActionPreference = 'Continue'

$ts        = 'C:\Program Files\Tailscale\tailscale.exe'
$publicUrl = 'https://civilwar.tail75ab77.ts.net'
$dir       = 'C:\ProgramData\civilwar'
$wlog      = Join-Path $dir 'watchdog.log'

New-Item -ItemType Directory -Force $dir | Out-Null

function W($m) {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Add-Content -Path $wlog -Encoding utf8
}
if ((Test-Path $wlog) -and ((Get-Item $wlog).Length -gt 200KB)) {
  (Get-Content $wlog -Tail 500) | Set-Content $wlog -Encoding utf8
}

# 1. 本机 8080
$localOk = $false
try {
  $localOk = (Invoke-WebRequest 'http://127.0.0.1:8080/api/health' -UseBasicParsing -TimeoutSec 6).StatusCode -eq 200
} catch { $localOk = $false }
if (-not $localOk) {
  W '本机 8080 无响应，重启 CivilWarStats-Server'
  Start-ScheduledTask -TaskName 'CivilWarStats-Server'
  Start-Sleep -Seconds 6
}

# 2. Tailscale 服务
$svc = Get-Service Tailscale -ErrorAction SilentlyContinue
if (-not $svc -or $svc.Status -ne 'Running') {
  W 'Tailscale 服务未运行，尝试启动'
  try { Start-Service Tailscale } catch { W "启动 Tailscale 失败：$($_.Exception.Message)" }
  Start-Sleep -Seconds 5
}

# 2.5 服务在跑但后台可能是 Stopped（WantRunning=false），这时隧道是断的，需要 tailscale up
$tsJson = ''
try { $tsJson = (& $ts status --json 2>&1 | Out-String) } catch {}
if ($tsJson -match '"BackendState"\s*:\s*"Stopped"') {
  W 'Tailscale 后台处于 Stopped，执行 tailscale up --hostname civilwar'
  try { & $ts up --hostname civilwar 2>&1 | Out-Null } catch { W "tailscale up 失败：$($_.Exception.Message)" }
  Start-Sleep -Seconds 6
}

# 3. Funnel 映射是否还在
$funnelOk = $false
try {
  $st = (& $ts funnel status 2>&1 | Out-String)
  if ($st -match 'Funnel on' -and $st -match 'civilwar\.tail75ab77\.ts\.net') { $funnelOk = $true }
} catch {}

if (-not $funnelOk) {
  W 'Funnel 未生效，重新执行 tailscale funnel --bg 8080'
  try {
    $r = (& $ts funnel --bg 8080 2>&1 | Out-String)
    W ('funnel: ' + ($r -replace '\s+', ' ').Trim())
  } catch { W "执行 funnel 失败：$($_.Exception.Message)" }
  Start-Sleep -Seconds 5
}

# 4. 公网可达性（失败等 15 秒复测一次）
$pubOk = $false
for ($i = 1; $i -le 2; $i++) {
  try {
    $pubOk = (Invoke-WebRequest "$publicUrl/api/health" -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200
    if ($pubOk) { break }
  } catch { $pubOk = $false }
  if ($i -lt 2) { Start-Sleep -Seconds 15 }
}

if (-not $pubOk) {
  W "公网 $publicUrl 不可达，重启 Tailscale 服务并重新开启 Funnel"
  try {
    Restart-Service Tailscale -Force
    Start-Sleep -Seconds 10
    & $ts up --hostname civilwar 2>&1 | Out-Null
    Start-Sleep -Seconds 3
    & $ts funnel --bg 8080 2>&1 | Out-Null
  } catch { W "重启 Tailscale 失败：$($_.Exception.Message)" }
}
