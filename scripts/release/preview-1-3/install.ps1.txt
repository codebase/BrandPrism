# Release template. The public build pins the Compose file and image artifacts.
& {
    $ErrorActionPreference = 'Stop'
    $expected = '__COMPOSE_SHA256__'
    $mode = '__REGISTRY_MODE__'
    function Assert-BrandPrismChecksum([string]$Path, [string]$Hash) {
        if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Hash) {
            throw 'Checksum mismatch. Review the file and the current release. No containers were started.'
        }
    }

    if ($expected.Length -ne 64) { throw 'Use the released installer at https://brandprism.app/install.ps1.' }
    if ($mode -notin 'registry', 'archives') { throw 'Unknown image source.' }
    docker compose version | Out-Null
    if ($LASTEXITCODE) { throw 'Install Docker with Compose v2 or newer first.' }
    if ($env:DOCKER_HOST -and $env:DOCKER_HOST -notmatch '^(npipe|unix)://') { throw 'Select a local Docker engine.' }
    $endpoint = docker context inspect --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -or $endpoint -notmatch '^(npipe|unix)://') { throw 'Select a local Docker context.' }
    $os = docker info --format '{{.OSType}}'
    if ($LASTEXITCODE -or $os -ne 'linux') { throw 'Start Docker with Linux containers.' }
    if ($env:COMPOSE_ENV_FILES -or $env:COMPOSE_REMOVE_ORPHANS) {
        throw 'Unset COMPOSE_ENV_FILES and COMPOSE_REMOVE_ORPHANS before installing.'
    }

    $dir = Join-Path $HOME 'BrandPrism'
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    $folder = Get-Item -LiteralPath $dir -Force
    if (-not $folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Use a private BrandPrism directory without links.'
    }
    Push-Location -LiteralPath $dir
    try {
        $entries = @(Get-ChildItem -LiteralPath $dir -Force)
        $file = $entries | Where-Object Name -eq 'compose.yaml'
        $containers = docker ps -aq --filter 'label=com.docker.compose.project=brandprism-local'
        if ($LASTEXITCODE) { throw 'Could not check for existing containers.' }
        if ($file) {
            if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.LinkType -eq 'HardLink') {
                throw 'Refusing a linked or untrusted compose.yaml.'
            }
            if ($entries.Name -contains '.env') { throw 'Review the existing .env before installing.' }
            Assert-BrandPrismChecksum $file.FullName $expected
            if ($containers) {
                $matching = docker ps -aq --filter "label=com.docker.compose.project.config_files=$($file.FullName)"
                if ($LASTEXITCODE -or ($matching -join ',') -ne ($containers -join ',')) {
                    throw 'Another Compose file owns the brandprism-local containers.'
                }
            }
        } else {
            if ($entries.Count) { throw 'The BrandPrism directory already contains other files.' }
            $volumes = docker volume ls -q --filter 'name=^brandprism-local_library$'
            if ($LASTEXITCODE -or $containers -or $volumes) {
                throw 'Check Docker for an existing brandprism-local installation and locate its original Compose file.'
            }
            $stage = Join-Path $dir ([IO.Path]::GetRandomFileName())
            try {
                Invoke-WebRequest -UseBasicParsing -Uri 'https://brandprism.app/compose.yaml' -OutFile $stage -TimeoutSec 60 -MaximumRedirection 0
                Assert-BrandPrismChecksum $stage $expected
                [IO.File]::Move($stage, (Join-Path $dir 'compose.yaml'))
            } finally {
                if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage }
            }
        }
        if ($mode -eq 'archives') {
            $image = '__IMAGE_TAG__'
            $engineArch = docker info --format '{{.Architecture}}'
            if ($LASTEXITCODE) { throw 'Could not identify the Docker architecture.' }
            if ($engineArch -in 'amd64', 'x86_64') {
                $arch = 'amd64'
                $checksum = '__AMD64_SHA256__'
                $imageId = '__AMD64_ID__'
            } elseif ($engineArch -in 'arm64', 'aarch64') {
                $arch = 'arm64'
                $checksum = '__ARM64_SHA256__'
                $imageId = '__ARM64_ID__'
            } else {
                throw 'The release supports Linux containers on AMD64 and ARM64.'
            }
            $existing = docker image ls -q $image
            if ($LASTEXITCODE) { throw 'Could not check local Docker images.' }
            if (-not $existing) {
                Write-Output "Downloading BrandPrism for Linux $arch..."
                $archive = Join-Path $dir ([IO.Path]::GetRandomFileName())
                $url = "https://github.com/codebase/BrandPrism/releases/download/__RELEASE_TAG__/brandprism-linux-$arch.tar.gz"
                try {
                    $ProgressPreference = 'SilentlyContinue'
                    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive -MaximumRedirection 5
                    Assert-BrandPrismChecksum $archive $checksum
                    docker load -i $archive
                    if ($LASTEXITCODE) { throw 'Docker could not load the verified image.' }
                } finally {
                    if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
                }
            }
            $loaded = docker image inspect --format '{{.Id}}' $image
            if ($LASTEXITCODE -or $loaded -ne $imageId) {
                throw 'The local image ID does not match the release. Check the Docker image tag.'
            }
        }
        docker compose -p brandprism-local -f compose.yaml up --no-build -d --wait
        if ($LASTEXITCODE) { throw 'BrandPrism did not start. Review the Docker output and keep the data volume.' }
    } finally {
        Pop-Location
    }
    Write-Output 'Open http://127.0.0.1:2342/ and sign in as admin.'
    Write-Output 'Read the initial password only in a private terminal, then change it. Keep it out of chat and logs.'
    Write-Output 'docker compose -p brandprism-local -f "$HOME/BrandPrism/compose.yaml" exec -T app cat /data/admin-password'
    Write-Output 'Stop the library and keep the data volume with this command.'
    Write-Output 'docker compose -p brandprism-local -f "$HOME/BrandPrism/compose.yaml" down'
}
