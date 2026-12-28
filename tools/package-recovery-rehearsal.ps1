param([string]$Output = 'test-results/pi-recovery-rehearsal.tgz')
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $files = @(
        'dist'
        'tools/browser-fixture.mjs'
        'tools/browser-synapse-fixture.mjs'
        'tools/rehearse-matrix-recovery.mjs'
        'tools/pi-recovery-synapse-python.sh'
        'node_modules/ws'
        'node_modules/playwright'
        'node_modules/playwright-core'
    )
    foreach ($directory in 'server', 'shared') {
        $files += Get-ChildItem -LiteralPath $directory -File -Filter '*.mjs' |
            Where-Object Name -NotLike '*.test.mjs' |
            ForEach-Object { "$directory/$($_.Name)" }
    }
    & tar.exe -czf $Output @files
    if ($LASTEXITCODE -ne 0) { throw "Recovery rehearsal packaging failed." }
} finally {
    Pop-Location
}
