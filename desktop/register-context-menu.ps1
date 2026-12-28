<#
.SYNOPSIS
  Adds or removes "Share with Locat" in the Windows Explorer right-click menu
  for ALL file types (zero administrator rights required — uses HKCU).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File D:\Projects\Locat\desktop\register-context-menu.ps1
  powershell -ExecutionPolicy Bypass -File D:\Projects\Locat\desktop\register-context-menu.ps1 -Remove
#>
param([switch]$Remove)
$ErrorActionPreference = "Stop"
$regPath = "HKCU:\Software\Classes\*\shell\ShareWithLocat"

if ($Remove) {
  if (Test-Path $regPath) { Remove-Item -Path $regPath -Recurse -Force }
  Write-Host "Removed 'Share with Locat' from Explorer right-click menu." -ForegroundColor Yellow
  exit 0
}

$exe = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "target\release\locat-desktop.exe"
if (-not (Test-Path $exe)) {
  $installed = Join-Path $env:LOCALAPPDATA "Locat\locat-desktop.exe"
  if (Test-Path $installed) { $exe = $installed }
  else { throw "locat-desktop.exe not found. Build it with 'cargo tauri build' first." }
}

New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name "(Default)" -Value "Share with Locat"
Set-ItemProperty -Path $regPath -Name "Icon" -Value "`"$exe`",0"
New-Item -Path (Join-Path $regPath "command") -Force | Out-Null
Set-ItemProperty -Path (Join-Path $regPath "command") -Name "(Default)" -Value "`"$exe`" `"%1`""
Write-Host "Added 'Share with Locat' to Windows Explorer right-click menu!" -ForegroundColor Green
Write-Host "Pointing to: $exe" -ForegroundColor Gray
Write-Host "Note: On Windows 11, click 'Show more options' (or Shift+Right-Click) to see it." -ForegroundColor Cyan
