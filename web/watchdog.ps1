# 看门狗：每 2 分钟检查一次「本机服务 + 隧道进程 + 公网可达性」，出问题自动拉起
# 由计划任务 CivilWarStats-Watchdog 调用
$ErrorActionPreference = 'Continue'

$root    = 'C:\Users\刘洋\Desktop\内战助手'
$dir     = 'C:\ProgramData\civilwar'
$wlog    = Join-Path $dir 'watchdog.log'
$tlog    = Join-Path $dir 'tunnel.log'
$urlFile = Join-Path $root '公网地址.txt'

New-Item -ItemType Directory -Force $dir | Out-Null

function W($m) {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Add-Content -Path $wlog -Encoding utf8
}
if ((Test-Path $wlog) -and ((Get-Item $wlog).Length -gt 200KB)) {
  (Get-Content $wlog -Tail 500) | Set-Content $wlog -Encoding utf8
}

function Restart-Tunnel($why) {
  W "重启隧道：$why"
  Stop-ScheduledTask -TaskName 'CivilWarStats-Tunnel' -ErrorAction SilentlyContinue
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  Start-ScheduledTask -TaskName 'CivilWarStats-Tunnel'
}

# 1. 本机服务
$localOk = $false
try {
  $localOk = (Invoke-WebRequest 'http://127.0.0.1:8080/api/health' -UseBasicParsing -TimeoutSec 6).StatusCode -eq 200
} catch { $localOk = $false }
if (-not $localOk) {
  W '本机 8080 无响应，重启 CivilWarStats-Server'
  Start-ScheduledTask -TaskName 'CivilWarStats-Server'
  Start-Sleep -Seconds 6
}

# 2. 隧道进程是否还在
if (-not (Get-Process cloudflared -ErrorAction SilentlyContinue)) {
  Restart-Tunnel 'cloudflared 进程不存在'
  exit
}

# 3. 公网是否可达（失败等 15 秒再试一次，仍失败才重启，避免偶发抖动就换地址）
$url = $null
if (Test-Path $urlFile) {
  $hit = Select-String -Path $urlFile -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches |
         ForEach-Object { $_.Matches.Value } | Select-Object -First 1
  if ($hit) { $url = $hit }
}
if (-not $url) {
  Restart-Tunnel '公网地址文件里没有 URL'
  exit
}

$pubOk = $false
for ($i = 1; $i -le 2; $i++) {
  try {
    $pubOk = (Invoke-WebRequest "$url/api/health" -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200
    if ($pubOk) { break }
  } catch { $pubOk = $false }
  if ($i -lt 2) { Start-Sleep -Seconds 15 }
}

if (-not $pubOk) {
  # 最近 60 秒内刚成功注册过连接，说明只是抖动，cloudflared 会自己重连，不必换地址
  $recent = $false
  if (Test-Path $tlog) {
    foreach ($line in (Get-Content $tlog -Tail 40 -ErrorAction SilentlyContinue)) {
      if ($line -notmatch 'Registered tunnel connection') { continue }
      $tm = [regex]::Match($line, '"time":"([^"]+)"').Groups[1].Value
      if (-not $tm) { continue }
      try {
        $t = [datetime]::Parse($tm, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AdjustToUniversal)
        if (((Get-Date).ToUniversalTime() - $t).TotalSeconds -lt 60) { $recent = $true; break }
      } catch {}
    }
  }
  if ($recent) { W "公网不可达但隧道刚重连过，暂不重启（$url）" }
  else { Restart-Tunnel "公网 $url 连续不可达" }
}
