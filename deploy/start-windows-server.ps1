<#
.SYNOPSIS
  Starts the standalone Locat Server on Windows (outside Tauri desktop) so you
  can host for your phone, tablet, Raspberry Pi, or other PCs.

.EXAMPLE
  # Plex-style Home Wi-Fi mode (auto-discovers on phone/tablet/Pi, zero certs)
  powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode Lan

.EXAMPLE
  # Localhost only (testing / USB adb reverse)
  powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode Local

.EXAMPLE
  # Free valid HTTPS via Tailscale Serve (phone/tablet/remote)
  powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode Tailscale -PublicOrigin https://your-pc.tailnet.ts.net

.EXAMPLE
  # Direct home LAN HTTPS (requires existing cert.pem & key.pem, e.g. from mkcert)
  powershell -ExecutionPolicy Bypass -File deploy\start-windows-server.ps1 -Mode LanTls -CertPath C:\locat\cert.pem -KeyPath C:\locat\key.pem -PublicOrigin https://192.168.1.6:8787
#>
param(
  [ValidateSet("Lan", "Local", "Tailscale", "LanTls")]
  [string]$Mode = "Lan",
  [int]$Port = 8787,
  [string]$PublicOrigin = "",
  [string]$CertPath = "",
  [string]$KeyPath = "",
  [string]$MediaRoots = "",
  [string]$FilesDir = "",
  [string]$DatabaseFile = "",
  [switch]$BuildIfMissing,
  [switch]$CreateAdmin
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$appDir = Split-Path -Parent $scriptDir
Set-Location $appDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 24+ is required. Install it from https://nodejs.org/"
}
$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 24) {
  throw "Node.js 24+ is required (found v$(node -v))."
}

if (-not (Test-Path (Join-Path $appDir "dist\index.html"))) {
  if ($BuildIfMissing) {
    Write-Host "Building Locat web UI (npm run build)..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }
  } else {
    Write-Host "Warning: dist\index.html not found. Run 'npm run build' or pass -BuildIfMissing." -ForegroundColor Yellow
  }
}

# Defaults: Windows user media folders + writable %LOCALAPPDATA%\Locat
if (-not $MediaRoots) {
  $roots = @("Videos", "Music", "Pictures") |
    ForEach-Object { Join-Path $env:USERPROFILE $_ } |
    Where-Object { Test-Path $_ }
  $MediaRoots = $roots -join ";"
}
if (-not $DatabaseFile) {
  $dataDir = Join-Path $env:LOCALAPPDATA "Locat"
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  $DatabaseFile = Join-Path $dataDir "locat.sqlite"
}
if (-not $FilesDir) {
  $FilesDir = Join-Path (Split-Path -Parent $DatabaseFile) "SharedFiles"
}
New-Item -ItemType Directory -Force -Path $FilesDir | Out-Null

$env:LOCAT_PORT = "$Port"
$env:LOCAT_DATABASE_FILE = $DatabaseFile
$env:LOCAT_STATIC_DIR = (Join-Path $appDir "dist")
$env:LOCAT_MEDIA_AUTHORIZED_ROOTS = $MediaRoots
$env:LOCAT_MEDIA_ACCESS_MODE = "authenticated"
$env:LOCAT_FILES_DIR = $FilesDir
$env:LOCAT_LAN_DISCOVERY = "1"

# Clear any conflicting TLS vars from parent shell
Remove-Item Env:LOCAT_TLS_TERMINATION -ErrorAction SilentlyContinue
Remove-Item Env:LOCAT_PROXY_PEERS -ErrorAction SilentlyContinue
Remove-Item Env:LOCAT_TLS_KEY -ErrorAction SilentlyContinue
Remove-Item Env:LOCAT_TLS_CERT -ErrorAction SilentlyContinue
Remove-Item Env:LOCAT_PUBLIC_ORIGIN -ErrorAction SilentlyContinue
Remove-Item Env:LOCAT_LAN_MODE -ErrorAction SilentlyContinue

switch ($Mode) {
  "Lan" {
    $env:LOCAT_HOST = "0.0.0.0"
    $env:LOCAT_LAN_MODE = "1"
    $env:LOCAT_LAN_DISCOVERY = "1"
    $lanIp = (node -e "const os=require('os'); for(const [n,a] of Object.entries(os.networkInterfaces())) for(const i of a||[]) if((i.family==='IPv4'||i.family===4)&&!i.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)&&!/vmware|vbox|wsl|hyper-v/i.test(n)){console.log(i.address);process.exit(0);}").Trim()
    $accessUrl = if ($lanIp) { "http://${lanIp}:$Port" } else { "http://127.0.0.1:$Port" }
  }
  "Local" {
    $env:LOCAT_HOST = "127.0.0.1"
    $accessUrl = "http://127.0.0.1:$Port"
  }
  "Tailscale" {
    if (-not $PublicOrigin) {
      throw "Pass -PublicOrigin https://<your-pc>.<tailnet>.ts.net for -Mode Tailscale."
    }
    $env:LOCAT_HOST = "127.0.0.1"
    $env:LOCAT_TLS_TERMINATION = "proxy"
    $env:LOCAT_PROXY_PEERS = "127.0.0.1,::1"
    $env:LOCAT_PUBLIC_ORIGIN = $PublicOrigin.TrimEnd("/")
    $accessUrl = $env:LOCAT_PUBLIC_ORIGIN
    Write-Host "Tip: run once in another terminal: tailscale serve --bg --https=443 http://127.0.0.1:$Port" -ForegroundColor Yellow
  }
  "LanTls" {
    if (-not $CertPath -or -not $KeyPath -or -not $PublicOrigin) {
      throw "Pass -CertPath, -KeyPath, and -PublicOrigin https://<lan-ip>:$Port for -Mode LanTls."
    }
    $env:LOCAT_HOST = "0.0.0.0"
    $env:LOCAT_TLS_CERT = $CertPath
    $env:LOCAT_TLS_KEY = $KeyPath
    $env:LOCAT_PUBLIC_ORIGIN = $PublicOrigin.TrimEnd("/")
    $accessUrl = $env:LOCAT_PUBLIC_ORIGIN
  }
}

if ($CreateAdmin) {
  node server/admin-cli.mjs setup
  if ($LASTEXITCODE -ne 0) { throw "Administrator setup failed." }
}

Write-Host ""
Write-Host "=== Starting Locat Server ($Mode) ===" -ForegroundColor Cyan
Write-Host "Open in browser / app : $accessUrl" -ForegroundColor Green
Write-Host "Database              : $DatabaseFile"
Write-Host "Media folders         : $MediaRoots"
Write-Host "Shared Files & Drop   : $FilesDir"
Write-Host "Press Ctrl+C to stop."
Write-Host ""

node server/index.mjs
