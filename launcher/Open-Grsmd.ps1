<#
.SYNOPSIS
Opens a file in GRSMD (GR Simple Markdown), the copy of GRSMD that you keep on this PC.

.DESCRIPTION
Open-Grsmd.ps1 writes a temporary copy of GRSMD.html that carries the file,
opens the copy in a browser, and deletes the copy after a short wait.
When the GRSMD program (built from Grsmd.cs on this PC) is there, the script
hands the file over to it and ends at once.
GRSMD opens the file as if you had dropped it on the page: a .md file is
rendered, another text file is shown in the code view, and a binary file is
refused.

Nothing is sent over the network. The program talks to the page inside this
PC only (127.0.0.1). The file goes into the temporary copy
only, in the folder "grsmd-launcher" of your temporary folder
(%TEMP%\grsmd-launcher), outside folders that a cloud service such as
OneDrive syncs. GRSMD reads it from the page and removes it from the page.
So that you can find that folder, the script keeps its full path in
grsmd-launcher-personal-help.md next to this script (nothing of the files
you open goes there).

GRSMD.html is a GRSMD build (the file of that name of a release). Put it
next to this script, or pass -GrsmdPath. An older build without the launch
slot is refused.

Saving: With the program, [Save] and Ctrl+S write to the opened file.
Without it, GRSMD has no handle to the file, so the first save asks where to
save (Chrome and Edge) or downloads (Firefox). Press [Save] in GRSMD: it
puts the full path of the file on the clipboard and opens the save dialog.
Paste the path as the file name with Ctrl+V and confirm the overwrite.
Later saves write to the same file. The script itself does not touch the
clipboard.

.PARAMETER Path
The file to open. A relative path is taken from the current directory.
Wildcards are not expanded. At most 5 MB (5,242,880 bytes).

.PARAMETER GrsmdPath
The GRSMD build to copy. Default: GRSMD.html in the folder of this script.

.PARAMETER Browser
Default (the program that opens .html files), Edge, Chrome or Firefox.
If GRSMD is the default, the script tries Edge, Chrome and Firefox in order.

.PARAMETER KeepSeconds
How long to wait before the temporary copy is deleted (default 30). When a
browser is started: 5 to 3600, so that the browser can read the copy first.
With -NoStart: 0 to 3600. The copy's name carries the time at which it may
be deleted; a copy left by a run whose window was closed is deleted by the
next run once that time has passed.

.PARAMETER NoStart
Write the temporary copy and print its path, but do not start a browser.
The copy is still deleted after -KeepSeconds. With the program, the script
returns as soon as it has printed the path and the waiting line.
-Browser is not checked.

.PARAMETER ErrorWindow
Show an error in a small window too. Register-Grsmd.ps1 uses it for the
double-click, which has no console window.

.EXAMPLE
.\Open-Grsmd.ps1 .\notes\plan.md

Opens plan.md in the browser that opens .html files.

.EXAMPLE
.\Open-Grsmd.ps1 C:\work\README.md -Browser Chrome -KeepSeconds 60

Opens README.md in Chrome and deletes the temporary copy after 60 seconds.
If you close the window before that, the copy stays in
%TEMP%\grsmd-launcher until a later run deletes it.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\you\AppData\Local\Programs\grsmd\Open-Grsmd.ps1"

A desktop shortcut: create a shortcut whose target is the line above (with
the folder of this script). Keep the files of GRSMD in a folder of your own,
which no other person can change. Drop a file on the shortcut's icon to open it in
GRSMD: Windows adds the file's path to the line.

.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\you\AppData\Local\Programs\grsmd\Register-Grsmd.ps1"

A double-click: run this line once, and choose GRSMD for .md files in the
Windows Settings. "Get-Help .\Register-Grsmd.ps1 -Full" tells the rest.

.NOTES
A script downloaded from the internet may be blocked by the execution
policy. Either run "Unblock-File .\Open-Grsmd.ps1" once, or start it with
"powershell.exe -ExecutionPolicy Bypass -File .\Open-Grsmd.ps1 <file>"
(this applies to that one run only). The script itself changes no setting.

Exit code: 0 when done, 1 on any error. The error is one line on the
standard error of the process, starting with "Open-Grsmd:"; a reason given
by Windows is in the language of Windows.

Specification: spec/grsmd_launcher_spec_en.md
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Path,

    [string]$GrsmdPath,

    [ValidateSet('Default', 'Edge', 'Chrome', 'Firefox')]
    [string]$Browser = 'Default',

    [ValidateRange(0, 3600)]
    [int]$KeepSeconds = 30,

    [switch]$NoStart,

    [switch]$ErrorWindow
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

# An error that no check below names ends the run in the same way: one line,
# and a window for a double-click (spec FR-L49).
trap { Stop-Launch "Could not open the file: $(Get-Reason $_). Try again." }

# The contract with the GRSMD build (spec 5.3, main spec INV-104).
$LaunchSlot = '<!--grsmd-launch-slot-->'
$LaunchBlockId = 'grsmd-launch-file'
$CopyPrefix = 'grsmd-launch-'
# A copy's name: the prefix, the UTC time at which it may be deleted, a
# random part (spec FR-L07, FR-L08).
$CopyTimeFormat = 'yyyyMMdd\THHmmss\Z'
$CopyNamePattern = '^' + [regex]::Escape($CopyPrefix) + '(\d{8}T\d{6}Z)-[0-9a-f]{32}\.html$'
# The browser reads the copy after Start-Process returns (spec FR-L11).
$MinBrowserKeepSeconds = 5
# GRSMD's own limit (main spec CON-08, CONFIG.fileDrop.maxBytes).
$MaxBytes = 5242880
$BrowserExe = @{ Edge = 'msedge.exe'; Chrome = 'chrome.exe'; Firefox = 'firefox.exe' }
# The note next to this script that keeps the temp folder's full path, so the
# user can find it (owner rulings PL-16 to PL-18; spec FR-L27, 5.3).
$PersonalHelpName = 'grsmd-launcher-personal-help.md'
# The files that the program is built from; their bytes give its name (spec 5.3).
$ProgramSources = 'Grsmd.cs', 'grsmd.ico'
# Why: The first read of a new GRSMD.html took up to 12 s on a busy PC, while the antivirus scanned it.
$ReportTimeoutMs = 30000
$ReportPollMs = 20

<#
.SYNOPSIS
Ends the run with one error line, a window with the same message when
-ErrorWindow asks for it, and exit code 1 (spec 5.2, FR-L38).
@purity non-pure
#>
function Stop-Launch([string]$Message) {
    [Console]::Error.WriteLine("Open-Grsmd: $Message")
    if ($ErrorWindow) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show($Message, 'GRSMD', 'OK', 'Error') | Out-Null
    }
    exit 1
}

<#
Why: The text of Windows ends with the full stop of its language, and the message goes on after it.
@purity pure
#>
function Get-Reason($ErrorRecord) {
    return ($ErrorRecord.Exception.GetBaseException().Message -replace '\s+', ' ').Trim().TrimEnd('.', [char]0x3002)
}

<#
.SYNOPSIS
The byte offset of the launch slot inside <head>, or -1.
@purity pure
#>
function Find-LaunchSlot([byte[]]$Html) {
    # ISO-8859-1 maps each byte to one char, so a char index is a byte index.
    $text = [System.Text.Encoding]::GetEncoding(28591).GetString($Html)
    $slot = $text.IndexOf($LaunchSlot, [System.StringComparison]::Ordinal)
    $headEnd = $text.IndexOf('</head>', [System.StringComparison]::OrdinalIgnoreCase)
    if ($slot -lt 0 -or $headEnd -lt 0 -or $slot -gt $headEnd) { return -1 }
    return $slot
}

<#
.SYNOPSIS
The launch block for a file: its leaf name, its full path (for GRSMD's
[Save], main spec INV-105), its last write time (the milliseconds since
1970-01-01 UTC, for the file information of GRSMD, main spec INV-104), the URL
of GRSMD.html (for GRSMD's [New Tab], main spec INV-125; left out when empty)
and its bytes. The name, the path, the URL and the bytes are in Base64 (spec
5.3).
@purity pure
#>
function New-LaunchBlock([string]$Name, [string]$FullPath, [long]$LastModified, [string]$GrsmdUrl, [byte[]]$Bytes) {
    $nameBase64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($Name))
    $pathBase64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($FullPath))
    $bytesBase64 = [Convert]::ToBase64String($Bytes)
    $urlAttribute = ''
    if ($GrsmdUrl) {
        $urlAttribute = " data-grsmd-url=`"$([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($GrsmdUrl)))`""
    }
    return "<script type=`"text/plain`" id=`"$LaunchBlockId`" data-name=`"$nameBase64`" data-path=`"$pathBase64`" data-last-modified=`"$LastModified`"$urlAttribute>$bytesBase64</script>"
}

<#
.SYNOPSIS
The file: URL of a full path, or an empty text for a path that has none
(\\wsl$\..., \\?\...) (spec FR-L33, FR-L34).
@purity pure
#>
function Get-FileUrl([string]$FullPath) {
    try { return ([Uri]$FullPath).AbsoluteUri } catch { return '' }
}

<#
@purity semi-pure-mutable
#>
function Read-RegistryValue([string]$Path, [string]$Name) {
    $key = Get-Item -LiteralPath $Path -ErrorAction Stop
    try {
        # Why: A one-element REG_MULTI_SZ must keep its registry value type.
        return ,($key.GetValue($Name))
    } finally {
        $key.Dispose()
    }
}

<#
Spec: FR-L16, FR-L88.
@purity non-pure
#>
function Get-BrowserPath([string]$ExeName, [switch]$ForHtmlFallback) {
    foreach ($root in 'HKCU:', 'HKLM:') {
        $key = "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$ExeName"
        try {
            if (-not (Test-Path -LiteralPath $key)) { continue }
            $value = Read-RegistryValue $key ''
            if ($ForHtmlFallback -and $value -isnot [string]) { continue }
            if ($value) {
                $exe = ([string]$value).Trim('"')
                if ($ForHtmlFallback -and (Test-GrsmdExecutable $exe)) { continue }
                if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
            }
        } catch {
            if (-not $ForHtmlFallback) { throw }
            Write-Verbose "Skipping App Paths entry ${key}: $($_.FullyQualifiedErrorId)"
        }
    }
    return $null
}

<#
Spec: FR-L88.
@purity pure
#>
function Test-GrsmdExecutable([string]$Path) {
    return $Path -match '(?:\A|[\\/])(?:grsmd(?:-[0-9a-f]{64})?\.exe|Open-Grsmd\.ps1)\z'
}

<#
Spec: FR-L88.
@purity semi-pure-mutable
#>
function Test-GrsmdHtmlAssociation {
    try {
        $classesRoot = 'Registry::HKEY_CLASSES_ROOT'
        $progId = try {
            Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.html\UserChoice' 'ProgId'
        } catch [System.Management.Automation.ItemNotFoundException] {
            $null
        }
        if ($null -eq $progId) {
            $progId = Read-RegistryValue "$classesRoot\.html" ''
        }
        if ($progId -isnot [string] -or $progId -notmatch '\A(?:Applications\\[^\\/:]+\.exe|[^\\/:]+)\z') { return $false }

        $command = Read-RegistryValue "$classesRoot\$progId\shell\open\command" ''
        if ($command -isnot [string]) { return $false }
        $exe = [regex]::Match($command, '\A\s*(?:"(?<exe>[^"]+)"|(?<exe>[^"\s]+))(?=\s|\z)').Groups['exe'].Value
        if (Test-GrsmdExecutable $exe) { return $true }
        return $command -match '\A\s*"(?:[^"]*\\)?conhost\.exe"\s+--headless\s+"(?:[^"]*\\)?powershell\.exe"\s+-NoProfile\s+-ExecutionPolicy\s+Bypass\s+-File\s+"(?:[^"]*\\)?Open-Grsmd\.ps1"(?=\s|\z)'
    } catch {
        return $false
    }
}

<#
.SYNOPSIS
The file name of a copy that may be deleted at DeleteAt (UTC) (spec FR-L07).
@purity pure
#>
function New-CopyName([DateTime]$DeleteAt, [string]$RandomHex) {
    $stamp = $DeleteAt.ToString($CopyTimeFormat, [System.Globalization.CultureInfo]::InvariantCulture)
    return "$CopyPrefix$stamp-$RandomHex.html"
}

<#
.SYNOPSIS
The UTC time at which a copy may be deleted, read from its name; $null for
a name that is not a copy's (spec FR-L08).
@purity pure
#>
function Get-CopyDeleteTime([string]$Name) {
    $match = [regex]::Match($Name, $CopyNamePattern)
    if (-not $match.Success) { return $null }
    $styles = [System.Globalization.DateTimeStyles]::AssumeUniversal -bor [System.Globalization.DateTimeStyles]::AdjustToUniversal
    $time = [DateTime]::MinValue
    if (-not [DateTime]::TryParseExact($match.Groups[1].Value, $CopyTimeFormat, [System.Globalization.CultureInfo]::InvariantCulture, $styles, [ref]$time)) {
        return $null
    }
    return $time
}

<#
.SYNOPSIS
Deletes the copies in the temp folder whose delete time has passed (spec
FR-L08). The time is in each name, so a run with a short wait never deletes
the copy of another run that still waits.
@purity non-pure
#>
function Remove-OldCopies([string]$Folder) {
    if (-not (Test-Path -LiteralPath $Folder -PathType Container)) { return }
    $now = [DateTime]::UtcNow
    foreach ($old in Get-ChildItem -LiteralPath $Folder -Filter "$CopyPrefix*.html" -File) {
        $deleteAt = Get-CopyDeleteTime $old.Name
        if ($null -eq $deleteAt -or $deleteAt -gt $now) { continue }
        try {
            Remove-Item -LiteralPath $old.FullName -Force
            Write-Output "Deleted an old temporary copy: $($old.FullName)"
        } catch {
            Write-Warning "Could not delete an old temporary copy: $($old.FullName). GRSMD tries again the next time you open a file."
        }
    }
}

<#
.SYNOPSIS
The text of the personal help: the temp folder's full path, how to open it,
where the usage is. Nothing of the opened file (spec 5.3, PL-18).
@purity pure
#>
function New-PersonalHelp([string]$TempFolder) {
    return @(
        "Temporary folder of Open-Grsmd.ps1: ``$TempFolder``",
        '',
        'To open it, paste the path into the address bar of File Explorer.',
        '',
        'How to use the launcher: `Get-Help .\Open-Grsmd.ps1 -Full`',
        ''
    ) -join "`n"
}

<#
.SYNOPSIS
Writes the personal help next to this script, unless it already holds the
same text or a text that the launcher did not write; warns and goes on when
it cannot (spec FR-L27 to FR-L29).
@purity non-pure
#>
function Write-PersonalHelp([string]$HelpPath, [string]$Text) {
    try {
        $bytes = (New-Object System.Text.UTF8Encoding $false).GetBytes($Text)
        if (Test-Path -LiteralPath $HelpPath -PathType Leaf) {
            $old = [System.IO.File]::ReadAllBytes($HelpPath)
            if ([Convert]::ToBase64String($old) -eq [Convert]::ToBase64String($bytes)) { return }
            # Why: A file with this name can hold notes of the user, or be the opened document itself.
            $anyHelp = '\A' + [regex]::Escape((New-PersonalHelp '*')).Replace('\*', '(?<folder>[^\r\n]+)') + '\z'
            $help = [regex]::Match([System.Text.Encoding]::UTF8.GetString($old), $anyHelp)
            if (-not $help.Success) { return }
            $folder = $help.Groups['folder'].Value
            $isDrivePath = $folder -cmatch '\A[A-Za-z]:\\'
            $isSharePath = $folder.StartsWith('\\', [StringComparison]::Ordinal)
            if (-not $isDrivePath -and -not $isSharePath) { return }
            $rootLength = if ($isDrivePath) { 3 } else { 2 }
            $names = $folder.Substring($rootLength).Split([char]'\')
            if ($isSharePath -and $names.Length -lt 3) { return }
            if (-not [string]::Equals($names[-1], 'grsmd-launcher', [StringComparison]::Ordinal)) { return }
            $plainName = '\A[^\x00-\x1F<>:"/\\|?*]*[^\x00-\x1F<>:"/\\|?*. ]\z'
            $reservedName = '\A(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(COM|LPT)[0-9\u00B9\u00B2\u00B3]) *(\.|\z)'
            $options = [Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [Text.RegularExpressions.RegexOptions]::CultureInvariant
            foreach ($name in $names) {
                if ($name -cnotmatch $plainName -or [regex]::IsMatch($name, $reservedName, $options)) { return }
            }
        }
        [System.IO.File]::WriteAllBytes($HelpPath, $bytes)
    } catch {
        Write-Warning "Could not write ${HelpPath}: $(Get-Reason $_). Your file opens anyway."
    }
}

<#
.SYNOPSIS
Writes the build with the launch slot replaced by the block (spec FR-L07).
@purity non-pure
#>
function Write-LaunchCopy([string]$CopyPath, [byte[]]$Html, [int]$SlotAt, [string]$Block) {
    $blockBytes = [System.Text.Encoding]::ASCII.GetBytes($Block)
    $after = $SlotAt + $LaunchSlot.Length
    $stream = [System.IO.File]::Open($CopyPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
    try {
        $stream.Write($Html, 0, $SlotAt)
        $stream.Write($blockBytes, 0, $blockBytes.Length)
        $stream.Write($Html, $after, $Html.Length - $after)
    } finally {
        $stream.Dispose()
    }
}

<#
Spec: 5.3.
Why: Get-FileHash is missing when a PowerShell 7 program starts Windows PowerShell with its own module path.
@purity semi-pure-mutable
#>
function Get-ProgramPath([string]$SourceFolder) {
    if (-not $env:LOCALAPPDATA) { return $null }
    $sources = $ProgramSources | ForEach-Object { Join-Path $SourceFolder $_ }
    foreach ($source in $sources) {
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { return $null }
    }
    $content = New-Object System.IO.MemoryStream
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        foreach ($source in $sources) {
            $bytes = [System.IO.File]::ReadAllBytes($source)
            $content.Write($bytes, 0, $bytes.Length)
        }
        $fingerprint = [BitConverter]::ToString($sha256.ComputeHash($content.ToArray())).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha256.Dispose()
        $content.Dispose()
    }
    $program = Join-Path (Join-Path $env:LOCALAPPDATA 'grsmd-launcher') "grsmd-$fingerprint.exe"
    if (Test-Path -LiteralPath $program -PathType Leaf) { return $program }
    return $null
}

<#
Spec: FR-L68.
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
Why: Windows reads a backslash before a quotation mark as a part of the mark.
@purity pure
#>
function ConvertTo-Argument([string]$Text) {
    return '"' + ($Text -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

<#
Spec: FR-L70.
Summary: The function shall return the lines of the report, or $null while the report is missing or another program holds it.
@purity semi-pure-mutable
#>
function Read-Report([string]$ReportPath) {
    try {
        return , [System.IO.File]::ReadAllLines($ReportPath)
    } catch [System.IO.IOException], [System.UnauthorizedAccessException] {
        return $null
    }
}

<#
Spec: FR-L69.
Summary: The function shall start the program and return the lines of its report, or throw when no report comes in time.
@purity non-pure
#>
function Invoke-Program([string]$ProgramPath, [string]$TargetFile, [string]$GrsmdFile) {
    $reportId = [Guid]::NewGuid().ToString('N')
    $reportPath = Join-Path ([System.IO.Path]::GetTempPath()) "grsmd-report-$reportId.txt"
    $arguments = @('-Path', (ConvertTo-Argument $TargetFile), '-GrsmdPath', (ConvertTo-Argument $GrsmdFile),
        '-Browser', $Browser, '-KeepSeconds', $KeepSeconds, '-ReportId', $reportId)
    if ($NoStart) { $arguments += '-NoStart' }
    $lines = $null
    # Why: Windows closes the marker even when the waiting script is stopped.
    $activeReport = [System.Threading.Mutex]::new($false, "Global\grsmd-report-$reportId")
    try {
        $watch = [Diagnostics.Stopwatch]::StartNew()
        # Why: The shell starts the program without the output handles of this script, so a caller that waits for their end goes on.
        $program = Start-Process -FilePath $ProgramPath -ArgumentList $arguments -WorkingDirectory ([Environment]::SystemDirectory) -PassThru
        try {
            while ($null -eq $lines) {
                $isOver = $watch.ElapsedMilliseconds -gt $ReportTimeoutMs -or ($program.HasExited -and -not [System.IO.File]::Exists($reportPath))
                $lines = Read-Report $reportPath
                if ($null -eq $lines) {
                    if ($isOver) { throw 'the program did not answer' }
                    Start-Sleep -Milliseconds $ReportPollMs
                }
            }
            return $lines
        } finally {
            # Why: A program whose report did not arrive must not open the file beside this script.
            try {
                if ($null -eq $lines -and -not $program.HasExited) {
                    $program.Kill()
                    [void]$program.WaitForExit(1000)
                }
            } finally {
                $program.Dispose()
                # Why: A scanner can hold the report, and the file is open by then.
                try { [System.IO.File]::Delete($reportPath) } catch [System.IO.IOException], [System.UnauthorizedAccessException] { }
            }
        }
    } finally {
        $activeReport.Dispose()
    }
}

<#
Spec: 5.2.
@purity non-pure
#>
function Write-Report([string[]]$Lines) {
    foreach ($line in $Lines) {
        $kind, $text = $line -split ' ', 2
        switch ($kind) {
            'output' { Write-Output $text }
            'warning' { Write-Warning $text }
            'error' { Stop-Launch $text }
            default { throw "Unknown report line: $line" }
        }
    }
}

# Why: Windows drops a dot or a space at the end of a name, and the path then leads to another file.
if (-not $Path.StartsWith('\\?\') -and $Path -match '(\A|[\\/])[^\\/]*[^\\/.][^\\/]*\.([\\/]|\z)| \z') {
    Stop-Launch "Could not read ${Path}: a name in it ends with a dot or a space. Rename it, then try again."
}
$targetPath = $PSCmdlet.GetUnresolvedProviderPathFromPSPath($Path)
if ($GrsmdPath) {
    $grsmdFile = $PSCmdlet.GetUnresolvedProviderPathFromPSPath($GrsmdPath)
} else {
    $grsmdFile = Join-Path $PSScriptRoot 'GRSMD.html'
}
# The user's temporary folder, not the script's: a script kept under a synced
# folder (OneDrive) would send the copy to the cloud (owner ruling PL-14).
$tempFolder = Join-Path ([System.IO.Path]::GetTempPath()) 'grsmd-launcher'

# --- Handing over to the program, which checks, writes, starts and waits (spec FR-L66).

$report = $null
if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT -and -not (Test-Elevated)) {
    try {
        $programPath = Get-ProgramPath $PSScriptRoot
        if ($programPath) { $report = Invoke-Program $programPath $targetPath $grsmdFile }
    } catch {
        Write-Warning "Could not connect Save to the file: $(Get-Reason $_). Save will ask where to save."
    }
}
if ($report) {
    Write-Report $report
    Write-PersonalHelp (Join-Path $PSScriptRoot $PersonalHelpName) (New-PersonalHelp $tempFolder)
    return
}

# --- Checking: every input is read before anything is written (spec 4.4).

if (-not $NoStart -and $KeepSeconds -lt $MinBrowserKeepSeconds) {
    Stop-Launch "-KeepSeconds is too small. Give $MinBrowserKeepSeconds or more, or add -NoStart."
}

if (Test-Path -LiteralPath $targetPath -PathType Container) { Stop-Launch "This is a folder: $targetPath. Open a file in it." }
if (-not (Test-Path -LiteralPath $targetPath -PathType Leaf)) { Stop-Launch "File not found: $targetPath. Check the name and the folder." }
$targetItem = Get-Item -LiteralPath $targetPath -Force # Get-Item finds a hidden file with -Force only.
# Read before the bytes: a file written in between shows an older time, not a newer one.
$targetTime = [DateTimeOffset]::new($targetItem.LastWriteTimeUtc).ToUnixTimeMilliseconds()
if ($targetItem.Length -gt $MaxBytes) { Stop-Launch "The file is too large: $targetPath. GRSMD opens files up to 5 MB." }
try {
    $targetBytes = [System.IO.File]::ReadAllBytes($targetPath)
} catch {
    Stop-Launch "Could not read ${targetPath}: $(Get-Reason $_). Close other programs that use the file, then try again."
}

if (-not (Test-Path -LiteralPath $grsmdFile -PathType Leaf)) {
    Stop-Launch "GRSMD.html not found: $grsmdFile. Put it back, or run Register-Grsmd.ps1 again from its new folder."
}
try {
    $grsmdBytes = [System.IO.File]::ReadAllBytes($grsmdFile)
} catch {
    Stop-Launch "Could not read ${grsmdFile}: $(Get-Reason $_). Close other programs that use the file, then try again."
}
$slotAt = Find-LaunchSlot $grsmdBytes
if ($slotAt -lt 0) { Stop-Launch "This GRSMD.html is too old: $grsmdFile. Download the newest one." }

$browserExePath = $null
if (-not $NoStart -and $Browser -ne 'Default') {
    $browserExePath = Get-BrowserPath $BrowserExe[$Browser]
    if (-not $browserExePath) { Stop-Launch "$Browser was not found. Install it, or choose another browser with -Browser." }
} elseif (-not $NoStart -and ($null -ne (Get-CopyDeleteTime ([System.IO.Path]::GetFileName($targetPath))) -or (Test-GrsmdHtmlAssociation))) {
    # Why: The default action has handed a copy back when the copy is the target (spec FR-L89).
    foreach ($name in 'Edge', 'Chrome', 'Firefox') {
        $browserExePath = Get-BrowserPath $BrowserExe[$name] -ForHtmlFallback
        if ($browserExePath) { break }
    }
    if (-not $browserExePath) {
        Stop-Launch 'Could not start the browser: GRSMD is the default app for HTML and Edge, Chrome and Firefox were not found. Choose a default browser in the Windows Settings, then try again.'
    }
}

# --- Writing, starting and waiting. The copy is deleted in "finally": after
# the wait, on an error, and on Ctrl+C. Only a closed window leaves it, for
# the next run's sweep.

Write-PersonalHelp (Join-Path $PSScriptRoot $PersonalHelpName) (New-PersonalHelp $tempFolder)

$copyPath = $null
$candidate = $null
try {
    try {
        Remove-OldCopies $tempFolder
        if (-not (Test-Path -LiteralPath $tempFolder -PathType Container)) {
            New-Item -ItemType Directory -Path $tempFolder | Out-Null
        }
        $deleteAt = [DateTime]::UtcNow.AddSeconds($KeepSeconds)
        $candidate = Join-Path $tempFolder (New-CopyName $deleteAt ([Guid]::NewGuid().ToString('N')))
        $block = New-LaunchBlock ([System.IO.Path]::GetFileName($targetPath)) $targetPath $targetTime (Get-FileUrl $grsmdFile) $targetBytes
        Write-LaunchCopy $candidate $grsmdBytes $slotAt $block
        $copyPath = $candidate
    } catch {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { $copyPath = $candidate }
        Stop-Launch "Could not write the temporary copy in ${tempFolder}: $(Get-Reason $_). Check the folder and the free space, then try again."
    }

    if ($NoStart) {
        Write-Output "Temporary copy: $copyPath"
    } else {
        try {
            if ($browserExePath) {
                Start-Process -FilePath $browserExePath -ArgumentList ('"' + ([Uri]$copyPath).AbsoluteUri + '"')
            } else {
                Start-Process -FilePath $copyPath
            }
        } catch {
            Stop-Launch "Could not start the browser: $(Get-Reason $_). Choose a default browser in the Windows Settings, then try again."
        }
        Write-Output "Opened in GRSMD: $targetPath"
        # The clipboard is left alone (owner ruling PL-22): GRSMD's [Save]
        # puts the path there when it is pressed (main spec INV-105).
        Write-Output 'To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.'
    }

    Write-Output "The temporary copy is deleted in $KeepSeconds s (Ctrl+C deletes it now)."
    Start-Sleep -Seconds $KeepSeconds
} finally {
    if ($copyPath -and (Test-Path -LiteralPath $copyPath)) {
        try {
            Remove-Item -LiteralPath $copyPath -Force
            # Straight to the console: after Ctrl+C the pipeline is stopped
            # and Write-Output would not show (owner request 2026-10-30).
            [Console]::Out.WriteLine("Deleted the temporary copy: $copyPath")
        } catch {
            Write-Warning "Could not delete the temporary copy: ${copyPath}. GRSMD tries again the next time you open a file."
        }
    }
}
