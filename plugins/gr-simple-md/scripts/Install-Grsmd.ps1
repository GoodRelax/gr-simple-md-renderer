<#
.SYNOPSIS
Installs or updates GRSMD for the current Windows user.

.PARAMETER Plan
Prints the copy and registration plan. With -Remove, prints the removal plan.

.PARAMETER Status
Compares the five installed files with the plugin.

.PARAMETER Remove
Removes the registration and the five installed files.

.PARAMETER SkipRegistrationWindow
For tests only. Skips registration after copying the files.
#>
[CmdletBinding()]
param([switch]$Plan, [switch]$Status, [switch]$Remove, [switch]$SkipRegistrationWindow)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

<# @purity semi-pure-mutable #>
function Read-InstallItem([string]$Path) {
    try { $item = Get-Item -LiteralPath $Path -Force }
    catch [System.Management.Automation.ItemNotFoundException] { return $null }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "A link is in the installation path: $Path."
    }
    return $item
}

<# @purity non-pure #>
function Copy-Payload($Files, [string]$Folder) {
    foreach ($file in $Files) {
        [IO.File]::Copy($file.Source, (Join-Path $Folder $file.Name))
    }
}

<# @purity non-pure #>
function Remove-Stage($Files, [string]$Folder) {
    foreach ($file in $Files) {
        [IO.File]::Delete((Join-Path $Folder $file.Name))
        [IO.File]::Delete((Join-Path $Folder "$($file.Name).previous"))
    }
    [IO.Directory]::Delete($Folder)
}

<# @purity non-pure #>
function Publish-Payload($Files, [string]$Folder) {
    $stage = Join-Path $Folder ".grsmd-install-$([Guid]::NewGuid().ToString('N'))"
    [void][IO.Directory]::CreateDirectory($stage)
    $addedFiles = [Collections.Generic.List[string]]::new()
    $keepsBackups = $false
    try {
        Copy-Payload $Files $stage
        foreach ($file in $Files) {
            $next = Join-Path $stage $file.Name
            if ($file.IsInstalled) {
                [IO.File]::Replace($next, $file.Destination, "$next.previous")
            } else {
                [IO.File]::Move($next, $file.Destination)
                $addedFiles.Add($file.Destination)
            }
        }
    } catch {
        try {
            foreach ($file in $Files) {
                $backup = Join-Path $stage "$($file.Name).previous"
                if (-not [IO.File]::Exists($backup)) { continue }
                if ([IO.File]::Exists($file.Destination)) {
                    [IO.File]::Replace($backup, $file.Destination, [System.Management.Automation.Language.NullString]::Value)
                } else {
                    [IO.File]::Move($backup, $file.Destination)
                }
            }
            foreach ($path in $addedFiles) { [IO.File]::Delete($path) }
        } catch {
            $keepsBackups = $true
            throw "Could not restore the previous files. Backups are in $stage. $($_.Exception.GetBaseException().Message)"
        }
        throw
    } finally {
        if (-not $keepsBackups) { Remove-Stage $Files $stage }
    }
}

<# @purity non-pure #>
function Invoke-Registration([string]$Folder, [hashtable]$Flags) {
    # Why: An array of names reaches the script as plain values, so it would register instead of removing.
    $stderr = [Console]::Error
    $errors = [IO.StringWriter]::new()
    Push-Location -LiteralPath $Folder
    try {
        [Console]::SetError($errors)
        $lines = & (Join-Path $Folder 'Register-Grsmd.ps1') @Flags
        if ($LASTEXITCODE -ne 0) { throw $errors.ToString() }
        return $lines
    } finally {
        [Console]::SetError($stderr)
        $errors.Dispose()
        Pop-Location
    }
}

<# @purity non-pure #>
function Write-CopyPlan($Files, [string]$Folder) {
    # Why: Registration reads its adjacent files and fingerprints the proposed sources.
    $stage = Join-Path ([IO.Path]::GetTempPath()) "grsmd-plan-$([Guid]::NewGuid().ToString('N'))"
    [void][IO.Directory]::CreateDirectory($stage)
    try {
        Copy-Payload $Files $stage
        $lines = @(Invoke-Registration $stage @{ Plan = $true })
        foreach ($file in $Files) { "Copy $($file.Source) to $($file.Destination)" }
        foreach ($line in $lines) { $line.Replace($stage, $Folder) }
    } finally {
        Remove-Stage $Files $stage
    }
}

<# @purity non-pure #>
function Start-RegistrationWindow([string]$Folder) {
    $shell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    $script = Join-Path $Folder 'Register-Grsmd.ps1'
    $process = Start-Process -FilePath $shell -WorkingDirectory $Folder -WindowStyle Normal -PassThru `
        -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
    try {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw 'Registration failed in the GRSMD window.' }
    } finally {
        $process.Dispose()
    }
}

$turn = $null
$hasTurn = $false
try {
    if ($Status -and ($Plan -or $Remove)) { throw 'Use -Status by itself.' }
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is missing.' }
    $local = [IO.Path]::GetFullPath($env:LOCALAPPDATA)
    if ($local -notmatch '\A[A-Z]:\\' -or [IO.DriveInfo]::new($local.Substring(0, 3)).DriveType -eq 'Network') {
        throw 'LOCALAPPDATA must be on a local Windows drive.'
    }
    $programs = Join-Path $local 'Programs'
    $stable = Join-Path $programs 'grsmd'
    if (-not $Remove -and $stable.Contains('%')) { throw "The installation path contains a percent sign: $stable." }
    if (-not ($Status -or $Plan)) {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        try { $sid = $identity.User.Value } finally { $identity.Dispose() }
        $turn = [Threading.Mutex]::new($false, "Global\grsmd-plugin-install-$sid")
        try { $hasTurn = $turn.WaitOne() } catch [Threading.AbandonedMutexException] { $hasTurn = $true }
    }
    foreach ($path in $local, $programs, $stable) {
        $item = Read-InstallItem $path
        if ($item -and -not $item.PSIsContainer) { throw "Expected a folder at $path." }
    }
    $plugin = Split-Path -LiteralPath $PSScriptRoot
    $files = foreach ($name in 'GRSMD.html', 'Open-Grsmd.ps1', 'Grsmd.cs', 'grsmd.ico', 'Register-Grsmd.ps1') {
        $sourceFolder = if ($name -eq 'GRSMD.html') { $plugin } else { Join-Path $plugin 'launcher' }
        $destination = Join-Path $stable $name
        $item = Read-InstallItem $destination
        if ($item -and $item.PSIsContainer) { throw "Expected a file at $destination." }
        [pscustomobject]@{ Name = $name; Source = Join-Path $sourceFolder $name; Destination = $destination; IsInstalled = $null -ne $item }
    }
    $installed = @($files | Where-Object { $_.IsInstalled })
    if ($Status) {
        if ($installed.Count -eq 0) { 'GRSMD is not installed.'; exit 0 }
        foreach ($file in $files) {
            if (-not $file.IsInstalled -or [Convert]::ToBase64String([IO.File]::ReadAllBytes($file.Source)) -cne
                [Convert]::ToBase64String([IO.File]::ReadAllBytes($file.Destination))) {
                'A GRSMD update is ready.'
                exit 0
            }
        }
        'GRSMD is up to date.'
    } elseif ($Remove) {
        if ($installed.Count -eq 0) { 'GRSMD is not installed.'; exit 0 }
        if (-not [IO.File]::Exists((Join-Path $stable 'Register-Grsmd.ps1'))) { throw 'The registration script is missing. Install GRSMD again before removing it.' }
        if ($Plan) {
            Invoke-Registration $stable @{ Remove = $true; Plan = $true }
            foreach ($file in $installed) { "Delete $($file.Destination)" }
        } else {
            $null = Invoke-Registration $stable @{ Remove = $true }
            foreach ($file in $installed) { [IO.File]::Delete($file.Destination) }
            if (-not ([IO.Directory]::EnumerateFileSystemEntries($stable) | Select-Object -First 1)) { [IO.Directory]::Delete($stable) }
            'GRSMD was removed.'
        }
    } elseif ($Plan) {
        Write-CopyPlan $files $stable
    } else {
        [void][IO.Directory]::CreateDirectory($stable)
        Publish-Payload $files $stable
        if (-not $SkipRegistrationWindow) { Start-RegistrationWindow $stable }
        'GRSMD files are installed.'
    }
    exit 0
} catch {
    $reason = ($_.Exception.GetBaseException().Message -replace '\s+', ' ').Trim()
    [Console]::Error.WriteLine("Install-Grsmd: $reason")
    exit 1
} finally {
    if ($turn) { try { if ($hasTurn) { $turn.ReleaseMutex() } } finally { $turn.Dispose() } }
}
