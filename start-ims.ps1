param(
    [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
try { $host.UI.RawUI.WindowTitle = 'Inventory Management System' } catch { }

function Fail([string]$message) {
    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Red
    Write-Host ' INVENTORY MANAGEMENT SYSTEM COULD NOT START' -ForegroundColor Red
    Write-Host '============================================================' -ForegroundColor Red
    Write-Host $message -ForegroundColor Yellow
    Write-Host ''
    Read-Host 'Press Enter to close this window'
    exit 1
}

Write-Host ''
Write-Host '  Inventory Management System' -ForegroundColor Cyan
Write-Host '  Online, multi-user inventory, sales and stock management (MongoDB Atlas)' -ForegroundColor DarkGray
Write-Host '------------------------------------------------------------'

# 1. Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Fail 'Node.js was not found. Install Node.js 20 or newer from https://nodejs.org and run this launcher again.'
}

# 2. MongoDB Atlas configuration (no local/offline database fallback)
$envFile = Join-Path $root 'backend\.env'
if (-not (Test-Path $envFile)) {
    Fail 'backend/.env is missing. Create it from .env.example and enter the real Atlas database password and JWT secret.'
}
$uriLine = @(Get-Content $envFile | Where-Object { $_ -like 'MONGODB_URI=*' })[0]
if (-not $uriLine -or $uriLine -match 'REPLACE_|<.*>|YOUR_|PLACEHOLDER|EXAMPLE') {
    Fail 'MongoDB Atlas is not configured. Replace the Atlas password placeholder in backend/.env with the real database password.'
}

# 3. Dependencies
if (-not (Test-Path (Join-Path $root 'backend\node_modules'))) {
    Write-Host '[setup] Installing backend dependencies (first run only)...' -ForegroundColor Cyan
    & npm --prefix backend install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Fail 'Backend dependency installation failed. Check your internet connection for the first install.' }
}
if (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) {
    Write-Host '[setup] Installing frontend dependencies (first run only)...' -ForegroundColor Cyan
    & npm --prefix frontend install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Fail 'Frontend dependency installation failed. Check your internet connection for the first install.' }
}

# 4. Production frontend build
$indexHtml = Join-Path $root 'frontend\dist\index.html'
if ($Rebuild -or -not (Test-Path $indexHtml)) {
    Write-Host '[setup] Building the application interface...' -ForegroundColor Cyan
    & npm run build
    if ($LASTEXITCODE -ne 0) { Fail 'The frontend build failed. Review the messages above.' }
}

# 5. Start. The server validates configuration, connects to MongoDB Atlas,
#    waits until the database is ready and refuses to create a second instance.
Write-Host '[start] Starting the application connected to MongoDB Atlas...' -ForegroundColor Cyan
Write-Host ''
$env:OPEN_BROWSER = '1'
& node backend/server.js
$code = $LASTEXITCODE

if ($code -ne 0) {
    Write-Host ''
    Write-Host 'The application stopped with an error.' -ForegroundColor Red
    Write-Host 'Check the logs in:' -ForegroundColor Yellow
    Write-Host ('  ' + (Join-Path $env:APPDATA 'Inventory Management System\logs'))
    Read-Host 'Press Enter to close this window'
}
exit $code
