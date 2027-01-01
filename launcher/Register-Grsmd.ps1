<#
.SYNOPSIS
Lets a double-click on a .md file open the file in GRSMD (GR Simple Markdown).

.DESCRIPTION
Register-Grsmd.ps1 adds GRSMD to the programs that Windows offers for .md and
.markdown files, for your Windows account only. It needs no administrator
rights. Then it opens the page of the Windows Settings where you choose GRSMD
as the default app: Windows lets no program make that choice for you.

Put this script, Open-Grsmd.ps1 and GRSMD.html in one folder that only you
can change, for example C:\Users\you\AppData\Local\Programs\grsmd, and run
this script once. Run it again after you move the folder. The script stops
where other people may be able to change the files.

If Grsmd.cs and grsmd.ico are next to this script, the script first asks
whether it may build a small program on this PC from them. The program opens
.md files faster and lets [Save] write to your file without a dialog. A new
version of the two files needs a new answer.

A double-click then runs the program, or Open-Grsmd.ps1 without a console
window when there is no program. An error shows in a small window. The images
in the folder of the file, and in the folders below it, show without a
question.

When registration prints a GRSMD.exe path, choose that path in Open with
for another file type. Choose Always to keep your choice. Updates keep
the opener at the same path.

.PARAMETER Remove
Takes GRSMD off the programs that Windows offers and deletes the programs
that this script built, also those of an earlier version. The next
double-click on a .md file asks which program to use, unless you chose
another one before. The temporary copies that are still there go too.

.PARAMETER Plan
Lists the registry changes and the files to build or delete. Changes
nothing and asks no question. Works with -Remove too. Where the registration
would end with an error before it writes, -Plan ends with the same error.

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
$OpenWithValue = [pscustomobject]@{ Key = $AppKey; Name = 'OpenWithLaunch'; Text = '' }
$ExplorerCommandKey = "$ClassesKey\Applications\GRSMD.exe\shell\open\command"
$CapabilitiesPath = 'Software\GRSMD\Capabilities'
$SettingsPage = 'ms-settings:defaultapps?registeredAppUser=GRSMD'
# The files that the program is built from; their bytes give its name (spec 5.3).
$ProgramSources = 'Grsmd.cs', 'grsmd.ico'
# Why: The first run of a new program waits for the antivirus.
$CheckTimeoutMs = 60000
# The rights to write, append, delete, change the rights and take the file over, each alone or as a part of all rights.
$ChangeRights = 0x500D0046
# Windows, its administrators, the owner of the file, and the apps of the user.
$TrustedSids = '\A(S-1-5-18|S-1-5-32-544|S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464|S-1-5-21-\d+-\d+-\d+-5(00|12|19)|S-1-3-[04]|S-1-15-[\d-]+)\z'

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
Spec: 5.3.
@purity pure
#>
function New-ProgramCommand([string]$ProgramPath, [string]$GrsmdFile) {
    return "`"$ProgramPath`" -GrsmdPath `"$GrsmdFile`" `"%1`""
}

<#
.SYNOPSIS
The command of a double-click without the program: the launcher under a
console host without a window (spec 5.3).
@purity pure
#>
function New-ScriptCommand([string]$SystemFolder, [string]$LauncherPath) {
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
The values that give the logo to the files and to the page of the default
apps (spec 5.3).
@purity pure
#>
function Get-IconValues([string]$Icon) {
    New-RegistryValue "$ClassesKey\$ProgId\DefaultIcon" '' $Icon
    New-RegistryValue "$ClassesKey\$ProgId\Application" 'ApplicationIcon' $Icon
    New-RegistryValue "$AppKey\Capabilities" 'ApplicationIcon' $Icon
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
    if ($Value.Name -eq $OpenWithValue.Name -and $Value.Key -eq $AppKey) {
        New-ItemProperty -LiteralPath $Value.Key -Name $name -Value $Value.Text -PropertyType String -Force | Out-Null
    } else {
        Set-ItemProperty -LiteralPath $Value.Key -Name $name -Value $Value.Text
    }
}

<#
.SYNOPSIS
Deletes one value of a key, and leaves the key and its other values.
@purity non-pure
#>
function Remove-RegistryValue($Value) {
    # Why: Remove-ItemProperty finds no value that has no name.
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(($Value.Key -replace '\A\w+:\\', ''), $true)
    if (-not $key) { return }
    try { $key.DeleteValue($Value.Name, $false) }
    finally { $key.Dispose() }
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
        Write-Warning "Could not tell the Explorer about the change: $(Get-Reason $_). Sign out of Windows and sign in again."
    }
}

<#
Why: Its first reading waits for the antivirus, and the first double-click must not.
@purity non-pure
#>
function Read-PageOnce([string]$GrsmdFile) {
    try { [void][System.IO.File]::ReadAllBytes($GrsmdFile) } catch { } # Why: The opening tells its own error.
}

<#
Spec: 5.3.
Summary: The function shall return the path that the program of these sources has or gets, or $null when a source is missing.
Why: Get-FileHash is missing when a PowerShell 7 program starts Windows PowerShell with its own module path.
@purity semi-pure-mutable
#>
function Get-ProgramPath([string]$SourceFolder) {
    if (-not $env:LOCALAPPDATA) { return $null }
    $content = New-Object System.IO.MemoryStream
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        foreach ($name in $ProgramSources) {
            $source = Join-Path $SourceFolder $name
            if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { return $null }
            $bytes = [System.IO.File]::ReadAllBytes($source)
            $content.Write($bytes, 0, $bytes.Length)
        }
        $fingerprint = [BitConverter]::ToString($sha256.ComputeHash($content.ToArray())).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha256.Dispose()
        $content.Dispose()
    }
    return Join-Path (Join-Path $env:LOCALAPPDATA 'grsmd-launcher') "grsmd-$fingerprint.exe"
}

<#
Spec: FR-L62.
@purity pure
#>
function Test-Consent([string]$Answer) {
    return $Answer -ieq 'y' -or $Answer -ieq 'yes'
}

<#
Spec: FR-L62.
@purity semi-pure-mutable
#>
function Test-Terminal {
    if (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected -or $Host.Name -ne 'ConsoleHost') { return $false }
    # Why: A console can still have an input handle when the PowerShell host is non-interactive.
    return -not ([Environment]::GetCommandLineArgs() -match '^[-/]{1,2}noni')
}

<#
Spec: FR-L61.
@purity non-pure
#>
function Read-Consent([string]$ProgramFolder) {
    try {
        [Console]::Write("Build a small program on this PC? It opens .md files faster and lets Save write to your file without a dialog. It is made from Grsmd.cs by the C# compiler of Windows and is kept in $ProgramFolder. Nothing is downloaded. [y/N] ")
        return Test-Consent ([Console]::ReadLine())
    } catch {
        return $false
    }
}

<#
Spec: 5.3.
@purity semi-pure-mutable
#>
function Find-FrameworkCompiler {
    $windowsFolder = [Environment]::GetFolderPath('Windows')
    foreach ($framework in 'Framework64', 'Framework') {
        $compiler = Join-Path $windowsFolder "Microsoft.NET\$framework\v4.0.30319\csc.exe"
        if (Test-Path -LiteralPath $compiler -PathType Leaf) { return $compiler }
    }
    throw 'the C# compiler of Windows was not found'
}

<#
Spec: 5.3.
@purity semi-pure-mutable
#>
function Get-BuiltFiles([string]$KeptPath, [string]$PairedProgramPath, [switch]$KeepsStages) {
    if (-not $env:LOCALAPPDATA) { return }
    $folder = Join-Path $env:LOCALAPPDATA 'grsmd-launcher'
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { return }
    # Why: The user chose the place of the folders above.
    if (Test-RedirectedPath $folder $env:LOCALAPPDATA) { return }
    Get-ChildItem -LiteralPath $folder -Filter '*.exe' -File -Force | Where-Object {
        $isObsoleteProgram = $_.FullName -notin $KeptPath, $PairedProgramPath -and
            $_.Name -cmatch '\Agrsmd-(save-helper-)?[0-9a-f]{64}\.exe\z'
        $isRemovableStage = -not $KeepsStages -and $_.Name -cmatch '\A\.grsmd-build-[0-9a-f]{32}\.exe\z'
        $isRemovableOpener = -not $KeptPath -and $_.Name -ieq 'GRSMD.exe'
        $isObsoleteProgram -or $isRemovableStage -or $isRemovableOpener
    }
}

<#
Spec: FR-L42 and FR-L70.
@purity semi-pure-mutable
#>
function Test-ReportActive([string]$ReportId) {
    $marker = $null
    try {
        return [System.Threading.Mutex]::TryOpenExisting("Global\grsmd-report-$ReportId", [ref]$marker)
    } catch [System.UnauthorizedAccessException] {
        # Why: The marker can belong to a waiting script even if this process cannot open it.
        return $true
    } finally {
        if ($marker) { $marker.Dispose() }
    }
}

<#
Spec: FR-L42 and FR-L69.
@purity semi-pure-mutable
#>
function Get-LeftReports {
    $reports = Get-ChildItem -LiteralPath ([System.IO.Path]::GetTempPath()) -Filter 'grsmd-report-*' -File -Force
    foreach ($file in $reports) {
        $reportMatch = [regex]::Match($file.Name, '\Agrsmd-report-([0-9a-f]{32})\.txt(?:\.part)?\z')
        if ($reportMatch.Success -and -not (Test-ReportActive $reportMatch.Groups[1].Value)) { $file }
    }
}

<#
Spec: FR-L42.
Why: The next launch would delete a copy that a stopped one left, and there is no next launch after a removal.
@purity semi-pure-mutable
#>
function Get-LeftCopies {
    $folder = Join-Path ([System.IO.Path]::GetTempPath()) 'grsmd-launcher'
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { return }
    Get-ChildItem -LiteralPath $folder -Filter 'grsmd-launch-*.html' -File -Force |
        Where-Object { $_.Name -cmatch '\Agrsmd-launch-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}\.html\z' }
}

<#
Spec: FR-L42.
@purity non-pure
#>
function Remove-MadeFiles {
    foreach ($file in @(Get-BuiltFiles) + @(Get-LeftReports) + @(Get-LeftCopies)) {
        try { [System.IO.File]::Delete($file.FullName) }
        catch { Write-Warning "$(Get-Reason $_). Close all GRSMD tabs, then run this command again." }
    }
    foreach ($parent in $env:LOCALAPPDATA, [System.IO.Path]::GetTempPath()) {
        if (-not $parent) { continue }
        $folder = Join-Path $parent 'grsmd-launcher'
        if ($parent -eq $env:LOCALAPPDATA -and (Test-RedirectedPath $folder $parent)) { continue }
        # Why: Windows deletes an empty folder only, so a file that is not ours stays with its folder.
        try { [System.IO.Directory]::Delete($folder) } catch { }
    }
}

<#
Why: The text of Windows ends with the full stop of its language, and the message goes on after it.
@purity pure
#>
function Get-Reason($ErrorRecord) {
    return ($ErrorRecord.Exception.GetBaseException().Message -replace '\s+', ' ').Trim().TrimEnd('.', [char]0x3002)
}

<#
Spec: FR-L79.
@purity semi-pure-mutable
#>
function Test-NetworkPath([string]$Path) {
    if ($Path -notmatch '\A[A-Z]:\\') { return $true }
    return [System.IO.DriveInfo]::new($Path.Substring(0, 3)).DriveType -eq 'Network'
}

<#
Spec: FR-L79.
Summary: The function shall tell whether another person can change the file or the folder, also when Windows does not tell.
@purity semi-pure-mutable
#>
function Test-OpenToOthers([string]$Path) {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    try { $user = $identity.User.Value } finally { $identity.Dispose() }
    $kind = if (Test-Path -LiteralPath $Path -PathType Container) { 'DirectorySecurity' } else { 'FileSecurity' }
    # Why: Get-Acl is missing when a PowerShell 7 program starts Windows PowerShell with its own module path.
    try { $access = New-Object "System.Security.AccessControl.$kind" $Path, 'Access, Owner' } catch { return $true }
    $sidType = [System.Security.Principal.SecurityIdentifier]
    $holders = @($access.GetOwner($sidType)) + @($access.GetAccessRules($true, $true, $sidType) | Where-Object {
        $_.AccessControlType -eq 'Allow' -and -not ($_.PropagationFlags -band 'InheritOnly') -and ([int]$_.FileSystemRights -band $ChangeRights)
    } | ForEach-Object { $_.IdentityReference })
    foreach ($holder in $holders) {
        if ($holder.Value -eq $user -or $holder.Value -match $TrustedSids) { continue }
        # Why: Nobody can sign in with a right that belongs to no account. A former Windows and some tools leave such rights in ordinary folders. In a network place the right can belong to an account of the other PC.
        try { [void]$holder.Translate([System.Security.Principal.NTAccount]) }
        catch { if ($_.Exception.GetBaseException() -is [System.Security.Principal.IdentityNotMappedException] -and -not (Test-NetworkPath $Path)) { continue } }
        return $true
    }
    return $false
}

<#
Spec: 5.3.
Why: A reparse point can be a cloud placeholder, so use the name-surrogate bit as PathLinks does.
@purity non-pure
#>
function Read-PathRedirect([string]$Path) {
    if (-not ('Grsmd.LaunchPath' -as [type])) {
        Add-Type -Namespace Grsmd -Name LaunchPath -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
private struct FoundFile
{
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime, LastAccessTime, LastWriteTime;
    public uint SizeHigh, SizeLow, ReparseTag, Reserved;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string ShortName;
}

/// @purity non-pure
[DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
private static extern IntPtr FindFirstFile(string path, out FoundFile found);

/// @purity non-pure
[DllImport("kernel32.dll")]
private static extern bool FindClose(IntPtr search);

/// @purity non-pure
public static bool ReadRedirect(string path)
{
    FoundFile found;
    IntPtr search = FindFirstFile(path, out found);
    if (search == new IntPtr(-1))
        throw new System.IO.IOException("Cannot read the reparse tag: " + path);
    try { return (found.Attributes & 0x400) != 0 && (found.ReparseTag & 0x20000000) != 0; }
    finally { FindClose(search); }
}
'@
    }
    $devicePath = if ($Path.StartsWith('\\')) { '\\?\UNC\' + $Path.Substring(2) } else { '\\?\' + $Path }
    return [Grsmd.LaunchPath]::ReadRedirect($devicePath)
}

<#
Spec: 5.3.
Summary: The function shall tell whether the path, or a folder on the way from the top folder (the drive without one), stands for another place.
@purity non-pure
#>
function Test-RedirectedPath([string]$Path, [string]$TopFolder) {
    $root = if ($TopFolder) { $TopFolder } else { [IO.Path]::GetPathRoot($Path) }
    for ($part = $Path; $part.Length -gt $root.Length; $part = [IO.Path]::GetDirectoryName($part)) {
        try {
            $item = Get-Item -LiteralPath $part -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                # Why: Windows PowerShell needs a compiler to load the tag query, and a plan starts no process.
                if ($Plan -or (Read-PathRedirect $part)) { return $true }
            }
        } catch [System.Management.Automation.ItemNotFoundException] {
            continue
        } catch {
            Write-Verbose "Could not check the launch path ${part}: $(Get-Reason $_)"
            return $true
        }
    }
    return $false
}

<#
Spec: FR-L81 and FR-L83.
@purity non-pure
#>
function Test-LocalLaunchPath([string]$Path) {
    if ($Path -notmatch '\A[A-Z]:\\[^:*?"<>|/]+\z') { return $false }
    try {
        if ([IO.Path]::GetFullPath($Path) -ine $Path) { return $false }
        $drive = [IO.DriveInfo]::new($Path.Substring(0, 3))
        if ($drive.DriveType -notin 'Fixed', 'Removable', 'Ram') { return $false }
        foreach ($part in $Path.Substring(3).Split('\')) {
            if ($part.EndsWith('.') -or $part.EndsWith(' ')) { return $false }
        }
        return -not (Test-RedirectedPath $Path)
    } catch {
        return $false
    }
}

<#
Spec: FR-L79 and FR-L83.
@purity semi-pure-mutable
#>
function Assert-LaunchRights([string]$Path) {
    if (Test-OpenToOthers $Path) { throw "the launch path is not safe: $Path" }
}

<#
Spec: FR-L81 and FR-L83.
@purity non-pure
#>
function Test-OpenWithPaths([string]$ProgramPath, [string]$OpenerPath, [string]$GrsmdFile) {
    return (Test-LocalLaunchPath $GrsmdFile) -and
        (Test-LocalLaunchPath $ProgramPath) -and
        (Test-LocalLaunchPath $OpenerPath)
}

<#
Spec: FR-L71.
Summary: The function shall run the check of the program, and throw the reason when the program cannot do its work on this PC.
@purity non-pure
#>
function Assert-ProgramWorks([string]$ProgramPath) {
    $start = New-Object System.Diagnostics.ProcessStartInfo $ProgramPath, '-SelfCheck'
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardError = $true
    $check = [System.Diagnostics.Process]::Start($start)
    try {
        if (-not $check.WaitForExit($CheckTimeoutMs)) {
            $check.Kill()
            throw 'the program did not end its check'
        }
        if ($check.ExitCode -ne 0) {
            $told = $check.StandardError.ReadToEnd().Trim() -replace '\AGrsmd: ', ''
            if ($told) { throw $told }
            throw 'the program did not pass its check'
        }
    } finally {
        $check.Dispose()
    }
}

<#
Spec: 5.3 and FR-L59.
@purity non-pure
#>
function Build-Program([string]$SourceFolder, [string]$ProgramPath) {
    $compiler = Find-FrameworkCompiler
    $framework = [System.IO.Path]::GetDirectoryName($compiler)
    $folder = [System.IO.Path]::GetDirectoryName($ProgramPath)
    $stage = Join-Path $folder ".grsmd-build-$([Guid]::NewGuid().ToString('N')).exe"
    New-Item -Path $folder -ItemType Directory -Force | Out-Null
    $sources = @()
    try {
        # Consistency: The open files keep other writers out from the fingerprint to the end of the compiler.
        foreach ($name in $ProgramSources) {
            $sources += [System.IO.File]::Open((Join-Path $SourceFolder $name), 'Open', 'Read', 'Read')
        }
        if ((Get-ProgramPath $SourceFolder) -cne $ProgramPath) { throw 'the source of the program changed' }
        $options = '/nologo', '/noconfig', '/nostdlib+', '/target:winexe', '/optimize+', '/debug-', '/warn:4', '/platform:anycpu',
            "/win32icon:$($sources[1].Name)"
        $references = foreach ($assembly in 'mscorlib.dll', 'System.dll', 'System.Core.dll') {
            '/reference:' + (Join-Path $framework $assembly)
        }
        & $compiler @options @references "/out:$stage" $sources[0].Name 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'the C# compiler failed' }
        Assert-LaunchRights $stage
        Assert-ProgramWorks $stage
        [System.IO.File]::Delete($ProgramPath)
        [System.IO.File]::Move($stage, $ProgramPath)
    } finally {
        foreach ($source in $sources) { $source.Dispose() }
        # Why: The scan of a new program can hold it for a moment, and a later run deletes what stays.
        try { [System.IO.File]::Delete($stage) } catch { }
    }
}

<#
Spec: FR-L41 and 5.4.
@purity pure
#>
function Get-ProgramPathProblem([string]$ProgramPath) {
    # Why: Windows replaces %1 and the like anywhere in the command.
    if ($ProgramPath.Contains('%')) { return "the path of the program has a % sign: $ProgramPath" }
    return $null
}

<#
Spec: FR-L59, FR-L61, FR-L62 and FR-L71.
Summary: The function shall return the path of a program that works, or $null, with the line that tells the user how it went.
@purity non-pure
#>
function Initialize-Program([string]$SourceFolder) {
    $result = [pscustomobject]@{ Path = $null; Line = $null; IsFailure = $false }
    try {
        $path = Get-ProgramPath $SourceFolder
        if (-not $path) { return $result }
        if (Test-Elevated) { throw 'this window has administrator rights' }
        $pathProblem = Get-ProgramPathProblem $path
        if ($pathProblem) { throw $pathProblem }
        if (-not (Test-InstalledProgram $path)) {
            if (-not (Test-Terminal)) { return $result }
            if (-not (Read-Consent ([System.IO.Path]::GetDirectoryName($path)))) {
                $result.Line = 'Not built. PowerShell opens .md files, and Save will ask where to save, as before.'
                return $result
            }
            Build-Program $SourceFolder $path
        }
        $result.Path = $path
        $result.Line = 'Ready: GRSMD opens .md files with the new program and saves without a dialog.'
    } catch {
        $result.IsFailure = $true
        $result.Line = "Could not prepare the program: $(Get-Reason $_). PowerShell opens .md files, and Save will ask where to save."
    }
    return $result
}

<#
Spec: FR-L71.
Why: Open-Grsmd.ps1 uses a program by its name alone.
@purity non-pure
#>
function Test-InstalledProgram([string]$ProgramPath) {
    if (-not (Test-Path -LiteralPath $ProgramPath -PathType Leaf)) { return $false }
    try {
        Assert-LaunchRights $ProgramPath
        Assert-ProgramWorks $ProgramPath
        return $true
    } catch {
        try { [System.IO.File]::Delete($ProgramPath) }
        catch {
            # Why: A tab can still use the program. The tab goes on under the name of a stage, and a later run deletes the file.
            $stage = ".grsmd-build-$([Guid]::NewGuid().ToString('N')).exe"
            [System.IO.File]::Move($ProgramPath, (Join-Path ([System.IO.Path]::GetDirectoryName($ProgramPath)) $stage))
        }
        return $false
    }
}

<#
Why: The registration runs the program, and any program of the user can replace a file in its folder.
@purity semi-pure-mutable
#>
function Test-Elevated {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try {
        return ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } finally {
        $identity.Dispose()
    }
}

<#
Why: Explorer can briefly hold the opener while a launch is forwarded.
@purity non-pure
#>
function Install-OpenerFile([string]$Source, [string]$Destination, $Backup, [switch]$InstallsFirstOpener) {
    foreach ($attempt in 1..5) {
        try {
            if ($InstallsFirstOpener) {
                [System.IO.File]::Move($Source, $Destination)
            } else {
                [System.IO.File]::Replace($Source, $Destination, $Backup)
            }
            return
        } catch {
            $code = $_.Exception.GetBaseException().HResult -band 0xffff
            if ($attempt -eq 5 -or $code -notin 32, 33) { throw }
            [Threading.Thread]::Sleep(100)
        }
    }
}

<#
Spec: FR-L59, FR-L81 and FR-L86.
@purity non-pure
#>
function Publish-Opener([string]$ProgramPath, [string]$OpenerPath, [string]$GrsmdFile) {
    $folder = [IO.Path]::GetDirectoryName($OpenerPath)
    Assert-LaunchRights $folder
    $programBytes = [Convert]::ToBase64String([IO.File]::ReadAllBytes($ProgramPath))
    $hasOpener = [IO.File]::Exists($OpenerPath)
    if ($hasOpener) {
        Assert-LaunchRights $OpenerPath
        if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($OpenerPath)) -ceq $programBytes) {
            Assert-ProgramWorks $OpenerPath
            Set-RegistryValue (Get-OpenWithValue $ProgramPath $GrsmdFile)
            return
        }
    }

    $stage = Join-Path $folder ".grsmd-build-$([Guid]::NewGuid().ToString('N')).exe"
    $backup = Join-Path $folder ".grsmd-build-$([Guid]::NewGuid().ToString('N')).exe"
    $isOpenerInstalled = $false
    try {
        [IO.File]::Copy($ProgramPath, $stage)
        Assert-LaunchRights $stage
        if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($stage)) -cne $programBytes) {
            throw 'the Open with copy differs from the checked program'
        }
        Assert-ProgramWorks $stage

        Install-OpenerFile $stage $OpenerPath $backup -InstallsFirstOpener:(-not $hasOpener)
        $isOpenerInstalled = $true
        Set-RegistryValue (Get-OpenWithValue $ProgramPath $GrsmdFile)
    } catch {
        if ([IO.File]::Exists($backup)) {
            Install-OpenerFile $backup $OpenerPath ([System.Management.Automation.Language.NullString]::Value)
        } elseif ($isOpenerInstalled -and -not $hasOpener) {
            [IO.File]::Delete($OpenerPath)
        }
        throw
    } finally {
        # Why: An antivirus scan can keep a stage locked until the next sweep.
        try { [IO.File]::Delete($stage) } catch { }
    }
    try { [IO.File]::Delete($backup) } catch { } # Why: The next sweep can delete a backup still in use.
}

<#
Spec: FR-L81 and FR-L84.
@purity pure
#>
function Get-OpenWithValue([string]$ProgramPath, [string]$GrsmdFile) {
    $fingerprint = [IO.Path]::GetFileNameWithoutExtension($ProgramPath).Substring('grsmd-'.Length)
    New-RegistryValue $AppKey $OpenWithValue.Name "$fingerprint|$GrsmdFile"
}

<#
Spec: FR-L83 and FR-L87.
@purity semi-pure-mutable
#>
function Read-RegistryValue($Value, [switch]$RequiresString) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(($Value.Key -replace '\A\w+:\\', ''))
    if (-not $key) { return $null }
    try {
        if ($Value.Name -notin $key.GetValueNames()) { return $null }
        if ($RequiresString -and $key.GetValueKind($Value.Name) -ne [Microsoft.Win32.RegistryValueKind]::String) { return $null }
        return ,($key.GetValue($Value.Name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames))
    } finally {
        $key.Dispose()
    }
}

<#
Spec: FR-L86.
@purity pure
#>
function Get-PairedProgramPath([string]$OpenerPath, [string]$Location) {
    if (-not $OpenerPath -or $Location -cnotmatch '\A[0-9a-f]{64}\|[^|]+\z') { return $null }
    return [IO.Path]::Combine([IO.Path]::GetDirectoryName($OpenerPath), "grsmd-$($Location.Substring(0, 64)).exe")
}

<#
Spec: FR-L42 and FR-L87.
@purity semi-pure-mutable
#>
function Read-OwnedExplorerCommand([string]$OpenerPath) {
    if (-not $OpenerPath) { return $null }
    $value = New-RegistryValue $ExplorerCommandKey '' ''
    $command = Read-RegistryValue $value -RequiresString
    $executable = [regex]::Escape($OpenerPath)
    $name = '"' + $executable + '"'
    if ($OpenerPath -notmatch '\s') { $name = "(?:$name|$executable)" }
    if ($command -match ('\A\s*' + $name + '(?:[ \t]+(?:"%[1L]"|%[1L]))?\s*\z')) { return $value }
    return $null
}

<#
Spec: FR-L42 and FR-L87.
@purity non-pure
#>
function Remove-EmptyRegistryKey([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $key = Get-Item -LiteralPath $Path
    try { $isEmpty = $key.SubKeyCount -eq 0 -and $key.ValueCount -eq 0 }
    finally { $key.Dispose() }
    if ($isEmpty) { Remove-Item -LiteralPath $Path -Confirm:$false }
}

<#
Spec: FR-L42 and FR-L87.
@purity non-pure
#>
function Remove-OwnedExplorerCommand([string]$OpenerPath) {
    $command = Read-OwnedExplorerCommand $OpenerPath
    if (-not $command) { return }
    Remove-RegistryValue $command
    $key = $command.Key
    foreach ($part in 'command', 'open', 'shell', 'GRSMD.exe') {
        Remove-EmptyRegistryKey $key
        $key = Split-Path -LiteralPath $key
    }
}

<#
Spec: 5.3.
@purity pure
#>
function Get-ProgramValues([string]$ProgramPath, [string]$GrsmdFile) {
    Get-OwnValues (New-ProgramCommand $ProgramPath $GrsmdFile)
    Get-IconValues "$ProgramPath,0"
}

<#
Spec: 5.3.
@purity semi-pure-mutable
#>
function Get-ScriptValues([string]$LauncherPath, [string]$IconPath) {
    Get-OwnValues (New-ScriptCommand (Join-Path $env:SystemRoot 'System32') $LauncherPath)
    if (Test-Path -LiteralPath $IconPath -PathType Leaf) { Get-IconValues $IconPath }
}

<#
Summary: The function shall return the icon values that a registration without an icon takes away, because an earlier one can have set them.
@purity pure
#>
function Get-StaleValues($Values) {
    foreach ($icon in Get-IconValues '') {
        $given = @($Values | Where-Object { $_.Key -eq $icon.Key -and $_.Name -eq $icon.Name })
        if ($given.Count -eq 0) { $icon }
    }
}

<#
Spec: FR-L41.
@purity pure
#>
function Format-Setting($Value) {
    return "Set  $($Value.Key) [$($Value.Name)] = $($Value.Text)"
}

<#
Spec: FR-L41.
@purity non-pure
#>
function Write-RegistrationPlan([string]$ProgramPath, [string]$OpenerPath, [string]$GrsmdFile, $ProgramValues, $ScriptValues, $SharedValues) {
    $previous = Read-RegistryValue $OpenWithValue -RequiresString
    $pairedProgram = Get-PairedProgramPath $OpenerPath $previous
    $canPublishOpener = $ProgramPath -and (Test-OpenWithPaths $ProgramPath $OpenerPath $GrsmdFile)
    if ($ProgramPath -and -not (Test-Path -LiteralPath $ProgramPath -PathType Leaf)) {
        Write-Output "Ask, then build  $ProgramPath"
    }
    if ($canPublishOpener) {
        Write-Output "Keep an identical checked opener or stage and check a copy for  $OpenerPath"
        Write-Output 'Use .grsmd-build-<32 hex>.exe names for the opener stage and backup.'
        Write-Output 'Replace an installed opener with a backup, then publish OpenWithLaunch.'
    }

    $values = if ($ProgramPath) { $ProgramValues } else { $ScriptValues }
    $settings = @(@($values) + $SharedValues | ForEach-Object { Format-Setting $_ })
    Write-Output $settings
    foreach ($value in Get-StaleValues $values) { Write-Output "Delete the value  $($value.Key) [$($value.Name)]" }
    if ($canPublishOpener) {
        Format-Setting (Get-OpenWithValue $ProgramPath $GrsmdFile)
        Write-Output 'Delete the opener backup after publishing OpenWithLaunch.'
    }
    if ($ProgramPath) {
        $keptPair = if (-not $canPublishOpener) { $pairedProgram }
        foreach ($old in Get-BuiltFiles $ProgramPath $keptPair -KeepsStages:(-not $canPublishOpener)) {
            Write-Output "Delete the program  $($old.FullName)"
        }
        foreach ($value in $ScriptValues) {
            $setting = Format-Setting $value
            if ($settings -cnotcontains $setting) { Write-Output "Without the program: $setting" }
        }
        foreach ($value in Get-StaleValues $ScriptValues) { Write-Output "Without the program: Delete the value  $($value.Key) [$($value.Name)]" }
    }
    if ($canPublishOpener) { Write-Output 'If opener publication fails, restore the opener backup and keep the Markdown registration.' }
    if ([IO.File]::Exists($pairedProgram) -and [IO.File]::Exists($OpenerPath)) {
        Write-Output "Without a new opener: Keep  $pairedProgram and $OpenerPath and $AppKey [$($OpenWithValue.Name)] = $previous"
    } else {
        Write-Output "Without a new opener: Leave the opener and $AppKey [$($OpenWithValue.Name)] unchanged."
    }
}

<#
Spec: FR-L41.
@purity non-pure
#>
function Write-RemovalPlan($OwnKeys, $SharedValues, [string]$OpenerPath) {
    foreach ($key in $OwnKeys) { Write-Output "Delete the key    $key" }
    foreach ($value in @($OpenWithValue) + $SharedValues) { Write-Output "Delete the value  $($value.Key) [$($value.Name)]" }
    Write-Output "Delete if empty   $AppKey"
    $command = Read-OwnedExplorerCommand $OpenerPath
    if ($command) {
        Write-Output "Delete the value  $($command.Key) []"
        Write-Output 'Delete its empty parents up to Applications\GRSMD.exe.'
    }
    foreach ($program in Get-BuiltFiles) { Write-Output "Delete the program  $($program.FullName)" }
    foreach ($report in Get-LeftReports) { Write-Output "Delete the report  $($report.FullName)" }
    foreach ($copy in Get-LeftCopies) { Write-Output "Delete the temporary copy  $($copy.FullName)" }
}

<#
Spec: FR-L39, FR-L42 and FR-L59.
@purity non-pure
#>
function Enter-RegistrationTurn {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    try { $sid = $identity.User.Value } finally { $identity.Dispose() }
    $turn = [System.Threading.Mutex]::new($false, "Global\grsmd-registration-$sid")
    try {
        try { [void]$turn.WaitOne() } catch [System.Threading.AbandonedMutexException] {
            # Why: Windows has already handed this run the turn.
        }
        return $turn
    } catch {
        $turn.Dispose()
        throw
    }
}

$launcherPath = Join-Path $PSScriptRoot 'Open-Grsmd.ps1'
$grsmdFile = Join-Path $PSScriptRoot 'GRSMD.html'
$ownKeys = "$ClassesKey\$ProgId", "$AppKey\Capabilities"
$sharedValues = @(Get-SharedValues)
$scriptValues = @(Get-ScriptValues $launcherPath (Join-Path $PSScriptRoot 'grsmd.ico'))
$openerPath = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'grsmd-launcher\GRSMD.exe' }

if (-not $Remove) {
    foreach ($needed in $launcherPath, $grsmdFile) {
        if (-not (Test-Path -LiteralPath $needed -PathType Leaf)) {
            Stop-Registration "File not found: $needed. Put Register-Grsmd.ps1, Open-Grsmd.ps1 and GRSMD.html in one folder, then try again."
        }
    }
    # Windows replaces %1 and the like anywhere in the command.
    if ($launcherPath.Contains('%')) { Stop-Registration "The path of the folder has a % sign: $PSScriptRoot. Copy the files to another folder, then try again." }
    # Why: A double-click runs these files with the rights of the user.
    $ownFiles = 'Register-Grsmd.ps1', 'Open-Grsmd.ps1', 'GRSMD.html' + $ProgramSources | ForEach-Object { Join-Path $PSScriptRoot $_ } | Where-Object { Test-Path -LiteralPath $_ }
    if (@(@($PSScriptRoot) + $ownFiles | Where-Object { Test-OpenToOthers $_ }).Count -gt 0) {
        Stop-Registration "Other people may be able to change the files in $PSScriptRoot. Copy the folder into your user folder, then run the script there."
    }
}

if ($Plan) {
    if ($Remove) {
        Write-RemovalPlan $ownKeys $sharedValues $openerPath
    } else {
        $plannedPath = if (-not (Test-Elevated)) {
            $path = Get-ProgramPath $PSScriptRoot
            if ($path -and -not (Get-ProgramPathProblem $path)) { $path }
        }
        if ($plannedPath -and -not (Test-Path -LiteralPath $plannedPath -PathType Leaf)) {
            try { $null = Find-FrameworkCompiler }
            catch { $plannedPath = $null }
        }
        Write-RegistrationPlan $plannedPath $openerPath $grsmdFile @(Get-ProgramValues $plannedPath $grsmdFile) $scriptValues $sharedValues
        Write-Output "Open  $SettingsPage"
    }
    Write-Output 'Nothing was changed. To make the changes, run the command without -Plan.'
    exit 0
}

if (-not $Remove) { Read-PageOnce $grsmdFile }
try {
    $registrationTurn = Enter-RegistrationTurn
} catch {
    Stop-Registration "Could not change the settings of your Windows account: $(Get-Reason $_). Run the command again."
}

try {
    if ($Remove) {
        try {
            foreach ($value in @($OpenWithValue) + $sharedValues) { Remove-RegistryValue $value }
            foreach ($key in $ownKeys) {
                if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse }
            }
            Remove-EmptyRegistryKey $AppKey
            Remove-OwnedExplorerCommand $openerPath
        } catch {
            Stop-Registration "Could not change the settings of your Windows account: $(Get-Reason $_). Run the command again."
        }
        Send-AssociationChange
        Remove-MadeFiles
    } else {
        $program = Initialize-Program $PSScriptRoot
        $ownValues = if ($program.Path) { @(Get-ProgramValues $program.Path $grsmdFile) } else { $scriptValues }
        try {
            foreach ($value in @($ownValues) + $sharedValues) { Set-RegistryValue $value }
            foreach ($value in Get-StaleValues $ownValues) { Remove-RegistryValue $value }
        } catch {
            Stop-Registration "Could not change the settings of your Windows account: $(Get-Reason $_). Run the command again."
        }

        $isOpenerPublished = $false
        try {
            if ($program.Path -and (Test-OpenWithPaths $program.Path $openerPath $grsmdFile)) {
                Publish-Opener $program.Path $openerPath $grsmdFile
                $isOpenerPublished = $true
            }
        } catch {
            Write-Verbose "Could not publish the Open with installation: $(Get-Reason $_)"
        }
        Send-AssociationChange

        $hasPreviousOpenWith = $false
        try {
            $pairedProgram = Get-PairedProgramPath $openerPath (Read-RegistryValue $OpenWithValue -RequiresString)
            $hasPreviousOpenWith = [IO.File]::Exists($pairedProgram) -and [IO.File]::Exists($openerPath)
            if ($program.Path) {
                # Why: A backup can be the only copy of the earlier opener after a failed restoration.
                foreach ($old in Get-BuiltFiles $program.Path $pairedProgram -KeepsStages:(-not $isOpenerPublished)) {
                    try { [System.IO.File]::Delete($old.FullName) } catch { } # Why: An open document still uses it, and the next run tries again.
                }
            }
        } catch {
            Write-Verbose "Could not check or clean up the Open with installation: $(Get-Reason $_)"
        }
    }
} finally {
    try { $registrationTurn.ReleaseMutex() } finally { $registrationTurn.Dispose() }
}

if ($Remove) {
    Write-Output 'Windows no longer offers GRSMD for .md and .markdown files. To add GRSMD again, run the script without -Remove.'
    Write-Output 'Windows may remember file types you chose yourself. Choose another app for them in Windows Settings.'
    exit 0
}
Write-Output 'Windows now offers GRSMD for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.'
if ($program.IsFailure) { Write-Warning $program.Line }
elseif ($program.Line) { Write-Output $program.Line }
if ($isOpenerPublished) { Write-Output "For other file types, choose $openerPath in Open with, then choose Always." }
elseif ($hasPreviousOpenWith) { Write-Output 'Open with still uses the previous installation of GRSMD.' }
try {
    Start-Process $SettingsPage
} catch {
    Write-Warning "Could not open the Windows Settings: $(Get-Reason $_). Open them yourself, and choose GRSMD for .md under Default apps."
}
