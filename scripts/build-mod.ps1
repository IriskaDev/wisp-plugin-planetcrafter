param(
    [string]$Configuration = "Release",
    [string]$GameDir = "D:\SteamLibrary\steamapps\common\The Planet Crafter",
    [switch]$Deploy
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$csproj = Join-Path $repoRoot "mod\WispPlanetCrafterBridge.csproj"

if (-not (Test-Path $csproj)) {
    throw "Project file not found: $csproj"
}

Write-Host "[build-mod] Building $csproj ($Configuration)..."
dotnet build $csproj -c $Configuration "-p:GameDir=$GameDir"
if ($LASTEXITCODE -ne 0) {
    throw "dotnet build failed with exit code $LASTEXITCODE"
}

$dllPath = Join-Path $repoRoot "mod\bin\$Configuration\netstandard2.1\WispPlanetCrafterBridge.dll"
if (-not (Test-Path $dllPath)) {
    throw "Built assembly not found: $dllPath"
}
Write-Host "[build-mod] Built: $dllPath"

if ($Deploy) {
    $pluginDir = Join-Path $GameDir "BepInEx\plugins\WispPlanetCrafterBridge"
    if (-not (Test-Path $pluginDir)) {
        New-Item -ItemType Directory -Path $pluginDir -Force | Out-Null
    }
    $destPath = Join-Path $pluginDir "WispPlanetCrafterBridge.dll"
    Copy-Item -Path $dllPath -Destination $destPath -Force
    Write-Host "[build-mod] Deployed: $destPath"
}
