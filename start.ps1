# One-command setup + run for Windows PowerShell.
#   powershell -ExecutionPolicy Bypass -File .\start.ps1 [-Rebuild] [-Port 8000]
param([switch]$Rebuild, [int]$Port = 8000)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$py = "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
    python -m venv backend\.venv
}
Write-Host "Installing Python packages..." -ForegroundColor Cyan
& $py -m pip install -q --upgrade pip
& $py -m pip install -q -r backend\requirements.txt

if ($Rebuild -or -not (Test-Path "frontend\dist\index.html")) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw "Node.js / npm not found. Install Node.js 18+ from https://nodejs.org and re-run."
    }
    Write-Host "Building frontend..." -ForegroundColor Cyan
    Push-Location frontend
    npm install --no-audit --no-fund
    npm run build
    Pop-Location
}

Write-Host "Open http://127.0.0.1:$Port  (Ctrl+C to stop)" -ForegroundColor Green
Push-Location backend
& "..\$py" -m uvicorn app.main:app --host 127.0.0.1 --port $Port
Pop-Location
