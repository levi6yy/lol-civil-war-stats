$ErrorActionPreference = 'Continue'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = 'C:\Program Files\nodejs\node.exe'
$python = 'C:\Program Files\lol-civil-war-stats\resources\python\python.exe'
$logs = Join-Path $root 'logs'

New-Item -ItemType Directory -Path $logs -Force | Out-Null
Set-Location -LiteralPath $root
$env:PORT = '8080'
$env:OCR_PYTHON = $python

while ($true) {
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  "[$stamp] starting web/server.js" | Add-Content -LiteralPath (Join-Path $logs 'service.log') -Encoding utf8
  & $node 'web/server.js' 1>> (Join-Path $logs 'server.log') 2>> (Join-Path $logs 'server.err.log')
  $code = $LASTEXITCODE
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  "[$stamp] exited code=$code, restart in 5s" | Add-Content -LiteralPath (Join-Path $logs 'service.log') -Encoding utf8
  Start-Sleep -Seconds 5
}
