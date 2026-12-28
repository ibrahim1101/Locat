param(
 [Parameter(Mandatory)][string]$PackageDirectory,
 [Parameter(Mandatory)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$package = (Resolve-Path -LiteralPath $PackageDirectory).Path
$output = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$payload = foreach ($name in 'LocatGamepad.inf','LocatGamepad.sys','LocatGamepad.cat','LocatGamepad.pdb') {
    $source = (Resolve-Path -LiteralPath (Join-Path $package $name)).Path
    if ($source.Contains('"') -or $source.Contains([char]10)) { throw 'Unsupported CAB source path.' }
    '"' + $source + '"'
}
$directives = @(
    '.OPTION EXPLICIT'
    '.Set Cabinet=on'
    '.Set Compress=on'
    '.Set CompressionType=MSZIP'
    '.Set CabinetNameTemplate=LocatGamepad-x64-unsigned.cab'
    '.Set DiskDirectoryTemplate=.'
    '.Set DestinationDir=LocatGamepad'
) + $payload
$directives | Set-Content -LiteralPath (Join-Path $output 'LocatGamepad-x64.ddf') -Encoding ascii
Push-Location -LiteralPath $output
try {
    & makecab.exe /F LocatGamepad-x64.ddf
    if ($LASTEXITCODE -ne 0) { throw 'Driver signing CAB creation failed.' }
    Get-Item -LiteralPath LocatGamepad-x64-unsigned.cab
} finally {
    Pop-Location
}
