param(
    [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $root 'release'
}

$manifest = Get-Content -LiteralPath (Join-Path $root 'extension\manifest.json') -Raw -Encoding utf8 | ConvertFrom-Json
$packageName = "cian-full-map-$($manifest.version)"
$zipPath = Join-Path $OutputDirectory "$packageName.zip"
$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("cian-full-map-pack-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$packageRoot = Join-Path $stageRoot $packageName
$packageExtension = Join-Path $packageRoot 'extension'

New-Item -ItemType Directory -Force -Path $packageRoot, $OutputDirectory | Out-Null
try {
    Copy-Item -LiteralPath (Join-Path $root 'extension') -Destination $packageRoot -Recurse -Force
    if (-not (Test-Path -LiteralPath (Join-Path $packageExtension 'manifest.json'))) {
        throw "Extension files were not staged into $packageExtension"
    }

    # Chrome writes this cache into an unpacked extension directory when it loads it.
    # It is not part of the extension and should not be distributed.
    $generatedMetadata = Join-Path $packageExtension '_metadata'
    if (Test-Path -LiteralPath $generatedMetadata) {
        Remove-Item -LiteralPath $generatedMetadata -Recurse -Force
    }

    Copy-Item -LiteralPath (Join-Path $root 'README.md') -Destination (Join-Path $packageRoot 'README.md') -Force
    New-Item -ItemType Directory -Force -Path (Join-Path $packageRoot 'docs') | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $root 'docs') -Filter 'screenshot-*.png' -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $packageRoot 'docs') -Force
    }

    if (Test-Path -LiteralPath $zipPath) {
        Remove-Item -LiteralPath $zipPath -Force
    }

    Compress-Archive -LiteralPath $packageRoot -DestinationPath $zipPath -CompressionLevel Optimal
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
    $size = (Get-Item -LiteralPath $zipPath).Length
    Write-Output "Built $zipPath"
    Write-Output "Size: $size bytes"
    Write-Output "SHA256: $hash"
}
finally {
    if (Test-Path -LiteralPath $stageRoot) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
