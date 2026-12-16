# Exercise the PowerShell client on a Windows filesystem without touching Docker Desktop.
$ErrorActionPreference = 'Stop'
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('bp-windows ' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($fixture)
try {
    $compose = [Text.Encoding]::UTF8.GetBytes("name: brandprism-local" + [char]10)
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($compose)).ToLowerInvariant()
    $target = Join-Path $fixture 'install.ps1'
    $source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../brandprism-install.ps1')
    if (!$source.Contains("Join-Path " + '$HOME' + " 'BrandPrism'")) { throw 'Expected a local installation directory' }
    $source = $source.Replace('$HOME', '$fixture').Replace('__COMPOSE_SHA256__', $hash).Replace('__REGISTRY_MODE__', 'archives')
    $source = $source.Replace('__AMD64_ID__', 'sha256:' + ('1' * 64)).Replace('__RELEASE_TAG__', 'v0.1.0-preview.4')
    [IO.File]::WriteAllText($target, $source)
    $script:starts = 0
    $script:mounted = $false
    $script:downloads = 0
    $global:LASTEXITCODE = 0
    function Invoke-WebRequest {
        param([switch]$UseBasicParsing, $Uri, $OutFile, $TimeoutSec, $MaximumRedirection)
        if ($Uri -ne 'https://github.com/codebase/BrandPrism/releases/download/v0.1.0-preview.4/compose.yaml' -or $MaximumRedirection -ne 5) { throw 'Unexpected download' }
        $script:downloads++
        [IO.File]::WriteAllBytes($OutFile, $compose)
    }
    function docker {
        $command = $args -join ' '
        switch -Wildcard ($command) {
            'compose version' { return 'v2' }
            'context inspect *' { return 'npipe:////./pipe/docker_engine' }
            'info *OSType*' { return 'linux' }
            'info *Architecture*' { return 'x86_64' }
            'ps *' { return }
            'volume ls *' { if ($script:mounted) { return 'brandprism-local_library' }; return }
            'volume inspect *' { return 'local 0 brandprism-local library' }
            'image ls *' { return 'existing' }
            'image inspect *' { return 'sha256:' + ('1' * 64) }
            'compose -p brandprism-local -f compose.yaml up --no-build -d --wait' { $script:starts++; return }
            default { throw "Unexpected Docker call $command" }
        }
    }
    . $target | Out-Null
    $script:mounted = $true
    . $target | Out-Null
    $script:mounted = $false
    try {
        . $target | Out-Null
        throw 'Reinstall incorrectly succeeded without the original volume'
    } catch {
        if ($_.Exception.Message -notmatch 'Missing data volume') { throw }
    }
    if ($script:starts -ne 2 -or $script:downloads -ne 1) { throw 'Unexpected download or startup count' }
    Write-Host 'PowerShell installation and volume guard passed with a simulated local engine.'
} finally {
    [IO.Directory]::Delete($fixture, $true)
}
