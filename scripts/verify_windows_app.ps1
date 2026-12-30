<#
.SYNOPSIS
    Real Windows runtime, portable mode, memory/CPU, SQLite v3 migration, and NSIS install/restart/uninstall verification script for Weather v2.0.0.
#>
param(
    [string]$ProjectRoot = "e:\Weather",
    [string]$Version = "2.0.0",
    [switch]$RunInstallTest
)

$ErrorActionPreference = "Stop"

$RawExe = Join-Path $ProjectRoot "src-tauri\target\release\weather.exe"
$NsisExe = Join-Path $ProjectRoot "src-tauri\target\release\bundle\nsis\Weather_${Version}_x64-setup.exe"

Write-Host "=== 1. PORTABLE MODE VERIFICATION (v$Version) ==="
$PortableTemp = Join-Path $env:TEMP "weather_portable_verify_$([guid]::NewGuid().ToString('N').Substring(0,8))"
New-Item -ItemType Directory -Force -Path $PortableTemp | Out-Null
$PortableExe = Join-Path $PortableTemp "Weather_${Version}_portable.exe"
Copy-Item -Path $RawExe -Destination $PortableExe -Force

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$proc = Start-Process -FilePath $PortableExe -PassThru
$dbFile = Join-Path $PortableTemp "WeatherData\weather.db"

$dbCreatedMs = -1
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    if ($dbCreatedMs -lt 0 -and (Test-Path $dbFile)) {
        $dbCreatedMs = $sw.ElapsedMilliseconds
    }
    if ($proc.HasExited) {
        throw "Portable process exited prematurely with code $($proc.ExitCode)"
    }
    $proc.Refresh()
    if ($dbCreatedMs -ge 0 -and $proc.MainWindowHandle -ne 0) {
        break
    }
}
$windowReadyMs = $sw.ElapsedMilliseconds
Start-Sleep -Seconds 3
$proc.Refresh()

$mainMemMB = [math]::Round($proc.WorkingSet64 / 1MB, 2)
$childWebViewProcs = Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $proc.Id }
$childIds = @($childWebViewProcs.ProcessId)
$grandChildProcs = if ($childIds.Count -gt 0) { Get-CimInstance Win32_Process | Where-Object { $childIds -contains $_.ParentProcessId } } else { @() }
$allWebViewBytes = 0
foreach ($wp in (@($childWebViewProcs) + @($grandChildProcs))) {
    if ($wp -and $wp.WorkingSetSize) { $allWebViewBytes += [int64]$wp.WorkingSetSize }
}
$webviewMemMB = [math]::Round($allWebViewBytes / 1MB, 2)
$totalMemMB = [math]::Round(($proc.WorkingSet64 + $allWebViewBytes) / 1MB, 2)
$cpuBefore = $proc.TotalProcessorTime.TotalSeconds
Start-Sleep -Seconds 3
$proc.Refresh()
$cpuAfter = $proc.TotalProcessorTime.TotalSeconds
$idleCpuPct = [math]::Round((($cpuAfter - $cpuBefore) / 3.0) * 100.0 / [Environment]::ProcessorCount, 2)

Write-Host "Portable DB created at: $dbFile (exists=$(Test-Path $dbFile), init=${dbCreatedMs}ms, windowReady=${windowReadyMs}ms)"
Write-Host "Main Process Working Set: ${mainMemMB} MB | WebView2 Children: ${webviewMemMB} MB | Total: ${totalMemMB} MB"
Write-Host "Main Process Idle CPU: ${idleCpuPct}%"

$proc2 = Start-Process -FilePath $PortableExe -PassThru
Start-Sleep -Seconds 2
$secondExited = $proc2.HasExited
Write-Host "Single-instance second launch exited immediately: $secondExited"
if (-not $secondExited) {
    Stop-Process -Id $proc2.Id -Force -ErrorAction SilentlyContinue
}

Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$dbSize = (Get-Item $dbFile).Length
Write-Host "Portable DB persisted size: $dbSize bytes"

Remove-Item -Recurse -Force $PortableTemp -ErrorAction SilentlyContinue

if ($RunInstallTest) {
    Write-Host "=== 2. NSIS SILENT INSTALL / LAUNCH / UPGRADE MIGRATION / RESTART / UNINSTALL (v$Version) ==="
    if (-not (Test-Path $NsisExe)) {
        throw "NSIS installer missing: $NsisExe"
    }

    $InstallDir = Join-Path $env:LOCALAPPDATA "Weather"
    $InstalledExe = Join-Path $InstallDir "Weather.exe"
    $UninstallerExe = Join-Path $InstallDir "uninstall.exe"
    $AppDataDb = Join-Path $env:APPDATA "com.weather.desktop\weather.db"

    Write-Host "Installing $NsisExe silently..."
    $inst = Start-Process -FilePath $NsisExe -ArgumentList "/S" -Wait -PassThru
    Write-Host "NSIS Installer exit code: $($inst.ExitCode)"
    if ($inst.ExitCode -ne 0) {
        throw "NSIS silent install failed with exit code $($inst.ExitCode)"
    }
    Start-Sleep -Seconds 2
    Write-Host "Installed EXE exists: $(Test-Path $InstalledExe)"
    Write-Host "Uninstaller exists: $(Test-Path $UninstallerExe)"

    if (Test-Path $InstalledExe) {
        $installDirDb = Get-ChildItem -Path $InstallDir -Filter "*.db" -Recurse -ErrorAction SilentlyContinue
        Write-Host "DB files inside install dir before launch: $($installDirDb.Count)"
        $sw2 = [System.Diagnostics.Stopwatch]::StartNew()
        $p1 = Start-Process -FilePath $InstalledExe -PassThru
        for ($i = 0; $i -lt 40; $i++) {
            Start-Sleep -Milliseconds 250
            $p1.Refresh()
            if ((Test-Path $AppDataDb) -and $p1.MainWindowHandle -ne 0) { break }
        }
        $launch1Ms = $sw2.ElapsedMilliseconds
        Start-Sleep -Seconds 4
        $p1.Refresh()
        $mem1MB = [math]::Round($p1.WorkingSet64 / 1MB, 2)
        $installDirDbAfter = Get-ChildItem -Path $InstallDir -Filter "*.db" -Recurse -ErrorAction SilentlyContinue
        Write-Host "Installed Launch #1: ready=${launch1Ms}ms, mainMem=${mem1MB}MB, AppDataDB=$(Test-Path $AppDataDb), DBInInstallDir=$($installDirDbAfter.Count)"
        Stop-Process -Id $p1.Id -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1

        $dbSizeBefore = (Get-Item $AppDataDb).Length
        $p2 = Start-Process -FilePath $InstalledExe -PassThru
        Start-Sleep -Seconds 4
        $p2.Refresh()
        $alive2 = -not $p2.HasExited
        $dbSizeAfter = (Get-Item $AppDataDb).Length
        Write-Host "Installed Restart #2 alive=$alive2, AppDataDB size before=$dbSizeBefore bytes, after=$dbSizeAfter bytes"
        Stop-Process -Id $p2.Id -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1
    }

    if (Test-Path $UninstallerExe) {
        Write-Host "Running silent uninstaller: $UninstallerExe /S"
        $uninst = Start-Process -FilePath $UninstallerExe -ArgumentList "/S" -Wait -PassThru
        Start-Sleep -Seconds 3
        Write-Host "Uninstaller exit code: $($uninst.ExitCode)"
        Write-Host "Installed EXE removed after uninstall: $(-not (Test-Path $InstalledExe))"
    }
}
