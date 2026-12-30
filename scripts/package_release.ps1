<#
.SYNOPSIS
    Package Weather v2.0.0 into e:\Weather\Weather-v2.0.0\ delivery directory.
#>
param(
    [string]$ProjectRoot = "e:\Weather",
    [string]$Version = "2.0.0"
)

$ErrorActionPreference = "Stop"

$DeliveryRoot = Join-Path $ProjectRoot "Weather-v$Version"
$ReleaseDir = Join-Path $DeliveryRoot "release"
$DocsDir = Join-Path $DeliveryRoot "docs"
$SourceDir = Join-Path $DeliveryRoot "source"
$MigrationsDir = Join-Path $DeliveryRoot "migrations"

$NsisExe = Join-Path $ProjectRoot "src-tauri\target\release\bundle\nsis\Weather_${Version}_x64-setup.exe"
$RawExe = Join-Path $ProjectRoot "src-tauri\target\release\weather.exe"

if (-not (Test-Path $NsisExe)) {
    throw "NSIS installer not found at $NsisExe. Run Tauri release build first."
}
if (-not (Test-Path $RawExe)) {
    throw "Release binary not found at $RawExe. Run Tauri release build first."
}

Write-Host "Cleaning previous delivery directory (if any)..."
if (Test-Path $DeliveryRoot) {
    Remove-Item -Recurse -Force $DeliveryRoot
}

New-Item -ItemType Directory -Force -Path $ReleaseDir, $DocsDir, $SourceDir, $MigrationsDir | Out-Null

# 1. Copy Release Binaries
Write-Host "Copying release binaries..."
$TargetNsis = Join-Path $ReleaseDir "Weather_${Version}_x64-setup.exe"
$TargetPortable = Join-Path $ReleaseDir "Weather_${Version}_portable.exe"
Copy-Item -Path $NsisExe -Destination $TargetNsis -Force
Copy-Item -Path $RawExe -Destination $TargetPortable -Force

# Generate SHA256 checksums
$HashLines = @()
foreach ($bin in @($TargetNsis, $TargetPortable)) {
    $h = Get-FileHash -Path $bin -Algorithm SHA256
    $HashLines += "$($h.Hash)  $(Split-Path -Leaf $bin)"
}
$HashLines | Out-File -FilePath (Join-Path $ReleaseDir "SHA256SUMS.txt") -Encoding utf8

# 2. Copy SQLite Migrations explicitly for delivery inspection
Write-Host "Copying SQLite migrations..."
Copy-Item -Path (Join-Path $ProjectRoot "src-tauri\migrations\*.sql") -Destination $MigrationsDir -Force

# 3. Copy Complete v2.0.0 Documentation Suite
Write-Host "Copying documentation..."
$RequiredDocs = @(
    "README.md",
    "PRD.md",
    "PROJECT_AUDIT.md",
    "ROADMAP.md",
    "INSTALL.md",
    "USER_GUIDE.md",
    "ARCHITECTURE.md",
    "DATABASE.md",
    "API.md",
    "AUTOMATION.md",
    "AI_COPILOT.md",
    "CALENDAR.md",
    "WEATHER_CONFIDENCE.md",
    "TRAVEL_PLANNER.md",
    "TEST_REPORT.md",
    "CHANGELOG.md"
)
foreach ($doc in $RequiredDocs) {
    $srcDoc = Join-Path $ProjectRoot "docs\$doc"
    if (-not (Test-Path $srcDoc)) {
        throw "Required doc missing: $srcDoc"
    }
    Copy-Item -Path $srcDoc -Destination (Join-Path $DocsDir $doc) -Force
}

# 4. Copy Clean Source Tree
Write-Host "Copying clean source tree..."
$ExcludeDirs = @("node_modules", "target", "dist", "Weather-v1.0.0", "Weather-v2.0.0", ".git", "playwright-report", "test-results", ".vite", "gen")
$ExcludeFiles = @("*.db", "*.db-wal", "*.db-shm", "*.tsbuildinfo")

$robocopyArgs = @(
    $ProjectRoot,
    $SourceDir,
    "/E",
    "/NFL", "/NDL", "/NJH", "/NJS", "/NP",
    "/XD"
) + $ExcludeDirs + @("/XF") + $ExcludeFiles

& robocopy @robocopyArgs | Out-Null
if ($LASTEXITCODE -gt 7) {
    throw "Robocopy failed with exit code $LASTEXITCODE"
}

Write-Host "=== PACKAGING COMPLETE ==="
Get-ChildItem -Path $ReleaseDir | Select-Object Name, Length
Get-ChildItem -Path $DocsDir | Select-Object Name, Length
Get-ChildItem -Path $MigrationsDir | Select-Object Name, Length
Write-Host "Delivery root: $DeliveryRoot"
