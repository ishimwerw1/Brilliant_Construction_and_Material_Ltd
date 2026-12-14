param(
    [string]$EnvPath = (Join-Path $PSScriptRoot 'backend\.env')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $EnvPath)) {
    throw "Environment file not found: $EnvPath"
}

$placeholder = 'REPLACE_WITH_YOUR_ATLAS_DATABASE_PASSWORD'
$lines = @(Get-Content -Path $EnvPath)
$uriIndex = -1

for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -like 'MONGODB_URI=*') {
        $uriIndex = $i
        break
    }
}

if ($uriIndex -lt 0) {
    throw 'MONGODB_URI was not found in the environment file.'
}

if (-not $lines[$uriIndex].Contains($placeholder)) {
    Write-Host 'No Atlas password placeholder found. backend/.env already has a configured password.'
    exit 0
}

$securePassword = Read-Host 'Enter the Atlas database password for ishimwerda_db_user (input is hidden)' -AsSecureString
if ($null -eq $securePassword -or $securePassword.Length -eq 0) {
    throw 'No password was entered. backend/.env was not changed.'
}

$plainPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password
if ([string]::IsNullOrWhiteSpace($plainPassword)) {
    throw 'No password was entered. backend/.env was not changed.'
}

# Encode special characters so the URI remains valid. Enter the raw password here.
$encodedPassword = [System.Uri]::EscapeDataString($plainPassword)
$lines[$uriIndex] = $lines[$uriIndex].Replace($placeholder, $encodedPassword)

[System.IO.File]::WriteAllLines($EnvPath, $lines)

$plainPassword = $null
$securePassword = $null
[GC]::Collect()

Write-Host 'Atlas password saved to backend/.env. The password was not displayed.'
