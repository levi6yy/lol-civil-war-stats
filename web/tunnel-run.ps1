# 启动 Cloudflare 快速隧道，把本机 8080 暴露到公网，并记录当前公网地址
# 由计划任务 CivilWarStats-Tunnel 在开机时调用；手动双击也可运行
$ErrorActionPreference = 'Continue'

$root = Split-Path -Parent $PSScriptRoot          # 项目根目录
$cf   = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
$dir  = 'C:\ProgramData\civilwar'
$log  = Join-Path $dir 'tunnel.log'
$urlFile = Join-Path $root '公网地址.txt'

if (-not (Test-Path $cf)) { Write-Error "找不到 cloudflared：$cf"; exit 1 }
New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path $log) { Remove-Item $log -Force -ErrorAction SilentlyContinue }

$p = Start-Process -FilePath $cf `
  -ArgumentList @('tunnel','--url','http://127.0.0.1:8080','--no-autoupdate','--protocol','http2','--logfile',$log,'--loglevel','info') `
  -WindowStyle Hidden -PassThru

# 等 URL 出现（最多 90 秒），写进 公网地址.txt 方便随时查
$url = $null
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $log) {
    $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches |
         ForEach-Object { $_.Matches.Value } | Select-Object -Unique -First 1
    if ($m) { $url = $m; break }
  }
  if ($p.HasExited) { break }
}

if ($url) {
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  @(
    "内战助手 · 公网地址",
    "",
    "地址：$url",
    "生成时间：$stamp",
    "",
    "说明：这是 Cloudflare 免费快速隧道，每次重启本机（或隧道进程）地址都会变；",
    "最新地址以本文件为准，原始日志在 C:\ProgramData\civilwar\tunnel.log。",
    "要固定域名，需要 Cloudflare 账号 + 自有域名，改成命名隧道（named tunnel）。"
  ) | Set-Content -Path $urlFile -Encoding utf8
} else {
  "启动失败，未拿到地址，详见 $log" | Set-Content -Path $urlFile -Encoding utf8
}

# 常驻：进程退出就结束（计划任务会按重启策略再拉起）
$p.WaitForExit()
