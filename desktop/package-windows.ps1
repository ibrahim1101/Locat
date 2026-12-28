param(
  [string]$Compiler = "$env:LOCALAPPDATA\tauri\NSIS-3.13\makensis.exe",
  [string]$SignedGamepadDirectory,
  [string]$SignTool
)
$ErrorActionPreference = 'Stop'

$driverFiles = @{}
if ($SignedGamepadDirectory) {
  if (!$SignTool) { throw 'Specify the Windows SDK SignTool executable for signed driver validation.' }
  $SignTool = (Resolve-Path -LiteralPath $SignTool).Path
  $directory = (Resolve-Path -LiteralPath $SignedGamepadDirectory).Path
  foreach ($extension in 'inf', 'sys', 'cat') {
    $name = "LocatGamepad.$extension"
    $driverFiles[$name] = (Resolve-Path -LiteralPath (Join-Path $directory $name)).Path
  }
  $inf = Get-Content -LiteralPath $driverFiles['LocatGamepad.inf'] -Raw
  if ($inf -notmatch '(?im)^CatalogFile[ \t]*=[ \t]*LocatGamepad\.cat[ \t]*\r?$' -or
      $inf -notmatch '(?im)^%Device%[ \t]*=[ \t]*Install,Root\\LocatGamepad[ \t]*\r?$') {
    throw 'Unexpected Locat gamepad INF identity.'
  }
  foreach ($name in 'LocatGamepad.inf', 'LocatGamepad.sys') {
    & $SignTool verify /kp /v /c $driverFiles['LocatGamepad.cat'] $driverFiles[$name]
    if ($LASTEXITCODE -ne 0) { throw "Windows kernel signature validation failed for $name" }
  }
}

Set-Location $PSScriptRoot
$dest = New-Item -ItemType Directory -Force target/packages
foreach ($role in 'Client', 'Server') {
  $exe = "locat-$($role.ToLower()).exe"
  $files = @{}
  $files[$exe] = (Resolve-Path "target/release/$exe").Path
  if ($role -eq 'Client') {
    foreach ($name in $driverFiles.Keys) { $files["drivers\LocatGamepad\$name"] = $driverFiles[$name] }
  }
  if ($role -eq 'Server') {
    foreach ($part in 'server', 'shared') {
      Get-ChildItem "../$part" -File -Filter *.mjs | Where-Object Name -NotLike '*.test.mjs' | ForEach-Object { $files["resources\$part\$($_.Name)"] = $_.FullName }
    }
    foreach ($part in 'dist', 'node_modules/ws') {
      $root = (Resolve-Path '..').Path
      Get-ChildItem "../$part" -Recurse -File | ForEach-Object { $files["resources\" + $_.FullName.Substring($root.Length + 1)] = $_.FullName }
    }
    foreach ($bin in 'node', 'ffmpeg', 'ffprobe') { $files["resources\bin\$bin.exe"] = (Resolve-Path "resources/bin/$bin.exe").Path }
    $files['resources\package.json'] = (Resolve-Path '../package.json').Path
  }
  $lines = foreach ($f in ($files.Keys | Sort-Object)) {
    if ($f -match '["$]|\.sqlite|\.pem|\.key$|\.env|sentinel') { throw "Unexpected package entry: $f" }
    $dir = Split-Path $f
    'SetOutPath "$INSTDIR\' + $dir + '"'
    'File "' + $files[$f] + '"'
  }
  $remove = foreach ($f in $files.Keys) { 'Delete "$INSTDIR\' + $f + '"' }
  $folders = foreach ($f in $files.Keys) { $dir = Split-Path $f; while ($dir) { $dir; $dir = Split-Path $dir } }
  foreach ($dir in ($folders | Sort-Object -Unique -Descending)) { $remove += @('RMDir "$INSTDIR\' + $dir + '"') }
  $encoding = if ($PSVersionTable.PSVersion.Major -ge 7) { "utf8BOM" } else { "UTF8" }
  $lines | Set-Content -Encoding $encoding "$dest/$role-files.nsh"
  @($remove) | Set-Content -Encoding $encoding "$dest/$role-remove.nsh"
  & $Compiler /V2 "/DROLE=$role" "/DEXE=$exe" installer.nsi
  if ($LASTEXITCODE) { throw "Failed to build $role" }
  Get-FileHash "$dest/Locat-$role-Setup.exe"
}
