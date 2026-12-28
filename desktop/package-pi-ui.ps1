$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
$dest = New-Item -ItemType Directory -Force 'desktop/target/packages/Pi-UI-1.0.0'
$archive = Join-Path $dest.FullName 'locat-ui.tgz'
tar.exe -czf $archive -C dist .
if($LASTEXITCODE){throw 'Could not bundle Locat web UI'}
$hash = (Get-FileHash $archive -Algorithm SHA256).Hash.ToLowerInvariant()
$command=Get-Content desktop/pi-ui-update.cmd.in -Raw
$command.Replace('@HASH@',$hash).Replace("`r","").Replace("`n","`r`n") | Set-Content -Encoding ascii "$dest/Update Locat Pi UI.cmd"
Compress-Archive -Force -Path "$dest/*" -DestinationPath 'desktop/target/packages/Locat-Pi-UI-1.0.0.zip'
