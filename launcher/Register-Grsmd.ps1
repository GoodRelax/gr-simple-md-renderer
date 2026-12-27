<#
.SYNOPSIS
Lets a double-click on a .md file open the file in GRSMD (GR Simple Markdown).

.DESCRIPTION
Register-Grsmd.ps1 adds GRSMD to the programs that Windows offers for .md and
.markdown files, for your Windows account only. It needs no administrator
rights. Then it opens the page of the Windows Settings where you choose GRSMD
as the default app: Windows lets no program make that choice for you.

Put this script, Open-Grsmd.ps1 and GRSMD.html in one folder, and run this
script once. Run it again after you move the folder.

A double-click then runs Open-Grsmd.ps1 without a console window. An error
shows in a small window. The images in the folder of the file, and in the
folders below it, show without a question.

.PARAMETER Remove
Takes GRSMD off the programs that Windows offers. The next double-click on a
.md file asks which program to use, unless you chose another one before.

.PARAMETER Plan
Prints what would change in the registry, and changes nothing. Works with
-Remove too. Where the registration would end with an error before it writes,
-Plan ends with the same error.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Register-Grsmd.ps1 -Plan

Prints the list of the changes.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Register-Grsmd.ps1

Adds GRSMD and opens the Windows Settings. Choose GRSMD there for .md.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Register-Grsmd.ps1 -Remove

Undoes it.

.NOTES
The script writes under HKEY_CURRENT_USER only, and makes no network request.

Exit code: 0 when done, 1 on any error. The error is one line on the
standard error of the process, starting with "Register-Grsmd:".

Specification: spec/grsmd_launcher_spec_en.md
#>
[CmdletBinding()]
param(
    [switch]$Remove,

    [switch]$Plan
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$ProgId = 'GRSMD.Markdown'
$Extensions = '.md', '.markdown'
$ClassesKey = 'HKCU:\Software\Classes'
$AppKey = 'HKCU:\Software\GRSMD'
$CapabilitiesPath = 'Software\GRSMD\Capabilities'
$SettingsPage = 'ms-settings:defaultapps?registeredAppUser=GRSMD'

<#
.SYNOPSIS
Ends the run with one error line and exit code 1 (spec 5.2).
@purity non-pure
#>
function Stop-Registration([string]$Message) {
    [Console]::Error.WriteLine("Register-Grsmd: $Message")
    exit 1
}

<#
.SYNOPSIS
The command of a double-click: the launcher under a console host without a
window (spec 5.3).
@purity pure
#>
function New-OpenCommand([string]$SystemFolder, [string]$LauncherPath) {
    return "`"$SystemFolder\conhost.exe`" --headless `"$SystemFolder\WindowsPowerShell\v1.0\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File `"$LauncherPath`" `"%1`" -ErrorWindow"
}

<#
.SYNOPSIS
One value of the registry; an empty name is the default value of the key.
@purity pure
#>
function New-RegistryValue([string]$Key, [string]$Name, [string]$Text) {
    return [pscustomobject]@{ Key = $Key; Name = $Name; Text = $Text }
}

<#
.SYNOPSIS
The values in the keys of GRSMD itself, which a removal deletes whole (spec 5.3).
@purity pure
#>
function Get-OwnValues([string]$Command) {
    New-RegistryValue "$ClassesKey\$ProgId" '' 'Markdown document (GRSMD)'
    New-RegistryValue "$ClassesKey\$ProgId\Application" 'ApplicationName' 'GRSMD'
    New-RegistryValue "$ClassesKey\$ProgId\shell\open\command" '' $Command
    New-RegistryValue "$AppKey\Capabilities" 'ApplicationName' 'GRSMD'
    New-RegistryValue "$AppKey\Capabilities" 'ApplicationDescription' 'GR Simple Markdown, the copy on this PC'
    foreach ($extension in $Extensions) {
        New-RegistryValue "$AppKey\Capabilities\FileAssociations" $extension $ProgId
    }
}

<#
.SYNOPSIS
The values of GRSMD in keys that other programs use too: a removal deletes
the value alone (spec 5.3).
@purity pure
#>
function Get-SharedValues {
    New-RegistryValue 'HKCU:\Software\RegisteredApplications' 'GRSMD' $CapabilitiesPath
    foreach ($extension in $Extensions) {
        New-RegistryValue "$ClassesKey\$extension\OpenWithProgids" $ProgId ''
    }
}

<#
.SYNOPSIS
Writes one value, and makes its key first when the key is missing.
@purity non-pure
#>
function Set-RegistryValue($Value) {
    # New-Item -Force empties a key that is there, so it runs for a missing key only.
    if (-not (Test-Path -LiteralPath $Value.Key)) { New-Item -Path $Value.Key -Force | Out-Null }
    $name = if ($Value.Name) { $Value.Name } else { '(default)' }
    Set-ItemProperty -LiteralPath $Value.Key -Name $name -Value $Value.Text
}

<#
.SYNOPSIS
Deletes one value of a key, and leaves the key and its other values.
@purity non-pure
#>
function Remove-RegistryValue($Value) {
    if (-not (Test-Path -LiteralPath $Value.Key)) { return }
    if ((Get-Item -LiteralPath $Value.Key).GetValueNames() -notcontains $Value.Name) { return }
    Remove-ItemProperty -LiteralPath $Value.Key -Name $Value.Name
}

<#
.SYNOPSIS
Tells the Explorer that the programs for some file types changed; warns and
goes on when it cannot, because the registry is changed by then (spec FR-L48).
@purity non-pure
#>
function Send-AssociationChange {
    try {
        Add-Type -Namespace Grsmd -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);'
        $associationChanged = 0x08000000
        [Grsmd.Shell]::SHChangeNotify($associationChanged, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    } catch {
        Write-Warning "Could not tell the Explorer about the change: $($_.Exception.Message)"
    }
}

$launcherPath = Join-Path $PSScriptRoot 'Open-Grsmd.ps1'
$ownKeys = "$ClassesKey\$ProgId", $AppKey
$ownValues = @(Get-OwnValues (New-OpenCommand (Join-Path $env:SystemRoot 'System32') $launcherPath))
$sharedValues = @(Get-SharedValues)

if (-not $Remove) {
    foreach ($needed in $launcherPath, (Join-Path $PSScriptRoot 'GRSMD.html')) {
        if (-not (Test-Path -LiteralPath $needed -PathType Leaf)) {
            Stop-Registration "Not found: $needed. Put Register-Grsmd.ps1, Open-Grsmd.ps1 and GRSMD.html in one folder."
        }
    }
    # Windows replaces %1 and the like anywhere in the command.
    if ($launcherPath.Contains('%')) { Stop-Registration "The path of the folder has a % sign: $PSScriptRoot. Use another folder." }
}

if ($Plan) {
    if ($Remove) {
        foreach ($key in $ownKeys) { Write-Output "Delete the key    $key" }
        foreach ($value in $sharedValues) { Write-Output "Delete the value  $($value.Key) [$($value.Name)]" }
    } else {
        foreach ($value in $ownValues + $sharedValues) { Write-Output "Set  $($value.Key) [$($value.Name)] = $($value.Text)" }
        Write-Output "Open  $SettingsPage"
    }
    Write-Output 'Nothing was changed.'
    exit 0
}

try {
    if ($Remove) {
        foreach ($value in $sharedValues) { Remove-RegistryValue $value }
        foreach ($key in $ownKeys) {
            if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse }
        }
    } else {
        foreach ($value in $ownValues + $sharedValues) { Set-RegistryValue $value }
    }
} catch {
    Stop-Registration "Cannot change the registry: $($_.Exception.Message)"
}
Send-AssociationChange

if ($Remove) {
    Write-Output 'GRSMD is no longer offered for .md and .markdown files.'
    exit 0
}
Write-Output 'GRSMD is now offered for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.'
try {
    Start-Process $SettingsPage
} catch {
    Write-Warning "Could not open the Windows Settings: $($_.Exception.Message)"
}
