<#
.SYNOPSIS
  Packages Locat as a self-contained Windows installer bundle with bundled
  node.exe, ffmpeg.exe, ffprobe.exe, server/, and dist/ (no personal DB included).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File D:\Projects\Locat\desktop\bundle-sidecars.ps1
  Set-Location D:\Projects\Locat\desktop
  cargo tauri build
#>
$ErrorActionPreference = "Stop"

$desktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$appRoot = Split-Path -Parent $desktopDir
$resDir = Join-Path $desktopDir "resources"
$binDir = Join-Path $resDir "bin"
$serverOut = Join-Path $resDir "server"
$distOut = Join-Path $resDir "dist"

Write-Host "=== Bundling Locat standalone sidecars ===" -ForegroundColor Cyan

# Ensure fresh dist/ exists
if (-not (Test-Path (Join-Path $appRoot "dist\index.html"))) {
  throw "dist\index.html not found. Run 'npm run build' in $appRoot first."
}

# Clean previous staging output
if (Test-Path $resDir) { Remove-Item -Path $resDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $binDir, $serverOut, $distOut | Out-Null

# Locate binaries on this PC
function Find-Tool($name) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

$nodeExe = Find-Tool "node.exe"
$ffmpegExe = Find-Tool "ffmpeg.exe"
$ffprobeExe = Find-Tool "ffprobe.exe"

if (-not $nodeExe) { throw "node.exe not found on PATH." }
Copy-Item $nodeExe (Join-Path $binDir "node.exe") -Force
Write-Host "  [+] Bundled node.exe" -ForegroundColor Green

if ($ffmpegExe) {
  Copy-Item $ffmpegExe (Join-Path $binDir "ffmpeg.exe") -Force
  Write-Host "  [+] Bundled ffmpeg.exe" -ForegroundColor Green
} else {
  Write-Host "  [!] ffmpeg.exe not found on PATH (skipping)" -ForegroundColor Yellow
}

if ($ffprobeExe) {
  Copy-Item $ffprobeExe (Join-Path $binDir "ffprobe.exe") -Force
  Write-Host "  [+] Bundled ffprobe.exe" -ForegroundColor Green
} else {
  Write-Host "  [!] ffprobe.exe not found on PATH (skipping)" -ForegroundColor Yellow
}

# Copy server code (EXCLUDE server/data and *.test.mjs so personal DB/secrets never leak!)
Get-ChildItem -Path (Join-Path $appRoot "server") -File |
  Where-Object { $_.Name -notlike "*.test.mjs" } |
  Copy-Item -Destination $serverOut -Force
Write-Host "  [+] Bundled server/ (excluding data/ & tests)" -ForegroundColor Green

# Copy shared/ modules imported by server/
$sharedOut = Join-Path $resDir "shared"
New-Item -ItemType Directory -Force -Path $sharedOut | Out-Null
Get-ChildItem -Path (Join-Path $appRoot "shared") -File |
  Where-Object { $_.Name -notlike "*.test.*" } |
  Copy-Item -Destination $sharedOut -Force
Write-Host "  [+] Bundled shared/" -ForegroundColor Green

# Copy ws runtime dependency used by server/realtime.mjs
$wsOut = Join-Path $resDir "node_modules\ws"
New-Item -ItemType Directory -Force -Path $wsOut | Out-Null
Copy-Item -Path (Join-Path $appRoot "node_modules\ws\*") -Destination $wsOut -Recurse -Force
Copy-Item -Path (Join-Path $appRoot "package.json") -Destination (Join-Path $resDir "package.json") -Force
Write-Host "  [+] Bundled node_modules/ws & package.json" -ForegroundColor Green

# Copy built frontend
Copy-Item -Path (Join-Path $appRoot "dist\*") -Destination $distOut -Recurse -Force
Write-Host "  [+] Bundled dist/" -ForegroundColor Green

$totalMb = [Math]::Round(((Get-ChildItem -Path $resDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ""
Write-Host "Done! Total bundled sidecars: $totalMb MB" -ForegroundColor Cyan
Write-Host "Now build the self-contained installer:" -ForegroundColor White
Write-Host "  Set-Location $desktopDir" -ForegroundColor Gray
Write-Host "  cargo tauri build" -ForegroundColor Gray
