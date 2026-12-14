$ErrorActionPreference = 'SilentlyContinue'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
try { $host.UI.RawUI.WindowTitle = 'Stop Inventory Management System' } catch { }

$dataDir = if ($env:IMS_DATA_DIR -and $env:IMS_DATA_DIR.Trim()) {
    [System.IO.Path]::GetFullPath($env:IMS_DATA_DIR.Trim())
} else {
    Join-Path $env:APPDATA 'Inventory Management System'
}

$port = if ($env:PORT) { $env:PORT } else { '5000' }
$hostAddress = if ($env:HOST) { $env:HOST } else { '127.0.0.1' }
$baseUrl = "http://${hostAddress}:${port}"
$tokenFile = Join-Path $dataDir 'shutdown-token'
$pidFile = Join-Path $dataDir 'server.pid'

Write-Host ''
Write-Host '  Stopping Inventory Management System...' -ForegroundColor Cyan
Write-Host '----------------------------------------------------------------'

$stopped = $false

if (Test-Path $tokenFile) {
    $token = (Get-Content $tokenFile -Raw).Trim()
    try {
        $response = Invoke-RestMethod -Method Post -Uri "$baseUrl/api/system/shutdown" `
            -Headers @{ 'x-shutdown-token' = $token } -TimeoutSec 10
        if ($response.success) { $stopped = $true }
    } catch {
        # Server may already be stopped.
    }
}

if ($stopped) {
    Write-Host '[stop] Clean shutdown requested. Waiting for the database to close...' -ForegroundColor Cyan
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 2 | Out-Null
        } catch {
            break
        }
    }
    Write-Host '[stop] Application stopped safely.' -ForegroundColor Green
} else {
    Write-Host '[stop] The server did not respond. Trying the recorded process...' -ForegroundColor Yellow
    if (Test-Path $pidFile) {
        $serverPid = (Get-Content $pidFile -Raw).Trim()
        if ($serverPid -match '^\d+$') {
            Stop-Process -Id ([int]$serverPid) -Force -ErrorAction SilentlyContinue
            Write-Host "[stop] Stopped process $serverPid." -ForegroundColor Yellow
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
}

# If the server crashed earlier, clean up any leftover bundled database process
# from the old local/offline mode for THIS data folder. Only processes whose
# command line references this exact data directory are touched; unrelated
# MongoDB instances and all local database files are left alone.
Start-Sleep -Milliseconds 500
$dbDir = Join-Path $dataDir 'db'
Get-CimInstance Win32_Process -Filter "Name = 'mongod.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.CommandLine -and $_.CommandLine.ToLower().Contains($dbDir.ToLower())) {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "[stop] Stopped leftover database process $($_.ProcessId)." -ForegroundColor Yellow
    }
}

Write-Host '[stop] Done. You can close this window.' -ForegroundColor Green
Start-Sleep -Seconds 2
