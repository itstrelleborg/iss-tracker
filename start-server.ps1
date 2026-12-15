# Startet den lokalen Webserver für die ISS Realtime-GIS Web-App
$port = 8080
Set-Location $PSScriptRoot

$arcgisPython = "C:\Program Files\ArcGIS\Pro\bin\Python\envs\arcgispro-py3\python.exe"
$pythonExe = $null

if (Get-Command python -ErrorAction SilentlyContinue) {
  try {
    & python --version *> $null
    if ($LASTEXITCODE -eq 0) { $pythonExe = "python" }
  } catch {}
}

if (-not $pythonExe -and (Test-Path $arcgisPython)) {
  $pythonExe = $arcgisPython
}

if (-not $pythonExe) {
  Write-Error "Kein Python gefunden. Bitte Python oder ArcGIS Pro Python verwenden."
  exit 1
}

Write-Host "Starte lokalen Server fuer ISS Realtime-GIS unter http://127.0.0.1:$port ..." -ForegroundColor Cyan
Write-Host "Python: $pythonExe" -ForegroundColor DarkGray
Write-Host "Beenden mit Strg+C" -ForegroundColor DarkGray
& $pythonExe -m http.server $port --bind 127.0.0.1
