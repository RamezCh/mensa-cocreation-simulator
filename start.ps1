param([switch]$Rebuild, [switch]$Fresh, [int]$Port = 8000)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Get-FilesHash([string[]]$Paths) {
    $parts = foreach ($p in $Paths) { (Get-FileHash -Algorithm SHA1 -LiteralPath $p).Hash }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($parts -join "`n"))
    $sha = [System.Security.Cryptography.SHA1]::Create()
    ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace("-", "")
}

function Read-Stamp([string]$Path) {
    if (Test-Path $Path) { (Get-Content -Raw $Path).Trim() } else { "" }
}

$py = "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
    python -m venv backend\.venv
}
$reqHash = Get-FilesHash @("backend\requirements.txt")
if ((Read-Stamp "backend\.venv\.req-hash") -ne $reqHash) {
    Write-Host "Installing Python packages..." -ForegroundColor Cyan
    & $py -m pip install -q --upgrade pip
    & $py -m pip install -q -r backend\requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
    Set-Content -NoNewline "backend\.venv\.req-hash" $reqHash
}

$srcFiles = @("frontend\index.html", "frontend\package.json", "frontend\package-lock.json", "frontend\tsconfig.json", "frontend\vite.config.ts") +
    @(Get-ChildItem -Recurse -File frontend\src | Sort-Object FullName | ForEach-Object { $_.FullName })
$srcHash = Get-FilesHash $srcFiles
if ($Rebuild -or -not (Test-Path "frontend\dist\index.html") -or (Read-Stamp "frontend\dist\.src-hash") -ne $srcHash) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw "Node.js / npm not found. Install Node.js 18+ from https://nodejs.org and re-run."
    }
    Write-Host "Frontend code changed since the last build: building..." -ForegroundColor Cyan
    Push-Location frontend
    npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm install failed" }
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "frontend build failed" }
    Pop-Location
    Set-Content -NoNewline "frontend\dist\.src-hash" $srcHash
}

if ($Fresh -and (Test-Path "backend\storage")) {
    $bk = "backend\storage-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss")
    Move-Item "backend\storage" $bk
    Write-Host "Moved your saved layouts, personas and runs to $bk; starting with the shipped samples." -ForegroundColor Yellow
} elseif (Test-Path "backend\storage") {
    $ovr = @()
    if (Test-Path "backend\storage\personas.json") { $ovr += "personas" }
    foreach ($f in @("baseline_grid", "zoned_hub", "bht_mensa", "tu_mensa")) {
        if (Test-Path "backend\storage\layouts\$f.json") { $ovr += $f }
    }
    if (Test-Path "backend\storage\staff.json") { $ovr += "cashier-staff" }
    if ($ovr.Count -gt 0) {
        Write-Host ("Note: your own saved copies are used instead of the shipped versions for: " + ($ovr -join ", ")) -ForegroundColor Yellow
        Write-Host "      Run with -Fresh to start from the shipped samples (your files are kept in a backup folder)." -ForegroundColor Yellow
    }
}

Write-Host "Open http://127.0.0.1:$Port  (Ctrl+C to stop)" -ForegroundColor Green
Push-Location backend
& "..\$py" -m uvicorn app.main:app --host 127.0.0.1 --port $Port
Pop-Location
