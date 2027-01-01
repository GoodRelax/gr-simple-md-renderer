**Version:** 20270101T000003Z
**Template:** ANMS v0.36
**Changelog:** [Current revision](#revision-20270101t000003z), [earlier revisions](grsmd_launcher_spec_changelog_en.md)

# GRSMD Launcher (Open-Grsmd.ps1 and Grsmd.cs) Specification

## Table of Contents

- [1. Foundation](#1-foundation)
- [2. Use Cases](#2-use-cases)
- [3. Requirements](#3-requirements)
- [4. Architecture](#4-architecture)
- [5. Specification](#5-specification)
- [6. Test](#6-test)
- [7. Design Principles Compliance](#7-design-principles-compliance)
- [Appendix](#appendix)

---

## 1. Foundation

### 1.1 Background

| ID | Text |
| --- | --- |
| BG-1 | GRSMD is a privacy-first Markdown viewer and editor in one HTML file. A user opens a document by dropping the document on the page or pasting the document's text. A user who works in a terminal, or who has the path of a file at hand, has no way to say "open this file in GRSMD". |

### 1.2 Purposes

| ID | Parent ID | Sentence |
| --- | --- | --- |
| PUR-1 | — | Let a user open a local file in the GRSMD on the PC from a terminal or a shortcut (provisional: OPI-1) |

### 1.3 Analysis

| ID | Text |
| --- | --- |
| AN-1 | GRSMD has no entry for a document from outside the page (no URL parameter, no `window.name`, no file argument) |
| AN-2 | Carrying a document into the browser must keep the document on the PC, out of browser storage, and within the CSP of CON-L3 (main spec CON-03, CON-11, CON-12, INV-20) |
| AN-3 | A page cannot read a local file by the file's path (the browser blocks `file:///` reads, and the CSP blocks `fetch`) |

### 1.4 Issues

| ID | Parent ID | Sentence |
| --- | --- | --- |
| ISS-1 | PUR-1 | How can a user carry a local file named by the path into the GRSMD on the PC while every privacy rule of GRSMD holds? (provisional: OPI-1) |

### 1.5 Challenges

| ID | Parent ID | Sentence |
| --- | --- | --- |
| CH-1 | ISS-1 | Give GRSMD an entry for a document from outside the page (provisional: OPI-1) |
| CH-2 | ISS-1 | Carry the document into the page while keeping every privacy rule of GRSMD (provisional: OPI-1) |
| CH-3 | ISS-1 | Get the bytes of a local file into the page without a read by path (provisional: OPI-1) |
| CH-4 | ISS-1 | Let the user save the edited document over the original file without a file handle (provisional: OPI-1) |

### 1.6 Goals

| ID | Parent ID | Sentence |
| --- | --- | --- |
| GL-1 | CH-1, CH-3 | One command opens a given file in the GRSMD that the user keeps on the PC: `Open-Grsmd.ps1 <file>`. |
| GL-2 | CH-1 | GRSMD opens the file exactly as GRSMD opens a dropped file (same size check, same file classes, same unsaved-change question). |
| GL-3 | CH-2 | The launcher and the save helper use no network outside the PC. The document stays out of browser storage, and a web page cannot push a document into GRSMD. |
| GL-4 | CH-4 | Saving the edited file back takes one press while the page is linked to the save helper, and few steps otherwise. |

### 1.7 Approach

The decisions of the launcher stay in 4.6 (ADR-L0 to ADR-L13), and 4.1 gives the overview of the approach. 1.7 holds only the decision on the machine-readable sources.

| ID | Text |
| --- | --- |
| APR-1 | The launcher code is one script (`launcher/Open-Grsmd.ps1`), one C# source for the program and the opener (`launcher/Grsmd.cs`) and one registration script (`launcher/Register-Grsmd.ps1`), and one reading of the launcher spec takes about 35,000 to 40,000 tokens (about 4 % of the window). The window of the AI in use holds about 1,000,000 tokens. The project keeps the glossary and the ID registry of the launcher spec in JSON (`spec/data/launcher-glossary.json`, `spec/data/launcher-id-registry.json`), and a tool makes the tables of 1.11 and A.4 from the JSON. The owner decided on JSON on 2026-12-22 (JGQA question LO4). |

### 1.8 Scope

**In scope**

| ID | Item |
| --- | --- |
| SC-L1 | `launcher/Open-Grsmd.ps1`: a script for Windows PowerShell 5.1 and PowerShell 7 on Windows |
| SC-L2 | The launch slot in the GRSMD build and the slot's build check |
| SC-L3 | The receiver's reading of the launch block (main spec INV-104) |
| SC-L4 | The script's built-in help (`Get-Help`), with examples for a terminal and a desktop shortcut (PL-12) |
| SC-L5 | Tests: Vitest (unit and script runs), one Playwright e2e (PL-11) |
| SC-L6 | `launcher/Register-Grsmd.ps1`: registration for a double-click on `.md` and `.markdown`, installation of the opener for manual selection in Open with, and removal (JGQA EX6 = a, owner ruling 2027-01-01) |
| SC-L7 | The pictures next to the target file (main spec INV-143) |
| SC-L8 | `launcher/Grsmd.cs`: source of the program that opens the target file and serves the page with local reading and writing, and of the opener that starts the program for a file chosen in Explorer (FR-L50 to FR-L78, FR-L80, FR-L82, FR-L83). The save helper is the serving side of the program |

**Out of scope**

| ID | Item | Reason |
| --- | --- | --- |
| OS-L1 | Withdrawn. See FR-L51. | - |
| OS-L2 | Explorer integration beyond the Markdown registration and manual Open with selection of SC-L6 (Send to, custom context-menu commands, or advertising further extensions) | PL-12, owner ruling 2027-01-01 |
| OS-L3 | GitHub Pages GRSMD | PL-1. Taking the page from the web would be a network request |
| OS-L4 | macOS and Linux | The launcher does not target PowerShell on those systems. The browser start is a Windows way |
| OS-L5 | Attaching the script to a GitHub Release | Not asked. A user takes the script from the repository |
| OS-L6 | Opening several files at once | One page holds one document (main spec OS-04) |
| OS-L7 | The launcher in GRSMD's own help ([?]) | PL-15: the launcher is an option outside GRSMD; the launcher's help is the script's own (`Get-Help`, FR-L14) and the README only. GRSMD's help has one [Save] line that does not name the launcher (PL-23, main spec INV-105 (7)) |

### 1.9 Constraints

| ID | Constraint |
| --- | --- |
| CON-L1 | The launcher sends nothing over a network. The save helper listens on `127.0.0.1` only, for the page of the copy (FR-L50). The scripts and the save helper use no web cmdlet or class (`Invoke-WebRequest`, `Invoke-RestMethod`, `Start-BitsTransfer`, `System.Net.WebClient`, `System.Net.Http.HttpClient`, `curl`, `wget`) |
| CON-L2 | Nothing of the document goes into browser storage (main spec CON-03, CON-13). The receiver removes the launch block from the page after the receiver reads the launch block |
| CON-L3 | The CSP of the build stays the same (main spec INV-20). The launcher adds only `http://127.0.0.1:<port>` to `connect-src` of the temporary copy. |
| CON-L4 | The scripts and the save helper source use English and ASCII for code, comments, messages and help (main spec CON-06). |
| CON-L5 | The scripts and the save helper write only the temporary copies (one for each opened file), the personal help, the report of FR-L69 in the user's temporary folder, the program and the opener in `%LOCALAPPDATA%\grsmd-launcher` (including staging files), the target file, and the `.tmp`, `.new` and `.old` files next to the target file (FR-L52). `Open-Grsmd.ps1` leaves the execution policy, settings and clipboard alone. The opener reads `OpenWithLaunch`. `Register-Grsmd.ps1` alone changes the registry, under `HKEY_CURRENT_USER` (FR-L40, FR-L87). |
| CON-L6 | No new dependency (npm or other). No `npx` in the tests or the tools |
| CON-L7 | The size limit is the one of GRSMD: the "Maximum Target Size" of the 5.1 Configuration table (main spec CON-08, `CONFIG.fileDrop.maxBytes`) |
| CON-L8 | The registration script shall build the save helper with the `csc.exe` of the .NET Framework 4.x that is a part of Windows, using the Windows folder that Windows reports independently of `WINDIR`. The scripts download nothing. The source uses C# 5 only. |

### 1.10 Limitations

| ID | Limitation | Effect | Way around |
| --- | --- | --- | --- |
| L-1 | While the page has no link, Ctrl+S cannot write to the original file. | Save asks where to save (Chrome, Edge) or downloads (Firefox), as after a drop in Firefox. | Press [Save], paste the path from the clipboard into the save dialog with Ctrl+V, and confirm the overwrite. In Firefox, paste the path if Firefox is configured to ask where to save. |
| L-2 | The temporary copy holds the document on disk until deletion. | The copy is due for deletion after `KeepSeconds`. When the launcher owns the copy, Ctrl+C deletes the copy and closing the window leaves the copy for a later sweep (FR-L08). | The user can open and empty `%TEMP%\grsmd-launcher` (PL-14). `Register-Grsmd.ps1 -Remove` deletes the copies too (FR-L42). |
| L-3 | The tab shows the temporary copy's address | After deletion, the browser's reload (F5) shows "file not found". GRSMD's Reload can still read the original while linked, and [New Tab] opens `GRSMD.html` (FR-G12). | Run the launcher again to reopen the document. |
| L-4 | The program ends after `KeepSeconds`, or 5 s after the last linked page has closed, whichever is later. | With the program, the launcher ends at once. Without the program, the launcher waits `KeepSeconds`. | `-KeepSeconds` sets the time. |
| L-5 | `GRSMD.html` must have the launch slot | The launcher refuses an older build (FR-L06) | Use a newer `GRSMD.html` |
| L-6 | [Save] replaces the clipboard's former content with the path (only while a launched document has neither a link nor a file handle) | Windows clipboard history (Win+V), when on, keeps the path | - |
| L-8 | [New Tab] opens the `GRSMD.html` of the launch, at the place of the launch | After the user moves or deletes `GRSMD.html`, [New Tab] shows "file not found" | Run the launcher again |
| L-7 | `grsmd-launcher-personal-help.md` holds the full path of the user's temp folder (the path has the user's name) | The file is personal; a copy of the launcher's folder shared with others would show the user's name | Ignored by git (`launcher/grsmd-launcher-personal-help.md`). The file holds nothing of the opened files |
| L-9 | A PC can refuse programs without a signature. | The launcher opens the file by the script, without a link. | Use the save dialog as before. |
| L-10 | The helper can end during a save, or Windows can stop a replacement halfway and the helper can fail to give the target name back. | The whole new content remains in `.grsmd-<32 hex>.new` and the content of before in `.grsmd-<32 hex>.old`, next to the target. Later launches leave both files in place (FR-L57). | GRSMD tells the name of the `.new` file if the helper can still answer. The user can open the `.new` or the `.old` file to recover the content. |
| L-11 | The script alone cannot read a path over 260 characters in Windows PowerShell 5.1. | Without the program, the launcher ends with an error for such a path. | Use the program, which reads such a path (FR-L67). |
| L-12 | Two PCs can save one file on a shared folder at the same moment. Windows gives no turn that holds for two PCs. | The later save finds the content of the other PC in the displaced file, puts the content back and answers 409 (FR-L72). For the few milliseconds of the exchange, a reader of the file can see the content of the refused save. | GRSMD asks before the next save, as for each changed file. |
| L-13 | Another program can write to the `.new` file, or to the target, in the moment between the last comparison and the end of the exchange. | The helper answers 409 and leaves the content in place, because the content can be the newest save of another program. The content of before stays in the `.old` file. | GRSMD asks before the next save. The user can open the `.old` file. |
| L-14 | The program opens no linked file in the folders of FR-L77, above the folder of the opened file, or behind a folder that is a link. | GRSMD asks for a folder as before (Chrome, Edge), or tells that the link cannot be opened (Firefox). | Move the documents into a separate folder, or open the linked file by a double-click. |
| L-15 | Windows can take minutes to give up a write to a share that does not answer. The program cannot stop a replacement that Windows has begun. | The page tells after 30 s that the save failed, and Windows can still finish the replacement later. The program stays until the replacement ends. A read that waits does not keep the program. | GRSMD keeps the text and asks where to save. The user can compare the file after the share is back. |
| L-16 | Windows can start the registered program or opener with administrator rights when the caller has those rights. | A direct program launch opens the file without a link (FR-L68). The browser starts with the same rights if the browser does not run yet. The opener refuses to forward a manual launch with administrator rights (FR-L83). | Open documents without administrator rights: from the Explorer or a normal terminal. |
| L-17 | Windows lets each program of the PC connect to a loopback port, and a browser asks the port before the browser hands the key over. | Another program or a page can find out that a program answers. The answer tells no name, no path and no content. Many connections at a time can delay a save or make the save fail. | GRSMD keeps the text and asks where to save. |
| L-18 | Another program of the PC can keep the turn of the saves of a file. | Each save of the file waits 10 s and then goes on without the turn, as on two PCs (L-12). | - |
| L-19 | A link can take the place of a folder in the moment between the look at the path and the opening of the file. A browser follows a folder that is a link when the browser loads a picture of a document. | The program compares the place of the opened file and refuses the file, but Windows has opened the file by then. | Keep the documents in a folder that only trusted people can change. |
| L-20 | The registration script checks access rights during registration for the source folder and files and for the installation paths of 5.3. | The script notices neither a later change of the rights nor the rights of the folders above. | Keep GRSMD in the folder of the user, for example `%LOCALAPPDATA%\Programs\grsmd`. |
| L-24 | `File.Replace` uses paths. Another program can take the `.new` name between the last check and the exchange. | The helper checks the displaced file after every exchange and keeps another writer's text. | Keep documents in a folder that only trusted people can change. |

### 1.11 Glossary

The tool `tools/launcherTables.mjs` makes the table from the original `spec/data/launcher-glossary.json` (APR-1). An editor changes the original and runs `npm run generate`. A term of the main spec (the row `receiver`) comes from the main original `spec/data/glossary.json`. The rows from `path` down hold the external identifiers. The owner confirmed the terms without a provisional mark (JGQA GL11, GL12 2026-12-24; JGQA GL13 2026-12-25).

| Key | Term (label) | Definition | Rephrasings to Avoid | Rename History | Ruling Record |
| --- | --- | --- | --- | --- | --- |
| launcher | Launcher | The script `launcher/Open-Grsmd.ps1` | — | — | JGQA GL11, GL12 2026-12-24 |
| grsmdHtml | GRSMD.html | A GRSMD build (the file named GRSMD.html of a release) that the user keeps on the PC (PL-1) | — | — | JGQA GL11, GL12 2026-12-24 |
| targetFile | Target file | The file that the user names on the command line or opens through Explorer | — | — | JGQA GL11, GL12 2026-12-24 |
| launchSlot | Launch slot | The HTML comment `<!--grsmd-launch-slot-->` in the `<head>` of the build. The launcher replaces the comment | — | — | JGQA GL11, GL12 2026-12-24 |
| launchBlock | Launch block | `<script type="text/plain" id="grsmd-launch-file" data-name="..." data-path="..." data-last-modified="..." data-grsmd-url="...">...</script>`: the target file's name, full path, last write time and bytes, and the URL of `GRSMD.html` (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| temporaryCopy | Temporary copy | A copy of `GRSMD.html` with the launch block in place of the launch slot: `%TEMP%\grsmd-launcher\grsmd-launch-<delete time>-<32 hex>.html` (FR-L07) | — | — | JGQA GL11, GL12 2026-12-24 |
| deleteTime | Delete time | The UTC time from which any run may delete a copy: the time of writing plus that run's `KeepSeconds`, in the copy's name | — | — | JGQA GL11, GL12 2026-12-24 |
| tempFolder | Temp folder | `%TEMP%\grsmd-launcher`: the folder `grsmd-launcher` in the user's temporary folder (`[System.IO.Path]::GetTempPath()`, from `TMP` / `TEMP`) (PL-14). Outside the repository and outside synced folders such as OneDrive | — | — | JGQA GL11, GL12 2026-12-24 |
| receiver | Receiver | A small script that runs before the core (`boot.ts`, which the build makes from `bootScript.ts`). The receiver sets `window.__grsmdBoot`, receives the notes that the data of a library has arrived, and holds in memory only the drops and pastes that come before the core runs (INV-81 (4)). | — | — | JGQA GL11, GL12 2026-12-24 |
| earlyInput | Early input | The last drop or paste that the receiver keeps until the core runs (`takeEarlyInput`) | — | — | JGQA GL11, GL12 2026-12-24 |
| personalHelp | Personal help | `grsmd-launcher-personal-help.md` next to the launcher: the temp folder's full path, how to open the folder, and where the usage is (5.3, PL-16 to PL-18) | — | — | JGQA GL11, GL12 2026-12-24 |
| referencePc | Reference PC | The development PC of 2026-10-30: Windows 11 Pro, PowerShell 7.6.9 and Windows PowerShell 5.1, Edge 156, Chrome 156 | — | — | JGQA GL11, GL12 2026-12-24 |
| program | Program | The program `grsmd-<fingerprint>.exe` that the registration builds on the PC from `launcher/Grsmd.cs`. The program opens the target file and holds the save helper | — | — | (provisional: OPI-17) |
| opener | Opener | `%LOCALAPPDATA%\grsmd-launcher\GRSMD.exe`, the executable the user picks in Open with to start the program for the target file | — | — | Owner ruling 2027-01-01 |
| saveHelper | Save helper | The side of the program that answers the page on `127.0.0.1`: reads and writes one target file, and opens linked files | — | — | (provisional: OPI-17) |
| linkedFile | Linked file | A `.md` or `.markdown` file that a document links to, in the folder of the first opened file or below the folder (FR-L75) | — | — | (provisional: OPI-17) |
| path | `-Path` | The parameter that names the target file (5.1) | — | — | JGQA GL11, GL12 2026-12-24 |
| grsmdPath | `-GrsmdPath` | The parameter that names the GRSMD build to copy (5.1) | — | — | JGQA GL11, GL12 2026-12-24 |
| browser | `-Browser` | The parameter that chooses the browser (5.1) | — | — | JGQA GL11, GL12 2026-12-24 |
| keepSeconds | `-KeepSeconds`, `KeepSeconds` | The parameter that sets the wait before the launcher deletes the temporary copy (5.1) | — | — | JGQA GL11, GL12 2026-12-24 |
| noStart | `-NoStart` | The switch that makes the launcher write the temporary copy without a browser start (5.1) | — | — | JGQA GL11, GL12 2026-12-24 |
| grsmdLaunchFile | `grsmd-launch-file` | The id of the launch block (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| dataName | `data-name` | The attribute of the launch block that holds the Base64 of the leaf name of the target file (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| dataPath | `data-path` | The attribute of the launch block that holds the Base64 of the full path of the target file (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| dataGrsmdUrl | `data-grsmd-url` | The attribute of the launch block that holds the Base64 of the `file:` URL of `GRSMD.html` (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| dataLastModified | `data-last-modified` | The attribute of the launch block that holds the last write time of the target file, as the milliseconds since 1970-01-01 UTC (5.3) | — | — | JGQA GL13 2026-12-25 |

### 1.12 Notation

| ID | Text |
| --- | --- |
| NTN-1 | Requirement strength follows RFC 2119. Unlike RFC 8174, the lower-case `shall`, `should`, and `may` in requirement sentences also carry the RFC 2119 meanings. The strength table in Chapter 3 of ANMS maps each EARS keyword to a strength. |
| NTN-2 | The spec has one language, English. The changelog uses English as well. |

---

## 2. Use Cases

### 2.1 Use Cases

#### UC-1 Open a file in GRSMD (OpenFileInGrsmd)

| Field | Content |
| -- | ---- |
| intent | The user opens a local file in the GRSMD on the PC with one command. (provisional: OPI-1) traces: UCF-1 |
| trigger | When the user starts the launcher with a target file, double-clicks a registered Markdown file, or opens a file with the opener chosen in Explorer |
| precondition | — |
| postcondition | The system holds the target file as a dropped file, together with the full path and any save link. The temporary copy is due for deletion after `KeepSeconds`. |

**steps**

1. The user provides the target file to the system.
2. The system shows the target file in GRSMD as after a drop.

**rejection**

- RJ1 (step 1) If the system finds the target file missing, unreadable, a folder, or over the size limit, or finds `GRSMD.html` missing, unreadable, or without the launch slot, or finds `KeepSeconds` under the floor for a browser start, the system shows the error and ends before the system writes anything.
- RJ2 (step 1) If the browser that the user names is missing, or the program finds that GRSMD handles `.html` and finds no browser through the lookup of 5.1, the system shows the error and ends before the system writes a copy.
- RJ3 (step 1) If the system refuses the target file by the rules of a drop (main spec INV-11, INV-18, INV-21), the system shows the message of the refusal.
- RJ4 (step 1) If the system fails to decode the target file from the launch block, the system starts GRSMD empty and writes one warning to the console.
- RJ5 (step 1) If the opener cannot hand the target file to the program under 5.1, the opener shows the error and ends without a copy.

#### UC-2 Save the document over the target file (SaveOverTargetFile)

| Field | Content |
| -- | ---- |
| intent | The user saves the edited document over the target file. (provisional: OPI-1) traces: UCF-1 |
| trigger | When the user starts a save of a document that the launcher opened |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The system has saved the document: to the target file, or as a download where the browser saves by download. |

**steps**

1. The user asks the system to save the document.
2. While linked, GRSMD saves through the save helper (main spec INV-150).
3. Without a link or a file handle, [Save] puts the full path on the clipboard. The browser asks where to save or downloads the document.
4. In the save dialog, the user pastes the full path and confirms the overwrite.

**rejection**

- —

### 2.2 Use Case Flows

#### UCF-1 Open a file and later save the document over the file

traces: GL-1, GL-4

```mermaid
sequenceDiagram
    actor U as User
    participant S as System
    U->>S: UC-1 Open a file in GRSMD
    Note over U,S: The user reads or edits the document, and may end the work here
    U->>S: UC-2 Save the document over the target file
```

---

## 3. Requirements

### 3.1 Functional Requirements

Each row has one response. "Before the launcher writes anything" means before the sweep of FR-L08 and before the temporary copy. The number FR-L22 stays retired (withdrawn by PL-22 in version 0.7).

**Launcher**

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| FR-L01 | When the user runs the launcher with a target file, the launcher shall open the target file in GRSMD through a temporary copy (FR-L07) in the browser (FR-L09). | UC-1.OK | PL-3 |
| FR-L02 | The launcher shall resolve the target file path literally (no wildcard expansion), starting a relative path from the current directory. | UC-1.OK | — |
| FR-L03 | If the target file is missing or is a directory, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | — |
| FR-L73 | If a name in the given path ends with a dot, or the path ends with a space, and the path has no `\\?\` prefix, then the launcher and the program shall end with exit code 1 and LMSG-36 before writing anything. The names `.` and `..` are allowed. | UC-1.RJ1 | Windows drops the dot or the space, and the path then leads to another file |
| FR-L04 | If the target file is larger than the "Maximum Target Size" of the 5.1 Configuration table, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | — |
| FR-L17 | The launcher shall accept a target file from 0 bytes up to the "Maximum Target Size" of the 5.1 Configuration table, whatever the content of the target file is (GRSMD decides on the content as on a drop). | UC-1.OK, GL-2 | — |
| FR-L05 | The launcher and the program shall take `GRSMD.html` from `-GrsmdPath` when the caller supplies the argument or from the applicable default of 5.1 otherwise. | UC-1.OK; AT-LAUNCH-133, AT-LAUNCH-136 | PL-4, owner ruling 2027-01-01 |
| FR-L19 | If the `GRSMD.html` of FR-L05 is missing, then the launcher shall end with exit code 1 and the error of 5.2 that names the tried path, before the launcher writes anything. | UC-1.RJ1 | — |
| FR-L35 | If the launcher fails to read the target file or the `GRSMD.html` of FR-L05, then the launcher shall end with exit code 1 and the error of 5.2 that names the path and the reason, before the launcher writes anything. | UC-1.RJ1 | Review of the whole product, 2026-12-24 |
| FR-L06 | If `GRSMD.html` has no launch slot before the first `</head>`, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | ADR-L4 |
| FR-L18 | Where the `-NoStart` switch is off, if `KeepSeconds` is less than the "Minimum KeepSeconds With a Browser" of the 5.1 Configuration table, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | Review 1 (M2) |
| FR-L16 | Where the `-Browser` setting is `Edge`, `Chrome`, or `Firefox` and the `-NoStart` switch is off, if the named browser has no entry under `App Paths` (`msedge.exe` / `chrome.exe` / `firefox.exe`, current user first, then the machine), then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ2 | PL-7 |
| FR-L08 | When the checks (FR-L03 to FR-L06, FR-L16, FR-L18, FR-L19, FR-L35) have passed, the launcher shall delete the copies in the temp folder whose delete time (in the name, FR-L07) has passed. | UC-1.OK, GL-3 | PL-13, ADR-L8 |
| FR-L20 | If the launcher fails to delete a copy of FR-L08, then the launcher shall print the warning of 5.2 without ending the run. | UC-1.OK | — |
| FR-L27 | When the checks have passed, the launcher shall write the personal help (5.3) next to the launcher, before the sweep of FR-L08. | UC-1.OK | PL-16, PL-17, PL-18 |
| FR-L28 | While the file at the place of the personal help holds the same text, or a text other than a personal help of 5.3, the launcher shall keep the file unchanged. | UC-1.OK | PL-16, PL-17, PL-18. The file can hold notes of the user or be the target file |
| FR-L29 | If the launcher fails to write the personal help, then the launcher shall print the warning of 5.2 without ending the run. | UC-1.OK | PL-16, PL-17, PL-18 |
| FR-L07 | The launcher (the script or the program) shall write `grsmd-launch-<delete time>-<32 hex>.html` in the temp folder with the bytes of `GRSMD.html`, the launch block in place of the first launch slot, and the `connect-src` addition of CON-L3 if linked. The program shall give only the current user and SYSTEM access to the copy. Where the drive keeps the integrity label of Windows, the program shall mark the copy as unreadable for programs that run with fewer rights than the user normally has. From the writing to the deletion of the copy, the program shall keep the copy open so that no other program can replace, rename or delete the copy. The name uses UTC `yyyyMMddTHHmmssZ` for the time from which a later run may sweep the copy. The sweep time of a copy of the program includes the "Sweep Margin" of the 5.1 Configuration table, so a later launch cannot sweep the copy before the wait of the program ends. | UC-1.OK | ADR-L8, ADR-L13 |
| FR-L32 | While the temp folder is missing, when the checks have passed, the launcher shall create the temp folder before the launcher writes the temporary copy (FR-L07). | UC-1.OK | — |
| FR-L09 | Where the `-NoStart` switch is off, the launcher and the program shall open the temporary copy through the browser selection of 5.1 or report the browser failure of 5.4. | UC-1.OK, UC-1.RJ2; AT-LAUNCH-135, AT-LAUNCH-138 | PL-7, owner ruling 2027-01-01 |
| FR-L23 | When the launcher has started the browser, the launcher shall print the line "Opened in GRSMD" of 5.2. | UC-1.OK | — |
| FR-L10 | The launcher shall put the full path of the target file in the launch block (`data-path`, 5.3), for the [Save] of GRSMD (main spec INV-105). | UC-2.OK | PL-19, PL-22 |
| FR-L36 | The launcher shall put the last write time of the target file in the launch block (`data-last-modified`, 5.3), for the file information of GRSMD (main spec INV-104). | UC-1.OK | RVF-119 |
| FR-L33 | The launcher shall put the `file:` URL of the `GRSMD.html` of FR-L05 in the launch block (`data-grsmd-url`, 5.3), for the [New Tab] of GRSMD (main spec INV-125). | UC-1.OK | RL-12; owner ruling JGQA KD9 = a, 2026-12-21 |
| FR-L34 | If the path of `GRSMD.html` has no `file:` URL (example: a path that starts with `\\?\`), then the launcher shall leave out `data-grsmd-url`. | UC-1.OK | ADR-L11 |
| FR-L21 | When the launcher has started the browser, the launcher shall print the [Save] line of 5.2. | UC-2.OK | PL-22 |
| FR-L12 | Where the `-NoStart` switch is on, the launcher shall print the line `Temporary copy: <full path>` of 5.2 instead of starting a browser. | UC-1.OK | — |
| FR-L26 | The launcher shall leave the clipboard unchanged. | GL-3 | PL-22 |
| FR-L24 | When the launcher has written the copy and has started the browser or has printed the line of FR-L12, the launcher shall print the waiting line of 5.2. | UC-1.OK | — |
| FR-L11 | When the program has opened the file, the launcher shall print the lines of the program and end at once. Where the launcher opens the file by the script, the launcher shall wait `KeepSeconds` seconds before the launcher ends. | UC-1.OK | PL-6, ADR-L14 |
| FR-L15 | When `KeepSeconds` has passed, the program shall delete the temporary copy of the program. Where the launcher opens the file by the script, the launcher shall delete the copy after the wait, on error or on Ctrl+C. While another program holds the copy, the program shall try the deletion every 5 s: without an end while a page is linked, and for at most one minute after the end of the wait or of the last link. If the browser fails to start, then the program shall stop the save helper and delete the copy. | UC-1.OK, GL-3 | PL-13, ADR-L14 |
| FR-L30 | When the script deletes the temporary copy, the script shall print LMSG-5. | UC-1.OK | Owner request 2026-10-30 |
| FR-L31 | When the launcher has deleted an old copy (FR-L08), the launcher shall print the line "Deleted an old temporary copy" of 5.2. | UC-1.OK | Owner request 2026-10-30 |
| FR-L25 | If the launcher fails to delete the temporary copy at the end, then the launcher shall print the warning of 5.2. | UC-1.OK | — |
| FR-L13 | If the launcher fails to write the temporary copy or fails to start the browser, then the launcher shall end with exit code 1 and the error of 5.2. | UC-1.OK | — |
| FR-L14 | The launcher shall carry a comment-based help (`Get-Help Open-Grsmd.ps1 -Full`) with the synopsis, every parameter, examples for a terminal and for a desktop shortcut, the [Save] and Ctrl+V tip (L-1), and the way to run a downloaded script without a change of the execution policy. | UC-1.OK | PL-12 |
| FR-L37 | When another program or a shortcut runs the launcher with `-Path`, `-GrsmdPath`, `-Browser`, `-KeepSeconds`, or `-NoStart`, the launcher shall give the parameter the meaning that 5.1 of version 20261226T092000Z states, also after a later version replaces the parameter with another form. | UC-1.OK | Owner ruling JGQA EX2 = a, 2026-12-26: the names and the meanings are a promise to other tools. The promise stands until the owner decides the new form of the external editor (JGQA EX1, EX3-2); the owner then decides the end of the promise again |
| FR-L38 | Where the `-ErrorWindow` switch is on, when the launcher ends with an error of 5.2, the launcher shall show the message in a window before the launcher ends. | UC-1.RJ1, UC-1.RJ2 | A double-click has no console window |
| FR-L39 | When the user registers GRSMD, the registration script shall advertise only `.md` and `.markdown` through the registry values and command selection of 5.3. | UC-1.OK; AT-LAUNCH-130 | JGQA EX6 = a, owner rulings EX18 and EX21, owner ruling 2027-01-01 |
| FR-L40 | The registration script shall write and delete under `HKEY_CURRENT_USER` only. | GL-3 | JGQA EX6 = a |
| FR-L41 | Where `-Plan` is on, the registration script shall list the applicable registration or removal changes of 5.1 and 5.3 without prompting, starting a program or making changes. | UC-1.OK; AT-LAUNCH-62a, AT-LAUNCH-63 | JGQA EX6 = a, ADR-L14, owner ruling 2027-01-01 |
| FR-L42 | Where `-Remove` is on and `-Plan` is off, the registration script shall remove the identifiable GRSMD registration and launch artifacts according to 5.3 and 5.4. | UC-1.OK; AT-LAUNCH-83g, AT-LAUNCH-132, AT-LAUNCH-141, PRT-AM06 | JGQA EX6 = a, ADR-L14, owner ruling RM1 = a, owner ruling 2027-01-01 |
| FR-L43 | If `Open-Grsmd.ps1` or `GRSMD.html` is missing next to the registration script, then the registration script shall end with exit code 1 and the error of 5.2 before the registration script writes anything. | UC-1.RJ1 | — |
| FR-L44 | If the path of the folder has a `%` sign, then the registration script shall end with exit code 1 and the error of 5.2 before the registration script writes anything. | UC-1.RJ1 | Windows replaces `%1` in the command |
| FR-L79 | If a user other than the current user, SYSTEM, TrustedInstaller and the administrators can write, append, delete, change the rights or take the ownership of the folder of the registration script or of a file of GRSMD in the folder, or if Windows does not tell the rights, then the registration script shall end with exit code 1 and LMSG-39 before the registration script writes anything. The rights of an app package do not count. On a drive of the PC, the rights of an identifier that Windows matches to no account do not count either. In a share or on a network drive, such an identifier counts as another user. `-Remove` runs in every folder. | GL-3; AT-LAUNCH-67a, AT-LAUNCH-140 | A double-click runs the files with the rights of the user. The script refuses instead of warning, because the way out is one copy of the folder |
| FR-L45 | When the registration script has written the values, the registration script shall tell the Explorer and shall open the page of the Windows Settings where the user chooses the default app. | UC-1.OK | Windows lets no program make the choice |
| FR-L46 | The registration script shall carry comment-based help with the synopsis, every parameter, examples, and instructions for choosing the opener in Open with, updating the installation and removing GRSMD. | UC-1.OK; AT-LAUNCH-64 | Owner ruling 2027-01-01 |
| FR-L47 | If the registration script fails to change the registry, then the registration script shall end with exit code 1 and the error of 5.2. | UC-1.RJ1 | — |
| FR-L48 | If the registration script cannot tell the Explorer about the change, then the registration script shall print the warning of 5.2 and shall go on. | UC-1.OK | The registry holds the change by then |
| FR-L49 | If an error that no other requirement names stops the launcher, then the launcher shall end with exit code 1 and the error of 5.2 that gives the reason. | UC-1.RJ1 | A double-click shows only the errors of 5.2 (FR-L38) |

**Save helper**

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| FR-L50 | When the checks pass, `KeepSeconds` is positive, the target is eligible (FR-L56), the page has one `connect-src` rule and the program has no administrator rights (FR-L68), the program shall start the save helper. The save helper shall listen on a free port of `127.0.0.1` with a new random key of 32 bytes and a new random proof of 32 bytes. The program shall put the port, the key and the proof in the launch block. | UC-1.OK, GL-3 | ADR-L13, ADR-L14 |
| FR-L51 | When a request carries the key, the host name of the save helper and the origin of a page from the disk, the save helper shall answer `/link` with the proof, and `/read` and `/write` for the target file, as 5.3 states. The save helper shall allow `/read` while another program has the file open for writing if that program shares read access. While another program has the file open for writing, the save helper shall read again every 50 ms until two readings in a row agree, at most ten times, and answer the last reading. If another program denies read access, then the save helper shall answer 500. | UC-2.OK, GL-4 | ADR-L13 |
| FR-L52 | When a write request carries the fingerprint of the content on disk, the save helper shall write the new content to `.grsmd-<32 hex>.tmp` in the target folder, rename the whole content to `.grsmd-<32 hex>.new`, and exchange the target and the `.new` file as 5.3 states. Saves to the same file shall take turns across the helpers of all Windows sessions of the PC, also when a helper opens the file by a short 8.3 name. If another program keeps the turn for more than the "Save Turn Limit" of the 5.1 Configuration table or does not share the turn, then the save helper shall save without the turn. The new file shall get the target's access rules where the drive supports access rules. If more than 25 s have passed since the whole request arrived, then the save helper shall answer 500 without replacing the target. If neither the new file nor the file of before can take the name of the target, and the new file holds the new content, then the answer 500 shall name the new file. A failure to delete a temporary file shall leave the answer unchanged. If the new file takes the name of the target without an exchange, then the save helper shall give the new file the access rules with the inheritance marks that the target had. | UC-2.OK; AT-LAUNCH-143 | ADR-L13 |
| FR-L53 | If the content on disk has another fingerprint, then the save helper shall answer 409 and shall keep the target file unchanged. | UC-2.OK | ADR-L13 |
| FR-L54 | If a request lacks a condition of FR-L51 or the preflight rules of 5.3, then the save helper shall answer 403 without content and without `Access-Control-Allow-Origin`, and shall keep the target file unchanged. | GL-3 | ADR-L13 |
| FR-L55 | If the save helper cannot listen, then the program shall give LMSG-31 as a warning and open the file without a link. If `KeepSeconds` is zero or the build has no single `connect-src` rule, then the program shall open the file without a link or a warning about direct saving. | UC-1.OK | ADR-L13 |
| FR-L56 | Where the target is a symbolic link or a hard link, the program shall open the file without a link. | GL-3 | ADR-L13 |
| FR-L57 | When the checks pass, the program shall delete only `.grsmd-<32 hex>.tmp` files next to the target that are older than one day, except the target. The sweep shall leave `.grsmd-<32 hex>.new` and `.grsmd-<32 hex>.old` files for recovery. | UC-1.OK | ADR-L13 |
| FR-L58 | The scripts and the save helper shall write neither the key nor the content of the target file to a command line, the terminal, a report, a log or an error. | GL-3 | ADR-L13 |
| FR-L59 | When program and opener preparation succeeds, the registration script shall publish the checked installation and matching page location before cleaning up obsolete files, as 5.3 describes. | UC-1.OK; AT-LAUNCH-83b, AT-LAUNCH-121, AT-LAUNCH-130, AT-LAUNCH-131 | ADR-L14, owner ruling EX23, owner ruling 2027-01-01 |
| FR-L60 | When the program has given the result, the program shall hold neither the standard streams of the caller nor the directory in which the caller started the program. | UC-1.OK | Owner ruling EX12, ADR-L14 |
| FR-L61 | When the program of the present sources is missing and a user can answer in the terminal, the registration script shall ask LMSG-32 before building and before writing to the registry. | UC-1.OK | ADR-L14, owner ruling EX23 |
| FR-L62 | If the user does not agree or cannot answer, then the registration script shall build no program and register the command of the script. Only `y` or `yes`, in any case, means agreement. Redirected input, a non-interactive session or a read failure prevents building. | GL-3 | ADR-L14 |
| FR-L63 | The scripts shall offer no parameter that agrees in place of the user. | GL-3 | ADR-L13 |
| FR-L64 | If the target path leads to another place than at the start of the save helper, or the target has got a second name, then the save helper shall answer 500 to a write and shall keep every file unchanged. If a folder on the path or the file has become a link after the start, then the save helper shall answer 500 to a read and to a write without opening the file. | GL-3 | ADR-L13 |
| FR-L65 | While the save helper waits for a file or for a page, the save helper shall go on with the other requests and the timers of 5.3. | UC-2.OK | ADR-L13 |
| FR-L75 | When a request to `/open` names a `.md` or `.markdown` file in the folder of the file that the user opened, or below the folder, the save helper shall write a temporary copy for the linked file, start a separate save helper for the file, and answer 200 with the `file:` URL of the copy. The page opens the tab. The linked file has a port, a key, a fingerprint check and a time of deletion apart from the first file, and stays in use after the first page has closed. The requests of the linked page start from the folder of the first file. | UC-1.OK, GL-4 | Owner rulings EX22 and HL4 (the text of the help), ADR-L15 |
| FR-L76 | If a name in the request is not a plain name (5.3), if the last name has another extension, if a folder on the way or the file is a link, if Windows reports the opened file at another place than the names give, or if the folder is another one than at the start, then the save helper shall answer 403 and make no copy. The save helper shall refuse a link before opening what the link leads to. If the file is missing, then the save helper shall answer 404 and make no file. | GL-3 | ADR-L15 |
| FR-L77 | If the folder of the first file is the start of a drive or of a share, holds the profile folder of the user or is the profile folder, or is the Windows folder or a Program Files folder or lies below one of the two, then the save helper shall answer 403 to each request to `/open`. | GL-3 | Decision of the BOSS for the ruling EX22, 2027-01-01 |
| FR-L78 | While the pages of one start hold as many linked files as the "Linked Files Limit" of the 5.1 Configuration table, the save helper shall answer 403 to a request to `/open`. | GL-3 | A page that asks again and again must not fill the disk |
| FR-L80 | While the save helper has as many connections as the "Connection Limit" of the 5.1 Configuration table, when a further connection arrives, the save helper shall close the oldest connection whose request is not complete. If the request of each connection is complete, then the save helper shall close the further connection. | UC-2.OK | Silent connections must not stop a save |

**Program**

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| FR-L66 | When a caller starts the program with a target file, the program shall check, write and open as FR-L02 to FR-L10, FR-L12, FR-L16 to FR-L21, FR-L23, FR-L24, FR-L26 to FR-L29, FR-L31 to FR-L36 and FR-L49 state for the launcher. The program shall start no PowerShell. | UC-1.OK, UC-1.RJ1, UC-1.RJ2 | Owner ruling EX18, ADR-L14 |
| FR-L67 | The program shall read and replace a target file, and read `GRSMD.html`, at a path over 260 characters. | UC-1.OK, UC-2.OK | Trial of 2027-01-01 |
| FR-L68 | While the launcher or the program runs with administrator rights, the launcher shall open the file by the script and the program shall open the file without a link. | GL-3 | Owner ruling AD1 = a |
| FR-L69 | Where the caller passes `-ReportId`, the program shall write the lines or the error of the run into one report (5.3), whole under the name of the report, and show no window. Where the caller passes neither `-ReportId` nor `-NoStart`, if the program ends with an error, then the program shall show the message in a window. | UC-1.OK, UC-1.RJ1 | ADR-L14 |
| FR-L70 | While a program of the present sources (5.3) exists, when the user runs the script without administrator rights, the script shall hand the parameters over to the program and print the report of the program. While another program holds the report, the script shall try the reading again. If the script cannot read a report within the "Report Time Limit" of the 5.1 Configuration table, then the script shall end the program, print LMSG-31 and open the file by the script. | UC-1.OK | Owner rulings EX2 and EX12, ADR-L14 |
| FR-L71 | Before publishing or reusing either executable, the registration script shall verify the executable through the `-SelfCheck` procedure of 5.3. | GL-3, UC-1.OK; AT-LAUNCH-83f, AT-LAUNCH-130, AT-LAUNCH-131, AT-LAUNCH-133 | Owner ruling AD1 = a, owner ruling 2027-01-01 |
| FR-L72 | If the file that leaves the place of the target has another fingerprint than the comparison found, then the save helper shall put the file back in the place of the target and answer 409. If the content in the place differs from the new content after the exchange, then the save helper shall answer 409 and leave both the content and the `.old` file. | UC-2.OK, GL-3 | Another program can put a file in the place after the comparison |
| FR-L74 | The registration script shall read `GRSMD.html` once before the registration ends. | UC-1.OK | The antivirus made the first reading of a new `GRSMD.html` 4 to 5 s long, trial of 2027-01-01 |

**Open with**

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| FR-L81 | When Markdown program registration succeeds and the launch paths meet 5.3, the registration script shall publish the opener at `%LOCALAPPDATA%\grsmd-launcher\GRSMD.exe` for the user's selection in Open with, subject to the checks of 5.3. | UC-1.OK; AT-LAUNCH-130, PRT-AM06 | Owner ruling 2027-01-01 |
| FR-L82 | When Windows passes one file to the installed opener, the opener shall start the program for that file with the matching `-GrsmdPath` according to 5.1. | UC-1.OK; AT-LAUNCH-133, AT-LAUNCH-134, AT-LAUNCH-137, PRT-AM06 | Owner ruling 2027-01-01 |
| FR-L83 | If the registered pair is absent, invalid or unsafe, or the opener runs with administrator rights, then the opener shall report the failure without starting a child. | UC-1.RJ5; AT-LAUNCH-133, AT-LAUNCH-135 | Owner ruling 2027-01-01 |
| FR-L84 | When registration from another folder publishes `OpenWithLaunch`, the opener shall use the newly registered program and page for subsequent manual launches. | UC-1.OK; AT-LAUNCH-134, AT-LAUNCH-136, PRT-AM06 | Owner ruling 2027-01-01 |
| FR-L85 | While an earlier program serves a tab, the registration script shall allow a newer program to serve subsequent launches without interrupting the earlier tab. | UC-1.OK, UC-2.OK; AT-LAUNCH-137, PRT-AM06 | Owner ruling 2027-01-01 |
| FR-L86 | If registration cannot publish a new opener and value, then the registration script shall retain the previous value, retain or restore the previous opener under 5.3, and protect the program named by the value from the sweep. Markdown registration shall follow the result of program preparation. | UC-1.OK; AT-LAUNCH-131 | Owner ruling 2027-01-01 |
| FR-L87 | The registration script shall leave Windows-managed default choices and Explorer application history unchanged. | GL-3; AT-LAUNCH-130, AT-LAUNCH-132, PRT-AM06 | Owner ruling 2027-01-01 |
| FR-L88 | Where the PowerShell launcher opens the copy directly with `-Browser Default`, the launcher shall use the registry lookup and browser selection of 5.1. If the lookup identifies GRSMD and no browser qualifies, then the launcher shall report LMSG-19 and exit 1 before writing the copy or starting an application. | FR-L09; UC-1.OK, UC-1.RJ2; AT-LAUNCH-138 | Owner ruling on RVF-256 |
| FR-L89 | Where `-Browser` is `Default` and the `-NoStart` switch is off, if the `.html` default action of Windows runs the registered script or the target file has the name of a temporary copy, then the program shall select the browser as for a GRSMD default in 5.1. If the target file has the name of a temporary copy, then the launcher shall do the same. | FR-L09; UC-1.OK, UC-1.RJ2; AT-LAUNCH-139, AT-LAUNCH-139a | GRSMD BOSS ruling 2027-01-01 (launcher review) |

**GRSMD (receiver and build). The normative text is main spec INV-104, INV-105, INV-125 and INV-150. The rows here trace the main spec.**

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| FR-G01 | The build shall put exactly one launch slot in `<head>`. | UC-1.OK | ADR-L4 |
| FR-G06 | If the built page has no launch slot, more than one launch slot, or a launch slot outside `<head>`, then the build shall fail. | UC-1.OK | ADR-L4 |
| FR-G02 | When the receiver starts and the page has a launch block (a `<script type="text/plain">` with the id `grsmd-launch-file` whose parent is `<head>`), the receiver shall keep the file of the launch block as the early input of the kind `drop`, with no file handle. | UC-1.OK, GL-2 | ADR-L7 |
| FR-G03 | When the receiver has read the launch block, the receiver shall remove the launch block from the page, whether the launch block was valid or not. | UC-1.OK, GL-3 | — |
| FR-G04 | If the receiver fails to decode the launch block (not Base64, an empty name, a name or a path outside UTF-8), then the receiver shall keep no early input from the launch block. | UC-1.RJ4 | ADR-L5 |
| FR-G07 | If the receiver fails to decode the launch block, then the receiver shall write one warning to the console (`GRSMD: the launch file could not be read.`). | UC-1.RJ4 | — |
| FR-G05 | When the user drops a file or pastes text before the core runs, the receiver shall keep the dropped file or the pasted text instead of the launch file (the last input wins, as before). | UC-1.OK | — |
| FR-G08 | When the launch block has a non-empty `data-path`, the receiver shall hand the decoded full path over with the early drop. | UC-2.OK | ADR-L10 |
| FR-G15 | When `data-last-modified` holds a whole number of milliseconds, the receiver shall hand the time over with the early drop. | UC-1.OK | RVF-119 |
| FR-G16 | If `data-last-modified` is missing or holds anything else, then the receiver shall hand the time over as unknown and shall open the target file as usual. | UC-1.OK | RVF-119 |
| FR-G09 | When the user presses [Save] for a document that has a full path from the launch block and no file to write to yet, GRSMD shall put the full path on the clipboard before GRSMD starts the save (main spec INV-105). | UC-2.OK | ADR-L10 |
| FR-G12 | When the user presses [New Tab] or `n` in a tab that holds the URL of `data-grsmd-url`, GRSMD shall open the URL in a new tab (main spec INV-125). | UC-1.OK | RL-12 |
| FR-G13 | If `data-grsmd-url` is missing, is undecodable, or holds no `file:` URL, then the receiver shall keep no URL and shall open the target file as usual. | UC-1.OK | ADR-L11 |
| FR-G14 | The receiver shall keep the URL of `data-grsmd-url` in memory only, until the tab closes (main spec CON-03, INV-125 (5)). | GL-3 | ADR-L11 |
| FR-G11 | If the core refuses the early drop by the rules of a drop, then GRSMD shall show the message of the refusal (main spec INV-11, INV-18, INV-21). | UC-1.RJ3 | ADR-L7 |
| FR-G10 | While the browser saves by download (no API to write a chosen file: Firefox), GRSMD shall keep the full path of the document after each save, so that each press of [Save] puts the full path on the clipboard (main spec INV-105 (3)). | UC-2.OK | Review 3 (P1) |

### 3.2 Non-Functional Requirements

| ID | Requirement sentence | traces | Basis |
| --- | --- | --- | --- |
| NFR-L01 | The launcher shall finish a run with `-NoStart -KeepSeconds 0` (the PowerShell start, the checks, Base64, writing and deleting the copy) on the reference PC with each of the two PowerShell versions within the "Run Time Limit, 100 KiB" of the 5.1 Configuration table for a 100 KiB file and within the "Run Time Limit, 5 MiB" for a 5 MiB file (the median of 3 runs after one warm-up run, as 6.1 describes). | UC-1.OK | — |
| NFR-L02 | The scripts and the source of the save helper shall contain none of the network names of CON-L1. The source shall create `TcpListener` once, with `IPAddress.Loopback`. | GL-3 | ADR-L13 |
| NFR-L03 | When a run ends without handing the copy over, the launcher shall leave no copy of the run in the temp folder. L-2 covers a closed window. | GL-3 | PL-13 |
| NFR-L04 | The launcher shall run with the same results on Windows PowerShell 5.1 and on PowerShell 7 (Windows 10 and 11). | UC-1.OK | — |
| NFR-L05 | The launcher file shall hold only the bytes 0x20 to 0x7E, TAB, LF, and CR. | UC-1.OK | — |
| NFR-L06 | The build shall grow by at most the "Launch Slot Size Limit" of the 5.1 Configuration table for the launch slot and the explaining comment of the launch slot. | UC-1.OK | — |
| NFR-L7 | The build with the launch slot shall stay within the "Build Gzip Limit" of the 5.1 Configuration table (the gzip limit of the main spec, unchanged by the launcher). | UC-1.OK | — |
| NFR-L8 | The program shall have the copy of a 100 KiB file ready for the browser within the "Program Ready Limit, 100 KiB" of the 5.1 Configuration table after the start of the program (the median of 20 runs after one warm-up run, on the reference PC). (provisional: OPI-15) | UC-1.OK | ADR-L14 |

---

## 4. Architecture

### 4.1 Architecture Concept

The launcher is a small imperative shell around pure helpers (functional core, imperative shell). The receiver passes the file and any link to GRSMD. The page's save flow is specified in main spec INV-150. Layers use the Clean Architecture legend of the template.

Overview of the approach (the decisions: 4.6):

- The user keeps `GRSMD.html` (a GRSMD build) on the PC (PL-1).
- A PowerShell script `launcher/Open-Grsmd.ps1` (PL-9) writes a temporary copy of `GRSMD.html` into the temp folder `%TEMP%\grsmd-launcher` (PL-14; the temp folder replaces the folder next to the script of PL-6, which a cloud service may sync). In the copy, the script replaces the **launch slot** (one HTML comment in `<head>`) with the **launch block**: a `<script type="text/plain">` element that holds the file's name, full path and bytes, and the URL of `GRSMD.html`, in Base64. The script opens the copy in a browser (PL-3).
- The receiver of GRSMD (`src/js/boot.ts`, main spec INV-81 (4)) reads the launch block when the receiver starts, removes the block from the page, and hands the file to the core as an early drop. The core opens the file on the drop path.
- The launch block never executes. The CSP hashes stay unchanged. A linked copy adds one loopback address to `connect-src`.
- The program (`grsmd-<fingerprint>.exe`, built on the PC) opens the file and serves the page over loopback (ADR-L14). The script hands the parameters over to the program of the script's own sources while that program exists, and opens the file by the steps above while that program is missing. Markdown double-click starts the registered program directly when available.
- The user can pick the opener (`GRSMD.exe`) in Explorer for another file type. The opener starts the program for the registered fingerprint and page path, then exits. The program applies the usual file checks and save rules.
- A launched document is always an early input: the document opens while the browser still parses the rest of the page (the on-demand libraries). The early opening needs the receiver fix of main spec INV-81 (2) (2026-10-30): an element that the page adds at the end of `<body>` during parsing (Mermaid's tooltip) no longer hides a library's data block from the block's arrival note.
- GRSMD uses the helper for [Save], Ctrl+S and Reload while linked. Without a link or file handle, [Save] puts the file's full path on the clipboard for the save dialog (main spec INV-105).
- The launch block also holds the `file:` URL of `GRSMD.html`, so that GRSMD's [New Tab] works after the copy is gone (ADR-L11).
- The script keeps the temp folder's full path in `grsmd-launcher-personal-help.md` next to the script, so that the user can find the folder (PL-16 to PL-18).
- Rejected approaches and the comparison: A.5.

```mermaid
graph RL
    subgraph Legend["CA Layer Legend (dependency direction)"]
        direction RL
        L_F["Framework"]:::framework -->|"depends on"| L_A["Adapter"]:::adapter
        L_A -->|"depends on"| L_U["Use Case"]:::usecase
        L_U -->|"depends on"| L_E["Entity"]:::entity
    end
    classDef entity fill:#FF8C00,stroke:#333,color:#000
    classDef usecase fill:#FFD700,stroke:#333,color:#000
    classDef adapter fill:#90EE90,stroke:#333,color:#000
    classDef framework fill:#87CEEB,stroke:#333,color:#000
```

### 4.2 Components

```mermaid
graph LR
    User["User terminal or shortcut"]:::framework -->|"runs with a file path"| Main["OpenFileInGrsmd<br/>Open-Grsmd.ps1 main flow"]:::usecase
    Main -->|"builds the block"| Block["Launch block rules<br/>New-LaunchBlock, Find-LaunchSlot"]:::entity
    Main -->|"reads, writes, deletes"| Fs["File system<br/>GRSMD.html, temp folder"]:::framework
    Main -->|"starts"| Browser["Browser<br/>Default, Edge, Chrome, Firefox"]:::framework
    Browser -->|"loads the copy"| Receiver["Receiver<br/>boot.ts"]:::adapter
    Receiver -->|"decodes with"| Rules["Early input rules<br/>earlyInput.ts readLaunchBlock"]:::entity
    Receiver -->|"early drop"| Core["GRSMD core<br/>UIController drop path"]:::usecase
    Core -->|"[Save] pressed"| Save["SaveOverTargetFile<br/>UIController.saveFromButton"]:::usecase
    Save -->|"puts the path when a save dialog is needed"| Clip["Clipboard"]:::framework
    Main -->|"hands over the parameters, reads the report"| Helper["Program with the save helper<br/>Grsmd.cs"]:::framework
    Explorer["Explorer"]:::framework -->|"registered Markdown command"| Helper
    Explorer -->|"user picks executable in Open with"| Opener["Opener<br/>Grsmd.cs"]:::framework
    Opener -->|"reads the fingerprint and page path"| Reg["OpenWithLaunch<br/>Per-user registry"]:::framework
    Opener -->|"starts with target and explicit page path"| Helper
    Register["Register-Grsmd.ps1"]:::framework -->|"publishes the registered pair"| Reg
    Save -->|"uses the loopback link"| Helper
    Helper -->|"writes and deletes the copy, reads and replaces the target"| Fs
    Helper -->|"starts"| Browser
    Build["Build<br/>vite.config.js launch-slot check"]:::framework -->|"puts one slot in head"| Fs
    classDef entity fill:#FF8C00,stroke:#333,color:#000
    classDef usecase fill:#FFD700,stroke:#333,color:#000
    classDef adapter fill:#90EE90,stroke:#333,color:#000
    classDef framework fill:#87CEEB,stroke:#333,color:#000
```

| Component | Responsibility | Public interface | traces | Purity |
| --- | --- | --- | --- | --- |
| OpenFileInGrsmd: the launcher main flow (`Open-Grsmd.ps1`) | Hand the parameters over to the program. Without the program, check inputs, write the copy, start the browser, wait and delete. | The command line of 5.1 | UC-1 | non-pure |
| `OpenFileInGrsmd` (`Grsmd.cs`) | Check inputs, start the save helper when the target is eligible, write the copy and start the browser | The command line of the program (5.1) and the report (5.3) | UC-1 | non-pure |
| Opener (`Grsmd.cs`) | Resolve the registered pair, start the program for the target and exit | `GRSMD.exe <file>` at the installed path (5.1), `OpenWithLaunch` (5.3) | FR-L82, FR-L83 | non-pure |
| Registration script (`Register-Grsmd.ps1`) | Register Markdown, publish the program and opener, list planned changes and remove launch artifacts | `-Plan`, `-Remove` and the per-user registration of 5.3 | FR-L39, FR-L41, FR-L42, FR-L59, FR-L81, FR-L84 to FR-L87 | non-pure |
| `LaunchPage` (`Grsmd.cs`) | Find the launch slot and the `connect-src` rule in a build; make the launch block; write the copy | `HasSlot`, `CanLink`, `BlockOf`, `LinkedFolderAttributeOf`, `WriteTo` | FR-L06, FR-L07, FR-L10 | pure except `WriteTo` |
| Save helper (`SaveServer` and `TargetFile` in `Grsmd.cs`) | Serve the one target file and delete the copy at the end of the wait | The loopback HTTP of 5.3 | UC-1, UC-2 | non-pure |
| `PathLinks` (`Grsmd.cs`) | Identify links from parent folders and from handles opened without following reparse points | `On`, `HasOther`, `ReadTag`, `IsLinkTag`, `CheckIsLink` | FR-L64, FR-L76 | semi-pure-mutable |
| `CopyFolder`, `WrittenCopy` (`Grsmd.cs`) | Name, sweep and create the copies, and keep the copy of a run open until the deletion | `Write`, `TryDelete`, `DeleteInTries` | FR-L07, FR-L08, FR-L15 | non-pure |
| `LinkedFolder`, `WideFolders`, `LinkedCopies` (`Grsmd.cs`) | Find a linked file by the place that Windows reports, refuse the folders of FR-L77, and keep the copies of the linked files until the last page of each has closed | `NamesOf`, `PathOf`, `Take`; `OfThisPc`; `Open` | FR-L75 to FR-L78 | non-pure |
| Launch block rules (in the script) | Turn a file name and bytes into the launch block text; find the launch slot in the bytes of a build; turn a path into a URL | `New-LaunchBlock(Name, FullPath, GrsmdUrl, Bytes)` returns the block text; `Get-FileUrl(FullPath)` returns the `file:` URL of a path, or an empty text; `Find-LaunchSlot(Html)` returns the byte offset of the slot inside `<head>`, or -1 | FR-L06, FR-L07, FR-L10, FR-L33, FR-L34 | pure |
| `readLaunchBlock` (`earlyInput.ts`) | Turn a launch block element into `{name, path, bytes}` or `null` | `readLaunchBlock(block)`; `isLaunchBlock(element, head)` returns a boolean | FR-G02, FR-G04, FR-G08 | semi-pure-immutable (reads the element) |
| `readGrsmdUrl` (`earlyInput.ts`) | Turn a launch block element into the `file:` URL of `GRSMD.html` or `null` | `readGrsmdUrl(block)` | FR-G12, FR-G13 | semi-pure-immutable (reads the element) |
| Receiver (`boot.ts`) | Take the block at start, remove the block, keep the file (and the file's full path) as the early drop, keep the URL of `GRSMD.html` for the page | `takeEarlyInput()`, `grsmdUrl` | FR-G02, FR-G03, FR-G05, FR-G07, FR-G08, FR-G13, FR-G14 | non-pure |
| GRSMD core (the drop path of `UIController`) | Open the early drop with every check of a drop (main spec INV-11, INV-17, INV-18, INV-21) | The drop path of the main spec | FR-G11 | non-pure |
| SaveOverTargetFile: [Save] (`UIController.saveFromButton`) | While a launched document has neither a link nor a file handle, put the full path on the clipboard. Then save as Ctrl+S does (main spec INV-105) | `saveFromButton()` | UC-2 | non-pure |
| [New Tab] (`UIController._openNewTab`) | Open `GRSMD.html` by the URL of the launch block, else the address of the tab | `_openNewTab()` | FR-G12 | non-pure |
| `launchSlotError` (`vite.config.js`) | Say what is wrong with the slot in a built HTML text, or null | `launchSlotError(html)` returns a string or null | FR-G01, FR-G06 | pure |

### 4.3 File Structure

```text
launcher/
  Open-Grsmd.ps1          the launcher (FR-L01 to FR-L38, FR-L49, FR-L68, FR-L70, FR-L88)
  Register-Grsmd.ps1      Markdown registration, optional build, opener installation and removal (FR-L39 to FR-L48, FR-L59, FR-L61 to FR-L63, FR-L71, FR-L74, FR-L81, FR-L84 to FR-L87)
  Grsmd.cs                source of the program and opener (FR-L50 to FR-L58, FR-L60, FR-L64 to FR-L69, FR-L71 to FR-L73, FR-L75 to FR-L78, FR-L80, FR-L82, FR-L83, FR-L89)
  grsmd.ico               the icon of the program and the opener
  logo/                   the drawings of the icon (not delivered)
  GRSMD.html              placed by the user (ignored by git)
  grsmd-launcher-personal-help.md   written by the launcher (ignored by git, PL-16 to PL-18)
%LOCALAPPDATA%\grsmd-launcher\
  grsmd-<fingerprint>.exe   the program (5.3)
  GRSMD.exe               the opener (5.3)
  grsmd-save-helper-<source hash>.exe   built by the registration of the version before the program
  .grsmd-build-<32 hex>.exe            installation stage for the program or the opener (5.3)
%TEMP%\grsmd-launcher\     temporary copies (outside the repository, PL-14)
%TEMP%\grsmd-report-<32 hex>.txt   the report of the program for the script (FR-L69)
<target folder>\
  .grsmd-<32 hex>.tmp    content being written
  .grsmd-<32 hex>.new    whole content for replacement or recovery
  .grsmd-<32 hex>.old    displaced content for verification or recovery
src/index.html            the launch slot before </head> (FR-G01)
src/js/earlyInput.ts      LAUNCH_BLOCK_ID, isLaunchBlock, readLaunchBlock, readGrsmdUrl (FR-G02, FR-G04, FR-G08, FR-G13)
src/js/boot.ts            the receiver takes the block (FR-G02 to FR-G05, FR-G08, FR-G13, FR-G14)
src/js/classes/UIController.ts   [Save] (FR-G09, FR-G10, main spec INV-105), [New Tab] (FR-G12, main spec INV-125)
src/js/classes/HoldMarkdownDocument.ts, CodeEditController.ts   pathToOffer, isSavedByDownload (FR-G09, FR-G10)
vite.config.js            LAUNCH_SLOT, launchSlotError, the launch-slot plugin (FR-G01)
src/__tests__/launcher.test.ts       AT-LAUNCH-01 to 19, 33 to 35, 43, 52, 53, 56, 58 to 64, 66 to 70, 83 to 83e, 136: static checks and script runs
src/__tests__/launcherRegistration.test.ts  registration, planning, removal and AT-LAUNCH-130 to 132, 140 to 142
src/__tests__/launchProgram.test.ts  AT-LAUNCH-94 to 98b, 133 to 135, 139: opening, script handover, opener dispatch and browser selection
src/__tests__/launcherLinkedFiles.test.ts  AT-LAUNCH-99 to 99g: the linked files
src/__tests__/saveHelper.test.ts     the requests, the state tables and the replacement of the save helper
src/__tests__/saveHelperGuards.test.ts   request and replacement safeguards and AT-LAUNCH-143
src/__tests__/saveHelperLife.test.ts the life of the save helper, the start without the program and AT-LAUNCH-137
src/__tests__/launcherBrowser.test.ts the script's browser selection (AT-LAUNCH-138, 139a)
src/__tests__/helpers/launcherRuns.ts, HelperChecks.cs   shared test support, isolated installation fixtures and the program that steps the state tables
src/__tests__/launcherLinkWiring.test.ts   AT-LLK-07, AT-LLK-08: the page's link to the save helper
src/__tests__/launchBlock.test.ts    AT-LAUNCH-20 to 32, 36, 47 to 49: the block, the receiver, the slot
src/__tests__/UIController.saveButton.test.ts   AT-LAUNCH-37 to 39, 45, 46: [Save]
src/__tests__/UIController.documentLinks.test.ts   AT-LAUNCH-50, 51: [New Tab]
e2e/launcher.e2e.js       AT-LAUNCH-40 to 42, 44, 44b, 54, 55, 65, 85 to 93, 100: the copy opened in a browser, [Save], [New Tab], the pictures next to the file
```

### 4.4 Domain Model

**Launch block** (5.3): one element with the file values and the optional link.

| Value | Where | Type | Meaning | traces |
| --- | --- | --- | --- | --- |
| name | attribute `data-name` | Base64 of the UTF-8 bytes of the target file's name (no folder) | The file name the drop path uses (classification by extension, Save as name) | FR-G02 |
| path | attribute `data-path` | Base64 of the UTF-8 bytes of the target file's full path | What [Save] puts on the clipboard (FR-L10, FR-G08, FR-G09) | FR-L10, FR-G08, FR-G09 |
| last modified | attribute `data-last-modified` | Decimal digits: the milliseconds since 1970-01-01 UTC | The time that the file information of GRSMD shows (FR-L36, FR-G15) | FR-L36, FR-G15, FR-G16 |
| GRSMD URL | attribute `data-grsmd-url` | Base64 of the UTF-8 bytes of the `file:` URL of `GRSMD.html` | What [New Tab] opens (FR-L33, FR-G12) | FR-L33, FR-L34, FR-G12, FR-G13 |
| bytes | element text | Base64 of the target file's bytes | The file's content, unchanged | FR-L07, FR-G02 |
| port | attribute `data-link-port` | Decimal integer from 1 to 65535 | Loopback port of the save helper | FR-L50 |
| key | attribute `data-link-key` | 64 lower case hexadecimal digits | Capability for the port and the one target file | FR-L50, FR-L58 |
| folder | attribute `data-link-folder` | Base64 of the UTF-8 names from the folder of the first file to the folder of the target file, with `/` between the names. Empty in the first file | Tells the page that the program opens links, and from where the names of a request start | FR-L75 |

**Registered launch pair** (5.3): a source fingerprint selects the program in the private program folder, and the full path selects the original `GRSMD.html` of that registration. `OpenWithLaunch` holds both values in one snapshot. The opener uses a second snapshot only for the process-start retry of 5.1.

**Launcher run** (a straight sequence, no loops back):

```mermaid
stateDiagram-v2
    [*] --> Checking : run
    Checking --> Failed : file, GRSMD html, slot or browser missing, too large, KeepSeconds under the floor
    Checking --> Writing : inputs valid
    Writing --> Failed : cannot write
    Writing --> Starting : old copies swept, copy written
    Starting --> Failed : browser not found or not started
    Starting --> Waiting : browser started or NoStart
    Waiting --> Done : KeepSeconds passed or Ctrl+C, copy deleted
    Waiting --> Stopped : window closed
    Failed --> [*] : exit 1
    Done --> [*] : exit 0
    Stopped --> [*] : copy left for the next sweep
```

| State | Responsibility | traces |
| --- | --- | --- |
| Checking | Read every input before the launcher writes anything | FR-L03, FR-L04, FR-L06, FR-L16, FR-L18, FR-L19, FR-L35, FR-L88, FR-L89 |
| Writing | Sweep old save files (the program) and old copies, write the personal help, start the save helper when eligible (the program) and write the copy | FR-L07, FR-L08, FR-L27, FR-L32, FR-L50, FR-L55, FR-L57 |
| Starting | Start the browser, or print the path of the copy with `-NoStart` | FR-L09, FR-L12 |
| Waiting | Wait `KeepSeconds` | FR-L11, FR-L24 |
| Done | End with exit code 0. The holder of the copy deletes the copy at the applicable time. | FR-L11, FR-L15, FR-L30 |
| Failed | Print the error and end with exit code 1 | FR-L13, FR-L15 |
| Stopped | End without the deletion (a closed window); a later run sweeps the copy | FR-L08 |

The diagram holds for the script and for the program. In the program, the state machine of the save helper (5.3) takes the place of `Waiting` for a linked launch. While the program of the script's sources exists, the script only starts that program and prints the report. The opener finishes at process creation or at a reported failure and never reaches the copy-writing or waiting steps. The script, program and opener use straight sequences for launch, with the single bounded retry of 5.1 for the opener.

The receiver passes the optional link with the existing early input (main spec 3.3 11-g). The page follows the link through the state machine of main spec 11-z. A lost link has no reconnection.

### 4.5 Behavior

traces: UC-1, UC-2

```mermaid
sequenceDiagram
    participant U as User
    participant L as Script
    participant H as Program
    participant F as Temp folder
    participant B as Browser
    participant R as Receiver boot.ts
    participant C as GRSMD core
    alt program exists
        U->>L : Open-Grsmd.ps1 note.md
        L->>H : start with the parameters and a report ID
        H->>H : check file, size, GRSMD html, slot
        H->>H : listen on loopback and make the key
        H->>F : sweep old copies and write copy with launch block
        H->>B : open copy
        H->>L : report
        L->>U : message
    else program missing
        U->>L : Open-Grsmd.ps1 note.md
        L->>L : check file, size, GRSMD html, slot
        L->>F : sweep old copies and write copy with launch block
        L->>B : open copy
        L->>U : message
    end
    B->>R : parse head and take launch block
    C->>R : takeEarlyInput
    opt launch block supplies a link
        C->>H : GET /link
    end
    C->>C : open as a dropped file
    alt linked
        U->>C : Save
        C->>H : GET /read and POST /write
        H->>F : delete copy after KeepSeconds
    else without a link
        U->>C : Save
        C->>U : save dialog or download
        L->>F : delete copy after KeepSeconds
    end
```

For a registered Markdown double-click, Explorer starts the program with the target and the explicit page path from the Markdown command of 5.3, or starts the existing script command when registration uses the fallback. A normal program double-click starts no opener or PowerShell process and produces the same launch messages.

For manual Open with, Explorer passes the target to the opener. The opener reads the registered pair, starts the program with the target and explicit page path, and exits. The program joins the launch flow at the input checks. An eligible `.json` opens through the existing code-document path and Ctrl+S saves to the original while linked, as for Markdown. The usual file-type and binary refusals, 5 MiB limit, linked-file rules and save-conflict checks apply. The save helper's `/open` route remains limited to `.md` and `.markdown`.

### 4.6 Decisions

**Compared with the smallest launcher (ADR-L0).** The smallest launcher checks the file, writes the copy, opens the copy and deletes the copy after a wait. What the launcher adds, and why:

| Added part | Reason | Without the part |
| --- | --- | --- |
| The launch slot and the slot's build check (FR-L06, FR-G01, FR-G06) | Tells an older `GRSMD.html` apart before the launcher writes anything (ADR-L4) | An old build opens empty and the old build silently drops the file |
| `-GrsmdPath` (FR-L05) | PL-4: the build may be elsewhere | The build must be next to the script |
| `-Browser` (FR-L09, FR-L16) | PL-7 | Only the `.html` association |
| The full path in the block (FR-L10, FR-G08) and [Save] (FR-G09, FR-G10) | PL-5, PL-19 to PL-22: saving over the file in one paste | The user types the path in Save as |
| The URL of `GRSMD.html` in the block (FR-L33, FR-G12) | RL-12: [New Tab] after the copy is gone | [New Tab] shows "file not found" |
| The sweep of old copies (FR-L08) | PL-13: a closed window leaves the document on disk | Left copies stay until the user empties the temp folder |
| The delete time in the name (FR-L07) | Overlapping runs (ADR-L8) | A short run deletes a copy a browser has not read yet |
| Deletion on an error and on Ctrl+C (FR-L15) | PL-13: the document stays on disk no longer than needed | A stopped run leaves the copy |
| The floor of `KeepSeconds` with a browser (FR-L18, 5.1) | Review 1 (M2): the browser reads the copy after `Start-Process` returns | `-KeepSeconds 0` deletes the copy before the browser reads the copy |
| `-NoStart` (FR-L12, FR-L26) | The tests run without a browser window | No automatic test of the copy |
| The personal help (FR-L27 to FR-L29) | PL-16 to PL-18: the temp folder is outside the launcher's folder (PL-14); the user keeps the temp folder's path where the launcher is | The user must know where `%TEMP%` is |


| ID | Status | Context | Decision | Consequences | Decided by |
| --- | --- | --- | --- | --- | --- |
| ADR-L0 | Accepted | The smallest launcher that meets GL-1 to GL-3: check the file, write the copy, open the copy, delete the copy after a wait | Start from that and add only what a ruling or a failure needs (the table above) | Each added part has a reason | Session, review 1 (L12) |
| ADR-L1 | Accepted | The PC cannot feed Pages without a network request or a web-reachable entry | Use `GRSMD.html` kept on the PC | OS-L3. Updates of GRSMD are the user's (download a newer build) | Owner, PL-1 |
| ADR-L2 | Accepted | Clipboard hand-over needs a manual paste, loses the name and can stay in clipboard history | Do not use the clipboard for the content | - | Owner, PL-2 |
| ADR-L3 | Accepted | `window.name` crosses into the next web site in Edge and Chrome when the page does not clear `window.name` (measured, A.5) | Temporary copy with a launch slot, replaced by a non-executing launch block | No new input entry, nothing left in the browser, works in every browser. Costs: L-2, L-3 | Owner, PL-3 |
| ADR-L4 | Accepted | PowerShell must find the slot without parsing HTML, and the launcher must tell an old build apart | A fixed HTML comment, checked once in `<head>` by the build | FR-L06, FR-G01. The comment never reaches the DOM's scripts | Session, under PL-3 |
| ADR-L5 | Accepted | The content must not end the block early (`</script>`) and the bytes must survive any encoding | Base64 for the bytes and the name | Base64 has no `<`; the decoded bytes are the file's bytes (BOM and line endings kept, main spec INV-38) | Session |
| ADR-L6 | Accepted | The copy must outlive the browser's first read, and the content must not stay on disk | Wait `KeepSeconds` (the default and the floor of 5.1) in the script, then delete in a `finally` block (also on an error and on Ctrl+C); sweep old copies before writing | L-2, L-4 | Owner, PL-6, PL-13 and PL-14 (the place) |
| ADR-L9 | Accepted | With the copies under `%TEMP%` (PL-14), the user may not find the folder | The launcher writes `grsmd-launcher-personal-help.md` next to the launcher on each run (only when the help's text changes): the full path, how to open the folder, `Get-Help`. Nothing of the opened files | L-7. Ignored by git | Owner, PL-16 to PL-18 |
| ADR-L8 | Accepted | Runs with different `KeepSeconds` can overlap: a sweep by file age would delete the copy of a run that still waits | Each copy's name carries the copy's own delete time; the sweep deletes only copies whose time has passed | FR-L07, FR-L08. The sweep never deletes a name without the time (not a copy) | Session, review 1 (L1) |
| ADR-L10 | Accepted | A page cannot open the save dialog at a path (`showSaveFilePicker` takes only a handle or a well-known folder; `suggestedName` is a name), and any later copy replaces a path put on the clipboard at launch (the owner's manual check) | The launcher passes the full path in the block (`data-path`); GRSMD's [Save] puts the path on the clipboard when the user presses [Save] while the document has neither a link nor a file handle (main spec INV-105) | The page holds the full path in memory until the first save (5.3); L-6. The launcher no longer touches the clipboard | Owner, PL-19 to PL-22 |
| ADR-L11 | Accepted | The launcher deletes the copy after `KeepSeconds`, and [New Tab] opened the address of the copy (defect R7) | The launcher passes the place of the original `GRSMD.html` in the block. The value is the `file:` URL, not the path: the launcher already makes such URLs with .NET, which escapes `#`, `%` and non-ASCII characters, so GRSMD needs no path rules of Windows. The URL is optional: a path without a URL, and an older launcher or an older `GRSMD.html`, keep working with the former [New Tab] | The page holds the place of `GRSMD.html` in memory until the tab closes (5.3); L-8. The copy on disk holds the place too, under the limits of L-2 | Owner, RL-12 (the form: session) |
| ADR-L12 | Accepted | A double-click starts a program without a console, and PowerShell alone shows a black window for the whole wait | Without the program (ADR-L14), the registered command runs the launcher under `conhost.exe --headless`, a part of Windows, so the launcher needs no further file | The launcher shows an error in a window (`-ErrorWindow`). If a later Windows drops the switch, a small program takes the place of `conhost.exe` | Session, trial of 2026-12-26 |
| ADR-L7 | Accepted | The core already opens a dropped file with all the core's checks | The receiver hands the launch file over as an early drop | GL-2 holds by construction. No second open path | Session |
| ADR-L13 | Accepted | A page has no right to write a file the user has not given the page. | A loopback save helper writes the one file that the launcher opened. Registration builds the helper locally after consent. | A waiting PowerShell would use more memory per document and keep the caller waiting. Delivering the page from a server would lose the pictures next to the document and [New Tab]. A remembered handle could reach other local pages. Delivering a built program would bring a Windows warning for each version. | Direct saving decision |
| ADR-L14 | Accepted | The start of PowerShell takes about half of the time of a launch, and handing a key from PowerShell to the save helper made a launch 0.3 s longer. The user wants a fast double-click and saving without a dialog at once | The program opens and saves the file in one process. The script stays as the way back and hands over to the program | The key stays inside one process, so the named pipe is gone. The program repeats the checks of the script, and the tests run the same cases on both. The script gets the lines through a report file, because a program that takes the output handles of the caller would keep the caller waiting | Owner, EX18, 2027-01-01 |
| ADR-L15 | Accepted | A linked `.md` file asked for a folder, although the program can already read next to the opened file. A page that could read and write every file of a folder would be worth more to an attacker than a page with one file | The page can only ask the program to open a file. The program makes a separate page for the file, with a new key, as for a double-click. The place that Windows reports for the opened file decides, not the text of the path | A key stays good for one file. A file that the program refuses goes the former way, so no link gets worse than before. Each linked file costs one copy of `GRSMD.html` in the temp folder until the deletion of the copy | Owner, EX22, 2027-01-01 (the form: session) |

**Permanent Open with path (FR-L81 to FR-L87).** The owner chose a checked copy of the program as the opener on 2027-01-01 ("the user opens a file by picking the .exe by hand"). Explorer can keep the same executable path across updates. A full program at that path would hold the executable open for the life of a tab and complicate replacement. Keeping a private copy of `GRSMD.html` beside the executable would also change the original page used for New Tab and personal help. The opener adds one process start to manual Open with. The Markdown command keeps the direct path of ADR-L14.

---

## 5. Specification

### 5.1 Configuration

```text
Open-Grsmd.ps1 [-Path] <string> [-GrsmdPath <string>] [-Browser Default|Edge|Chrome|Firefox]
               [-KeepSeconds <0..3600>] [-NoStart]
```

| Name | Type | Default | Range | Meaning |
| --- | --- | --- | --- | --- |
| `-Path` (position 0, mandatory) | string | - | - | The target file (FR-L02) |
| `-GrsmdPath` | string | Adjacent `GRSMD.html` for the script and the direct program | - | The GRSMD build to copy (FR-L05); the opener supplies the registered page path explicitly |
| `-Browser` | `Default`, `Edge`, `Chrome`, `Firefox` | `Default` | The four values | The browser selection below (FR-L09, FR-L16) |
| `-KeepSeconds` | int | 30 | 0 to 3600; at least the "Minimum KeepSeconds With a Browser" unless `-NoStart` (FR-L18) | The time before the launcher or save helper deletes the copy (FR-L07, FR-L11, FR-L15). Zero opens the file without a link. |
| `-NoStart` | switch | off | on, off | Do not start a browser, do not look `-Browser` up (FR-L12, FR-L16) |
| `-ErrorWindow` | switch | off | on, off | Show an error in a window too (FR-L38). The parameter is not a part of the promise of FR-L37 |
| Maximum Target Size | bytes | 5,242,880 (5 MiB; main spec CON-08, `CONFIG.fileDrop.maxBytes`) | Fixed | The largest target file (FR-L04, FR-L17, CON-L7) |
| Minimum KeepSeconds With a Browser | seconds | 5 | Fixed | The floor of `-KeepSeconds` when a browser starts (FR-L18) |
| Link End Grace | seconds | 5 | Fixed | Earliest exit after the last link closes (L-4) |
| Linked Files Limit | files | 32 | Fixed | The largest number of linked files that the pages of one start hold at once (FR-L78) |
| Connection Limit | connections | 32 | Fixed | The largest number of connections that the save helper holds at once (FR-L80) |
| Save Turn Limit | seconds | 10 | Fixed | The longest wait of a save for the turn (FR-L52) |
| Request Time Limit | seconds | 30 | Fixed | Time for a complete HTTP request to arrive (5.3) |
| Report Time Limit | seconds | 30 | Fixed | Longest wait of the script for the report of the program (FR-L70) |
| Sweep Margin | seconds | 60 | Fixed | Time that the program adds to `KeepSeconds` in the name of the copy, for the start of the browser (FR-L07) |
| Program Ready Limit, 100 KiB | seconds | 0.2 | Fixed | The longest time from the start of the program to a copy that is ready for the browser (NFR-L8, provisional: OPI-15) |
| Run Time Limit, 100 KiB | seconds | 1.0 | Fixed | The longest run for a 100 KiB file (NFR-L01) |
| Run Time Limit, 5 MiB | seconds | 2.0 | Fixed | The longest run for a 5 MiB file (NFR-L01) |
| Launch Slot Size Limit | bytes | 200 | Fixed | The largest growth of the build for the launch slot and the explaining comment (NFR-L06) |
| Build Gzip Limit | kB | The gzip limit of the build in the main spec (since the spelling checker) | Fixed | The largest gzip size of the build (NFR-L7) |

The program takes the same five parameters with the same meanings, in any order:

```text
grsmd-<fingerprint>.exe [-Path] <string> [-GrsmdPath <string>] [-Browser Default|Edge|Chrome|Firefox]
                        [-KeepSeconds <0..3600>] [-NoStart] [-ReportId <32 lower case hex digits>]
```

| Invocation | Page and execution |
| --- | --- |
| Either executable with `-SelfCheck` alone | Run the check of FR-L71 before resolving the role, reading registration or processing a document. |
| Installed `GRSMD.exe` with one ordinary positional file argument | Use the opener role and pass the registered page as explicit `-GrsmdPath`. |
| Direct program launch with `-GrsmdPath` | Use the supplied page path. |
| Direct program launch without `-GrsmdPath` | Use `GRSMD.html` adjacent to the executable (AT-LAUNCH-94g). |
| `Open-Grsmd.ps1` | Use the supplied page or `GRSMD.html` adjacent to the script, and pass the path explicitly when handing over to the program (FR-L70). |

The opener role requires both the installed directory and the name `GRSMD.exe`. Explicit launches keep the program's command line. `-ReportId` names the report of FR-L69 and falls outside the promise of FR-L37. The program ignores a `-ReportId` of another form. For an incorrect command line, the program ends with LMSG-35.

**Opener dispatch.** For a manual launch the opener first refuses administrator rights, then reads and validates one snapshot of `OpenWithLaunch` under 5.3. The opener starts the fingerprinted executable by full path with literal Windows argument quoting for `-GrsmdPath` and the target. Process creation uses no shell, PowerShell, inherited caller handles or caller working directory. If cleanup removes the selected executable before process creation, the opener reads the value once more and retries only if the pair changed and the new pair passes validation. The opener exits as soon as process creation succeeds. The program handles the document, the page, New Tab, personal help and browser startup.

**Browser selection.** With `-NoStart` the launcher and program skip browser lookup and startup. `Default` uses the Windows `.html` default action, and an explicit browser uses FR-L16 with the `file:///` URL of the copy. The program asks Windows for the executable for that same default action. If the executable is the console host of Windows (`conhost.exe`), then the program asks for the command too, and a command with `Open-Grsmd.ps1` identifies GRSMD. A target file with the name of a temporary copy (FR-L07) identifies GRSMD without a lookup, because the default action has then handed a copy back. The PowerShell launcher reads `ProgId` from `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.html\UserChoice`. With no user choice, the launcher reads the default value of `HKEY_CLASSES_ROOT\.html`. The launcher reads the selected ProgId's `shell\open\command` default value under `HKEY_CLASSES_ROOT`, including for an `Applications\<name>.exe` ProgId. The registered command for `Open-Grsmd.ps1`, the fingerprinted program and `GRSMD.exe` identify GRSMD. An unreadable lookup or a lookup that gives no GRSMD command uses the Windows default action for the copy.

When the lookup identifies GRSMD, the launcher and program try Edge, Chrome and Firefox in that order. For each browser, the two programs look for an existing executable under `App Paths` (FR-L16), current user first and then the machine. The PowerShell launcher skips unreadable entries and non-string values during lookup. Both programs skip a candidate that names GRSMD and open the copy's `file:///` URL with the first browser that qualifies. If no browser qualifies, both programs report LMSG-19 with the reason of 5.4.

**Registration switches.** `Register-Grsmd.ps1` takes `-Remove` (FR-L42) and `-Plan` (FR-L41). FR-L43, FR-L44 and FR-L79 also apply to a registration plan. With sources and a compiler available, without administrator rights and with no `%` in the program path, the plan lists `Ask, then build  <path of the program>` when the program is missing. The plan shows the opener stage, backup, registered pair, retained files and cleanup. For Open with and program-folder cleanup, the plan treats reparse points conservatively because the tag query can require a compiler process. Each differing fallback value follows `Without the program: `. When the build cannot run and no candidate exists, the plan shows the script command and the handling of any previous manual installation, with no proposed builds or obsolete-program sweep. A removal plan lists the files, values and conditional application-key removal of 5.3. The plan asks no question, starts no process and makes no change.

**Exit codes.** Both scripts and both executable roles use 0 for success and 1 for a fatal error. The opener reports process-creation success independently of the document launch outcome. The registration script treats an applied Markdown fallback and a removal with locked files as completed operations (5.4).

### 5.2 UI Elements Map

The launcher's own words are English ASCII. The program gives the same words as the script. On the standard error, an error of the program starts with `Grsmd: ` instead of `Open-Grsmd: `. Each message of an error or a warning says what happened and then what the user can do. The owner decided the words of LMSG-32, LMSG-33, LMSG-34 and LMSG-38 (ruling EX23) and of the second sentence of LMSG-37 (ruling RM1), and reviews the others later (ruling ET1, provisional: OPI-16). A `<reason>` is the system's message, in the language of Windows, without the full stop at the end. Normal lines go to the output stream. Warnings go to the warning stream (PowerShell shows the warnings with PowerShell's own word for "WARNING", in the language of Windows, and may wrap a long line) and the run goes on. The launcher writes errors as one line to the standard error of the process (`[Console]::Error`, not the PowerShell error stream: `$Error` does not get the errors) and the run ends with exit code 1. The rows hold messages only, so the column of the ruling record stays empty.

| Wording ID | Screen | Part | Name (`text`) | Ruling Record or Provisional Mark | traces |
| --- | --- | --- | --- | --- | --- |
| LMSG-1 | Terminal | Output stream | `Opened in GRSMD: <full path of the target file>` |  | FR-L23 |
| LMSG-2 | Terminal | Output stream | With a link: `Press [Save] in GRSMD to save over the file.` Without a link: `To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.` |  | FR-L21 |
| LMSG-3 | Terminal | Output stream | `Temporary copy: <full path of the copy>` |  | FR-L12 |
| LMSG-4 | Terminal | Output stream | With the program: `The temporary copy is deleted in <KeepSeconds> s.` Without the program: `The temporary copy is deleted in <KeepSeconds> s (Ctrl+C deletes it now).` |  | FR-L24 |
| LMSG-5 | Terminal | Console, written directly (shows after Ctrl+C too) | `Deleted the temporary copy: <full path of the copy>` |  | FR-L30 |
| LMSG-6 | Terminal | Output stream | `Deleted an old temporary copy: <full path of the copy>` |  | FR-L31 |
| LMSG-7 | Terminal | Warning stream | `Could not delete an old temporary copy: <path>. GRSMD tries again the next time you open a file.` |  | FR-L20 |
| LMSG-8 | Terminal | Warning stream | `Could not delete the temporary copy: <path>. GRSMD tries again the next time you open a file.` |  | FR-L25 |
| LMSG-9 | Terminal | Warning stream | `Could not write <path of the personal help>: <reason>. Your file opens anyway.` |  | FR-L29 |
| LMSG-10 | Terminal | Standard error | `Open-Grsmd: File not found: <path>. Check the name and the folder.` |  | FR-L03 |
| LMSG-11 | Terminal | Standard error | `Open-Grsmd: This is a folder: <path>. Open a file in it.` |  | FR-L03 |
| LMSG-12 | Terminal | Standard error | `Open-Grsmd: The file is too large: <path>. GRSMD opens files up to 5 MB.` |  | FR-L04 |
| LMSG-13 | Terminal | Standard error | `Open-Grsmd: Could not read <path>: <reason>. Close other programs that use the file, then try again.` |  | FR-L35 |
| LMSG-14 | Terminal | Standard error | `Open-Grsmd: GRSMD.html not found: <path>. Put it back, or run Register-Grsmd.ps1 again from its new folder.` |  | FR-L19 |
| LMSG-15 | Terminal | Standard error | `Open-Grsmd: -KeepSeconds is too small. Give 5 or more, or add -NoStart.` |  | FR-L18 |
| LMSG-16 | Terminal | Standard error | `Open-Grsmd: This GRSMD.html is too old: <path>. Download the newest one.` |  | FR-L06 |
| LMSG-17 | Terminal | Standard error | `Open-Grsmd: Could not write the temporary copy in <folder>: <reason>. Check the folder and the free space, then try again.` |  | FR-L13 |
| LMSG-18 | Terminal | Standard error | `Open-Grsmd: <Edge or Chrome or Firefox> was not found. Install it, or choose another browser with -Browser.` |  | FR-L16 |
| LMSG-19 | Terminal | Standard error | `Open-Grsmd: Could not start the browser: <reason>. Choose a default browser in the Windows Settings, then try again.` | Use the reason of 5.4 when GRSMD is the HTML default and no browser qualifies | FR-L13, FR-L88 |
| LMSG-20 | Browser | Console of GRSMD | `GRSMD: the launch file could not be read.` |  | FR-G07 |
| LMSG-21 | Window | Message, with the title `GRSMD` | `<the error of LMSG-10 to LMSG-19, LMSG-30 or LMSG-41 without "Open-Grsmd: " or "Grsmd: ">` |  | FR-L38, FR-L69, FR-L83 |
| LMSG-22 | Terminal | Output stream | `Windows now offers GRSMD for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.` |  | FR-L45 |
| LMSG-23 | Terminal | Output stream | `Windows no longer offers GRSMD for .md and .markdown files. To add GRSMD again, run the script without -Remove.` |  | FR-L42 |
| LMSG-24 | Terminal | Output stream | `Nothing was changed. To make the changes, run the command without -Plan.` |  | FR-L41 |
| LMSG-25 | Terminal | Standard error | `Register-Grsmd: File not found: <path>. Put Register-Grsmd.ps1, Open-Grsmd.ps1 and GRSMD.html in one folder, then try again.` |  | FR-L43 |
| LMSG-26 | Terminal | Standard error | `Register-Grsmd: The path of the folder has a % sign: <folder>. Copy the files to another folder, then try again.` |  | FR-L44 |
| LMSG-27 | Terminal | Standard error | `Register-Grsmd: Could not change the settings of your Windows account: <reason>. Run the command again.` |  | FR-L47 |
| LMSG-28 | Terminal | Warning stream | `Could not open the Windows Settings: <reason>. Open them yourself, and choose GRSMD for .md under Default apps.` |  | FR-L45 |
| LMSG-29 | Terminal | Warning stream | `Could not tell the Explorer about the change: <reason>. Sign out of Windows and sign in again.` |  | FR-L48 |
| LMSG-30 | Terminal | Standard error | `Open-Grsmd: Could not open the file: <reason>. Try again.` |  | FR-L49 |
| LMSG-31 | Terminal | Warning stream | `Could not connect Save to the file: <reason>. Save will ask where to save.` |  | FR-L55, FR-L70 |
| LMSG-32 | Terminal | Prompt | `Build a small program on this PC? It opens .md files faster and lets Save write to your file without a dialog. It is made from Grsmd.cs by the C# compiler of Windows and is kept in <folder>. Nothing is downloaded. [y/N]` |  | FR-L61 |
| LMSG-33 | Terminal | Output stream | `Ready: GRSMD opens .md files with the new program and saves without a dialog.` |  | FR-L59 |
| LMSG-34 | Terminal | Output stream | `Not built. PowerShell opens .md files, and Save will ask where to save, as before.` |  | FR-L62 |
| LMSG-35 | Window | Message, report or standard error of the program | `Could not understand the command: <the wrong argument>. Check the command, then try again.` |  | FR-L66 |
| LMSG-36 | Terminal | Standard error | `Open-Grsmd: Could not read <path>: a name in it ends with a dot or a space. Rename it, then try again.` The program writes `Grsmd: ` at the start, and shows the rest in the window |  | FR-L73 |
| LMSG-37 | Terminal | Warning stream | `<reason>. Close all GRSMD tabs, then run this command again.` |  | FR-L42 |
| LMSG-38 | Terminal | Warning stream | `Could not prepare the program: <reason>. PowerShell opens .md files, and Save will ask where to save.` |  | FR-L59, FR-L71 |
| LMSG-39 | Terminal | Standard error | `Register-Grsmd: Other people may be able to change the files in <folder>. Copy the folder into your user folder, then run the script there.` |  | FR-L79 |
| LMSG-40 | Terminal | Output stream | `For other file types, choose <full path to GRSMD.exe> in Open with, then choose Always.` | Owner ruling 2027-01-01 | FR-L81; AT-LAUNCH-130, PRT-AM06 |
| LMSG-41 | Window, terminal | Message and standard error | `GRSMD is not ready for Open with. Run Register-Grsmd.ps1 again from your GRSMD folder.` | Owner ruling 2027-01-01 | FR-L83; AT-LAUNCH-133, AT-LAUNCH-135 |
| LMSG-42 | Terminal | Output stream | `Windows may remember file types you chose yourself. Choose another app for them in Windows Settings.` | Owner ruling 2027-01-01 | FR-L42, FR-L87; AT-LAUNCH-132, PRT-AM06 |
| LMSG-43 | Terminal | Output stream | `Open with still uses the previous installation of GRSMD.` | Owner ruling 2027-01-01 | FR-L86; AT-LAUNCH-131 |

Registration prints LMSG-40 on a separate line after LMSG-33 when opener publication succeeds. Removal prints LMSG-42 after LMSG-23. When opener publication cannot proceed and the previous opener and program named by `OpenWithLaunch` still exist, registration prints LMSG-43 after the applicable Markdown message. The opener uses the window of LMSG-21 even when Explorer provides no console.

### 5.3 Data Schema

| Format | Where | traces |
| --- | --- | --- |
| Launch slot | The build, once, inside `<head>` | FR-G01, FR-G06, FR-L06 |
| Launch block | The temporary copy, in place of the launch slot | FR-L07, FR-L10, FR-L33, FR-G02, FR-G04, FR-G08, FR-G13 |
| Personal help | `grsmd-launcher-personal-help.md` next to the launcher | FR-L27 |
| Registry values | `HKEY_CURRENT_USER`, written by `Register-Grsmd.ps1` | FR-L39, FR-L42, FR-L87 |
| Open with launch pair | `HKCU\Software\GRSMD`, `OpenWithLaunch` (`REG_SZ`) | FR-L81 to FR-L86 |
| Report | `%TEMP%\grsmd-report-<report ID>.txt` | FR-L69, FR-L70 |
| Save requests | `http://127.0.0.1:<port>` | FR-L51 to FR-L54, FR-L64, FR-L65 |
| Program | `%LOCALAPPDATA%\grsmd-launcher\grsmd-<fingerprint>.exe` | FR-L50, FR-L59, FR-L66, FR-L70 |
| Opener | `%LOCALAPPDATA%\grsmd-launcher\GRSMD.exe` | FR-L59, FR-L71, FR-L81 to FR-L83 |

**Launch slot** (in the build, once, inside `<head>`):

```html
<!--grsmd-launch-slot-->
```

**Launch block** (written by the launcher in place of the slot; one line):

```html
<script type="text/plain" id="grsmd-launch-file" data-name="BASE64_OF_UTF8_NAME" data-path="BASE64_OF_UTF8_FULL_PATH" data-last-modified="MILLISECONDS" data-grsmd-url="BASE64_OF_UTF8_FILE_URL" data-link-port="PORT" data-link-key="KEY" data-link-proof="PROOF" data-link-folder="BASE64_OF_UTF8_NAMES">BASE64_OF_FILE_BYTES</script>
```

- Base64 is the standard alphabet with padding (RFC 4648 section 4), no line breaks.
- `data-name` is the leaf name only (no folder): the name the drop path uses.
- `data-path` is the full path, for [Save] (FR-L10, FR-G08, FR-G09) and for the pictures next to the document. The page keeps the path in memory only (CON-03). For [Save], the page keeps the path until the save dialog has given a file. [Save] puts the path on the clipboard when the user presses [Save] while the document has neither a link nor a file handle (main spec INV-105). For the pictures, GRSMD takes the folder of the document from the path and keeps the folder until the next document, also after a save (main spec INV-143 (1)). The page loads a picture from the full address of the picture, and the text of a placeholder names the folder of a picture that waits. [Copy SVG] and [Copy PNG] give the URL of a picture as the document writes the URL (main spec INV-143 (6)); a copy of the shown text that the browser makes (Ctrl+C) can hold the full address of a picture. A block without `data-path` (an older launcher) gives no path.
- `data-last-modified` is the last write time of the target file, read before the bytes, as the milliseconds since 1970-01-01 UTC in decimal digits (FR-L36, FR-G15). A block without `data-last-modified` (an older launcher) gives no time, and GRSMD shows the time as unknown (FR-G16, main spec INV-89 (5)).
- `data-grsmd-url` is the `file:` URL of `GRSMD.html`, for [New Tab] (FR-L33, FR-G12). The place can hold the user's name, so the limits of `data-path` apply: the page keeps the URL in memory only, and uses the URL only as the address of a new tab. The URL never goes to the console, the page, the saved file or the network (main spec INV-125 (5)). Unlike `data-path`, the URL belongs to the tab, not to the document, and stays after a save, another drop and [Clear]. A block without `data-grsmd-url` (an older launcher, FR-L34) gives no URL.
- The receiver accepts the block only as a child of `<head>` with `type="text/plain"`: a document rendered later can never stand in for the block (the document does not exist yet when the receiver runs, and GRSMD drops ids that start with `grsmd-` from documents, main spec INV-81 (5)).

- `data-link-port`, `data-link-key` and `data-link-proof` occur together or the launcher omits all three. The port is decimal, from 1 to 65535. The key and the proof have 64 lower case hex digits each. The key and the proof appear on disk only in the copy. The page takes a program for the save helper only after `/link` has answered with the proof: the program can end before the page begins, and another program can then get the port (main spec INV-150 (9)). The program gives access to the copy only to the current user and SYSTEM. The page uses the key in the `X-Grsmd-Key` header.
- The program inserts ` http://127.0.0.1:<port>` at the end of the single `connect-src` directive of the CSP meta element in the copy.
- `data-link-folder` comes only with a port and a key, and is missing if Windows does not describe the folder of the file. A block without `data-link-folder` (an older program) opens no links. An unreadable value counts as missing.

**Name of the program.** The fingerprint is the SHA-256, in 64 lower case hex digits, of the bytes of `Grsmd.cs` followed by the bytes of `grsmd.ico`, both next to the script. A changed source gives another name, so the script never starts a program of another version. If a source is missing, then the script opens the file without the program.

**Report.** The script starts the program through the Windows shell with the system directory as the working directory, and passes a new random report ID. The program writes the UTF-8 text `grsmd-report-<report ID>.txt` in the user's temporary folder: first the lines `warning <text>`, then the lines `output <text>`, or one line `error <text>`. The report gets the name when the report is whole. The script reads and deletes the report. The script marks the report ID before starting the program and keeps the mark through handover cleanup, with Windows releasing the mark if the script is stopped. Removal and the plan of a removal skip both the report and the `.part` file of the report while the ID is marked. The report holds paths and the words of 5.2 only (FR-L58). Without a report ID, the program writes the outputs to the standard output and the rest to the standard error, in UTF-8.

**HTTP on loopback.** The request has a `Host` of `127.0.0.1:<port>` and a file-page `Origin` (`null` or `file://`). The helper accepts only the exact routes and methods below. An unauthorized request receives 403 with an empty body and without `Access-Control-Allow-Origin`, so a page without the key reads no status. The helper closes a request with ambiguous framing, duplicate headers, `Transfer-Encoding`, an incomplete body, a `POST` without `Content-Length`, or a body larger than 5 MiB without changing the file.

| Request | Page sends | Answer | traces |
| --- | --- | --- | --- |
| `GET /link` | `X-Grsmd-Key` | 200, the 64 digits of the proof, then an open connection until either side ends the link | FR-L51 |
| `GET /read` | `X-Grsmd-Key` | 200, the file bytes and `X-Grsmd-Last-Modified`, including during a shared write. 404 if the file is gone, or 500 if the helper cannot read the file, including when another program denies sharing. | FR-L51 |
| `POST /write` | `X-Grsmd-Key`, `X-Grsmd-Base` (SHA-256 of the last bytes seen on disk, 64 lower case hex digits), and the new bytes as the body | 200 with `X-Grsmd-Last-Modified`. 409 if the fingerprint differs, 404 if the target file is gone, or 500 if the helper cannot write, if the new file is gone, or if the save passes the 25 s limit before replacement. | FR-L51 to FR-L53 |
| `POST /open` | `X-Grsmd-Key`, and as the body the UTF-8 names from the folder of the first file to the linked file, with `/` between the names, at most 98,301 bytes | 200 with the `file:` URL of the copy in ASCII. 404 if the file is missing, 403 if the program refuses the file (FR-L76 to FR-L78), or 500 if the program cannot read the file or write the copy. | FR-L75 to FR-L78 |
| `OPTIONS` on the four routes | Browser preflight without the key, with the same `Host` and `Origin` rules | 204 with allowed methods `GET, POST` and allowed headers `X-Grsmd-Key, X-Grsmd-Base`. 403 for a disallowed host or origin. | FR-L51, FR-L54 |

`X-Grsmd-Last-Modified` is the file's last write time as milliseconds since 1970-01-01 UTC. The helper exposes the header and `X-Grsmd-Kept-In` with `Access-Control-Expose-Headers`. The helper takes the path of the file for `/read` and `/write` only from the start of the helper. At the start, the helper keeps the place that the target path leads to. At the start, the helper also keeps which parts of the path are links. If the path leads to another place later (a folder or the file became a link), then the helper answers 500 to a read and to a write. The helper asks the parent folder of each part whether the part is a link, so the helper opens no new link. Saves of one file by several helpers take turns through a named mutex of the whole PC, also when a helper runs in another Windows session or opens the file by a short 8.3 name. The turn only spares the later save a conflict: without the turn, the fingerprints protect the content (FR-L72). The status line of each answer carries the standard reason phrase of the status.

**Linked files.** A plain name has no control character, none of `<`, `>`, `:`, `"`, `/`, `\`, `|`, `?` and `*`, no dot or space at the end, and is no device name of Windows (`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, `COM` or `LPT` with a digit, each also before a dot). So `.` and `..`, a full path, a stream of a file and an empty name are no plain names. At the start, the program keeps the place and the identity of the folder of the first file: the volume serial number and the file index. For each request, the program first looks for a new link on the path, from the start of the drive to the file, and refuses the file at the first one. A file whose content a cloud service still holds is no link. Then the program opens the folder again and compares both, opens the file, asks Windows for the place of the opened file, and compares the place with the place of the folder followed by the names, without regard to case. A short 8.3 name and a folder on the way that is a link give another place, so the program refuses both. The comparison of the folders of FR-L77 uses the identities too, so another name of such a folder changes nothing. The program opens a file with a second name (a hard link) without a save link (FR-L56).

For an eligible write, the helper writes `.grsmd-<32 lower case hex digits>.tmp` next to the target and renames the complete file to `.new` with the same digits. The helper rejects read-only targets and hard links. Before each exchange attempt the helper checks the identity and fingerprint of both files. The identity comprises the volume serial number and file index. The helper uses Windows `File.Replace` with a `.grsmd-<32 hex>.old` backup. The first backup uses the digits of the submitted file. Each reversal uses fresh digits. Windows handles the creation time, access rules, hidden attribute and named streams. The save file receives the target's access rules at creation where supported.

Every open for reading or checking permits read and delete sharing. An open for a checked change requests delete access as well. For a reparse point the helper reads the tag from the checked handle without following the reparse point. The Windows name-surrogate bit identifies links for both path checks and handle checks. Hydrated cloud files without the bit receive ordinary file handling. An unknown tag on a reparse point prevents a checked change.

One save shares two retry pauses of 300 ms across opening, renaming, exchanging, verifying and deleting files. The helper checks the remaining time before each pause and the 25 s deadline after each pause. The temporary rename retries on the original handle. Each comparison uses one file-information query per handle for identity, replacement eligibility and the last write time where applicable.

After every exchange the helper checks the displaced file through an open handle against the expected identity and fingerprint. The helper also checks the content at the target name. Agreement permits deletion of the verified backup and an answer of 200. A different target stays in place with the backup. A displaced file with a different fingerprint calls for a reversal and an answer of 409 (FR-L72). A third writer's text takes the target name again and the previous writer's text stays in a separate `.old` file.

Only a comparison of different fingerprints permits an answer of 409. An unreadable target during verification or an identity change with equal fingerprints gives an answer of 500. The helper retains uncertain files. A blocked backup open with delete access keeps the expected version for the next attempt. After the retry budget runs out, a read-only check can establish the save result while the backup remains on disk.

Recovery moves and deletions use the handle that passed the check. A recovery move requires a vacant destination. Changed or unidentified files and files that refuse a handle operation stay in place. The page waits 30 s for the answer to a write request.

After an interrupted exchange, including Windows errors 1176 and 1177, the helper tries the intended file first and the displaced file second. Before each attempt to publish submitted bytes, the helper checks the 25 s limit from receipt of the whole request. When the submission has taken the vacant target name, the helper writes back the access rules of the target with the inheritance marks. The drive computes no rules from the folder for that write, and a failure leaves the answer unchanged. After expiry the helper attempts restoration of the former target and answers 500. Restoration of another writer's content remains possible after expiry. No further retry pause follows expiry.

An ordinary exchange requires a readable displaced file for success. Only recovery into a vacant target name permits a confirmed missing backup. Cleanup deletes only verified files. A failed deletion leaves the answer unchanged. If neither file can take the target name, the helper keeps both files and answers 500. After an interrupted reversal the helper tries to give the verified submission the vacant `.new` name. A blocked rename leaves the submission under `.old`. `X-Grsmd-Kept-In` names only a verified `.new` file holding the submitted bytes while the target name remains vacant. GRSMD then tells the user the name (main spec INV-150 (5-a), owner ruling NW1).

Both sweeps compare the identity from the document read with the identity from each candidate handle. The same handle supplies the last write time for FR-L57 and performs the deletion. The sweeps skip uncertain identities and continue after each failed deletion. The program retains the identity of the temporary HTML copy from creation through every deletion retry (FR-L15). A missing copy or a different identity ends cleanup of the copy.

**State machines of the save helper.** Four state machines decide what the helper does: one for the life of the helper, one for the copy, one for each connection, and one for each timer. One loop hands the events to the state machines, one event at a time, and finishes all events that a transition raises before the next event. Only the loop waits. The work on the file and on a connection runs outside the loop and sends one event at the end, so a slow page or a slow disk delays neither a timer nor another request. The queue holds at most one event per connection and timer and one admission awaiting the decision of FR-L80. At the end, the helper closes an accepted client that still awaits admission. The timers read a clock that only goes on, so a change of the time of the PC changes no wait. The tables are the original. `Grsmd.cs` holds the same tables, and AT-LAUNCH-84b and AT-LAUNCH-84c compare the tables, the diagrams and each step of the helper.

Legend: a cell reads `next state / effects`. `[guard]` limits an alternative, and `[else]` takes the rest. `ignore` = the event changes nothing. `error` = the event cannot come. If the event comes anyway, then the helper ends as after any fault: the helper finishes the save that runs, closes the connections and deletes the copy. The page then goes on without a link (main spec INV-150).

Life of the helper (`HelperState`; traces: FR-L15, FR-L51, L-4). `keepTimeExpired` = `KeepSeconds` has passed since the start of the browser. `graceTimeExpired` = Link End Grace has passed since the last link closed. `hasOtherLink` = another link is open. `hasOpenAnswer` = the helper has a whole request and has not sent the whole answer yet, apart from a reading in progress, which changes nothing on the disk. The helper ends in `ended`, and tries once more to delete a copy that is still there.

```mermaid
stateDiagram-v2
    [*] --> awaitingPage
    awaitingPage --> linkedWithCopy : linkOpened
    closingWithCopy --> linkedWithCopy : linkOpened
    closing --> linked : linkOpened
    finishing --> linked : linkOpened
    linkedWithCopy --> closingWithCopy : linkClosed [else]
    linked --> closing : linkClosed [else]
    finishing --> ended : answerEnded [else]
    awaitingPage --> finishing : keepTimeExpired [hasOpenAnswer]
    awaitingPage --> ended : keepTimeExpired [else]
    linkedWithCopy --> linked : keepTimeExpired
    closingWithCopy --> closing : keepTimeExpired
    closingWithCopy --> awaitingPage : graceTimeExpired
    closing --> finishing : graceTimeExpired [hasOpenAnswer]
    closing --> ended : graceTimeExpired [else]
```

| Event | awaitingPage | linkedWithCopy | closingWithCopy | linked | closing | finishing |
| --- | --- | --- | --- | --- | --- | --- |
| linkOpened | linkedWithCopy | ignore | linkedWithCopy / stopGraceTimer | ignore | linked / stopGraceTimer | linked |
| linkClosed | error | [hasOtherLink] ignore; [else] closingWithCopy / startGraceTimer | error | [hasOtherLink] ignore; [else] closing / startGraceTimer | error | error |
| answerEnded | ignore | ignore | ignore | ignore | ignore | [hasOpenAnswer] ignore; [else] ended |
| keepTimeExpired | [hasOpenAnswer] finishing / requestCopyDeletion; [else] ended / requestCopyDeletion | linked / requestCopyDeletion | closing / requestCopyDeletion | error | error | error |
| graceTimeExpired | error | error | awaitingPage | error | [hasOpenAnswer] finishing; [else] ended | error |

Copy (`CopyState`; traces: FR-L15). The retry timer runs for 5 s.

```mermaid
stateDiagram-v2
    [*] --> kept
    kept --> deleting : deletionRequested
    deleting --> deleted : copyDeleted
    deleting --> blocked : deletionFailed
    blocked --> deleting : retryTimeExpired
```

| Event | kept | deleting | blocked | deleted |
| --- | --- | --- | --- | --- |
| deletionRequested | deleting / deleteCopy | error | error | error |
| copyDeleted | error | deleted | error | error |
| deletionFailed | error | blocked / startRetryTimer | error | error |
| retryTimeExpired | error | error | deleting / deleteCopy | error |

Connection (`ConnectionState`; traces: FR-L51 to FR-L54). The request timer gives a request 30 s to arrive and the page 30 s to take the answer. `requestAnswerable` = a refused request or a preflight, which needs no file. A link has no time limit. `hasWholeRequest` = the last bytes have arrived, including while the request event awaits dispatch. The helper counts that arrival for `hasOpenAnswer`, the save deadline and the choice of an incomplete connection in FR-L80.

```mermaid
stateDiagram-v2
    [*] --> receiving
    receiving --> closed : requestMalformed
    receiving --> answering : requestAnswerable
    receiving --> linking : linkRequested
    receiving --> working : readRequested
    receiving --> working : writeRequested
    receiving --> working : linkedOpeningRequested
    working --> answering : fileWorkFinished
    answering --> closed : answerSent
    linking --> linked : answerSent
    receiving --> closed : connectionLost
    answering --> closed : connectionLost
    linking --> closed : connectionLost
    linked --> closed : connectionLost
    receiving --> closed : requestTimeExpired [else]
    answering --> closed : requestTimeExpired
    linking --> closed : requestTimeExpired
```

| Event | receiving | working | answering | linking | linked | closed |
| --- | --- | --- | --- | --- | --- | --- |
| requestMalformed | closed / stopRequestTimer, closeConnection | error | error | error | error | ignore |
| requestAnswerable | answering / startRequestTimer, sendAnswer | error | error | error | error | ignore |
| linkRequested | linking / startRequestTimer, sendAnswer | error | error | error | error | ignore |
| readRequested | working / stopRequestTimer, readTarget | error | error | error | error | ignore |
| writeRequested | working / stopRequestTimer, saveTarget | error | error | error | error | ignore |
| linkedOpeningRequested | working / stopRequestTimer, openLinked | error | error | error | error | ignore |
| fileWorkFinished | error | answering / startRequestTimer, sendAnswer | error | error | error | error |
| answerSent | error | error | closed / stopRequestTimer, closeConnection, tellAnswerEnded | linked / stopRequestTimer, watchLink, tellLinkOpened | error | ignore |
| connectionLost | closed / stopRequestTimer, closeConnection | error | closed / stopRequestTimer, closeConnection, tellAnswerEnded | closed / stopRequestTimer, closeConnection, tellAnswerEnded | closed / closeConnection, tellLinkClosed | ignore |
| requestTimeExpired | [hasWholeRequest] ignore; [else] closed / closeConnection | error | closed / closeConnection, tellAnswerEnded | closed / closeConnection, tellAnswerEnded | error | error |

Timer (`TimerState`; the keep, grace and retry timers, and one request timer for each connection).

```mermaid
stateDiagram-v2
    [*] --> stopped
    stopped --> running : timerStarted
    running --> running : timerStarted
    running --> stopped : timerStopped
    running --> stopped : timerElapsed
```

| Event | stopped | running |
| --- | --- | --- |
| timerStarted | running / setDueTime | running / setDueTime |
| timerStopped | ignore | stopped |
| timerElapsed | error | stopped / tellOwner |

**Build by the registration.** Without `Grsmd.cs` or `grsmd.ico` next to the script, the registration asks nothing and registers the command of the script. If the registration needs to build, only `y` or `yes` in any case means agreement to LMSG-32. Redirected input, a non-interactive session or a read failure prevents building. The registration asks Windows for the Windows folder, independently of `WINDIR`, and looks for `csc.exe` there under `Microsoft.NET\Framework64\v4.0.30319` first and then `Microsoft.NET\Framework\v4.0.30319`. The options are `/nologo /noconfig /nostdlib+ /target:winexe /optimize+ /debug- /warn:4 /platform:anycpu` and `/win32icon` with `grsmd.ico`, with full-path references to `mscorlib.dll`, `System.dll` and `System.Core.dll` from the compiler directory. The two sources stay open against other writers from the comparison of the fingerprint to the end of the compiler. The registration compiles the program once to `.grsmd-build-<32 hex>.exe` in the program folder. The opener comes from the same build and consent. For the destination folder and executable files, the registration calls the existing `Test-OpenToOthers` check of FR-L79.

**Executable check.** With `-SelfCheck` alone, either executable listens on loopback, opens the running executable file, stops listening and exits 0 without a document, copy, output or window. If a step fails, the executable writes the reason to standard error and exits 1. Registration waits at most 60 s for each check. If the candidate for the current sources fails the rights check or `-SelfCheck`, then registration deletes the candidate, or gives a candidate in use a fresh stage name for a later sweep, and follows the procedure for a missing program, including when `OpenWithLaunch` names the candidate. An elevated registration starts no GRSMD executable and follows the fallback of 5.4.

**Publication.** Registration and removal for one Windows account take turns through `Global\grsmd-registration-<SID>`. The script holds the mutex from program preparation or the start of removal through registry changes and file cleanup.

1. Check a newly built program at the stage path and give the program the fingerprinted name, or check and reuse the installed program of the current sources. Write the Markdown values using the resulting program or script command.
2. Publish Open with only when the page and executable paths are local and free of redirects. Reuse an identical opener after the rights and executable checks. Otherwise, stage a copy under a `.grsmd-build-<32 hex>.exe` name, verify byte equality and check the staged opener. Apply the existing rights check before running each stage.
3. Move the staged opener into place on first installation. Replace an installed opener with `File.Replace` and a same-directory backup with the naming form of a stage. Retry a sharing violation within a bounded interval.
4. Publish `OpenWithLaunch` last. On failure, restore a displaced opener with `File.Replace` or remove an opener from a failed first installation. Preserve the previous value and keep any backup whose restoration could not finish. Keep the Markdown values.
5. After Markdown program registration, sweep obsolete programs and legacy save helpers while keeping the current Markdown program and the program named by `OpenWithLaunch`. Sweep leftover stages and backups after successful opener publication. Skip the cleanup if the program folder is a redirect. A redirect above the program folder changes nothing. Leave an in-use program for a later sweep without a message. An earlier tab continues to use the program and page from the original launch.

**Registry values** (under `HKEY_CURRENT_USER\Software`; `-Plan` prints the values with the full texts):

| Key | Value | Removal |
| --- | --- | --- |
| `Classes\GRSMD.Markdown` and the keys below the key | The name of the file type, the name and the icon of the app, the icon of the files (`DefaultIcon`, owner ruling EX21), and the command of a double-click | The whole key |
| `GRSMD\Capabilities` and the key below the key | The name, the description and the icon of the app, and the file types `.md` and `.markdown` | The whole `Capabilities` key |
| `RegisteredApplications` | `GRSMD` = the place of `GRSMD\Capabilities` | The value alone |
| `Classes\.md\OpenWithProgids`, `Classes\.markdown\OpenWithProgids` | `GRSMD.Markdown` | The value alone |
| `GRSMD` | `OpenWithLaunch` (`REG_SZ`), `<64 lower case hex>\|<full path of GRSMD.html>` | The value alone, then the key if empty |
| `Classes\Applications\GRSMD.exe\shell\open\command` | Windows may record the command after the user chooses the opener | Remove the matching command and prune empty parents only when the executable in the command names exactly the installed opener |

The command with the program is `"<path of the program>" -GrsmdPath "<folder>\GRSMD.html" "%1"`. The command of the script is the command of ADR-L12. The icon is `<path of the program>,0`, or `<folder>\grsmd.ico` without the program. If `grsmd.ico` is missing too, then the registration deletes the three icon values of an earlier registration. The names of the Markdown keys are the names of the earlier versions, so a new registration replaces the values of an earlier version, and a removal takes the values away. Registration advertises only `.md` and `.markdown` and leaves the `Applications\GRSMD.exe` entry for Windows to create when applicable.

**Registered pair.** The opener accepts only one `REG_SZ` with exactly 64 lower case hex digits, one literal `|` separator and a full local path to `GRSMD.html` in the trusted registration location. The opener derives the executable path solely from the fingerprint and the private program folder. The opener rejects malformed values, unexpected paths and redirects on either path, using the existing path checks. The opener takes no executable command from the registry and searches neither the caller's working directory nor the document folder. A valid location whose page has disappeared gives LMSG-14 with that page path.

**Removal.** In addition to the registry entries above, `-Remove` deletes `GRSMD.exe`, `grsmd-<64 hex>.exe`, legacy `grsmd-save-helper-<64 hex>.exe`, and `.grsmd-build-<32 hex>.exe` stages in the private program folder. Removal also deletes inactive reports, the corresponding `.part` files, and temporary copies with the names of FR-L07. Removal keeps unrelated files and deletes the program and temp folders when empty. For `Classes\Applications\GRSMD.exe`, the test of ownership uses the full executable path parsed from the command, with Windows path case rules. A missing or ambiguous command or a command for another executable or folder leaves that entry alone. When the command matches, removal preserves unrelated values and subkeys and deletes the `GRSMD.exe` key only if empty. Removal notifies Explorer as before.

Windows owns the user's extension defaults and history. Registration and removal never write `UserChoice`, the `UserChoice` hash, `OpenWithList`, or `OpenWithProgids` in Explorer's `FileExts` history. The Windows keys, value types, ProgID, quoting and reuse of commands by basename after choosing once or Always require measurement on Windows 10 and 11 in PRT-AM06. A remembered choice for an old fingerprinted executable needs one new selection of `GRSMD.exe`. Windows can retain a manual choice after removal.

**Personal help** (`grsmd-launcher-personal-help.md`, written by the launcher next to the launcher, UTF-8 without BOM, LF, three paragraphs, nothing else)

For recognition of former personal help, the program and the script accept a drive letter followed by `:\` or a UNC root `\\server\share\`, followed by zero or more folder names and the exact final name `grsmd-launcher`. The drive letter may have either case. Every separator is a single backslash after the root. The server, share and folder names must be plain names as defined under **Linked files**. Device prefixes, empty components, reserved device names, trailing dots and trailing spaces are invalid. A different path or any other change to the three paragraphs leaves the file unchanged.

```markdown
Temporary folder of Open-Grsmd.ps1: `<full path of the temp folder>`

To open it, paste the path into the address bar of File Explorer.

How to use the launcher: `Get-Help .\Open-Grsmd.ps1 -Full`
```

### 5.4 Error Handling

| Error | Detected by | Action | Copy written? | traces |
| --- | --- | --- | --- | --- |
| Target missing, folder, too large, unreadable | Launcher, Checking | Message, exit 1 | No | FR-L03, FR-L04, FR-L35 |
| GRSMD.html missing, unreadable, or no slot | Launcher, Checking | Message, exit 1 | No | FR-L06, FR-L19, FR-L35 |
| Named browser not registered | Launcher, Checking | Message, exit 1 | No | FR-L16 |
| The `.html` default action would start GRSMD and none of Edge, Chrome or Firefox qualifies | Launcher and program, Checking | LMSG-19 with the reason `GRSMD is the default app for HTML and Edge, Chrome and Firefox were not found`, exit 1 | No | FR-L09, FR-L13, FR-L88 |
| `KeepSeconds` under the "Minimum KeepSeconds With a Browser" (5.1) with a browser | Launcher, Checking | Message, exit 1 | No | FR-L18 |
| Temp folder not writable (or a file named `grsmd-launcher` in the folder's place) | Launcher, Writing | Message, exit 1 | No (partial file deleted) | FR-L13, FR-L15 |
| The launcher cannot delete an old copy | Launcher, Writing | Warning, go on | - | FR-L20 |
| Browser start fails | Launcher, Starting | Stop the save helper if started, delete the copy, message, exit 1 | Deleted | FR-L13, FR-L15 |
| The save helper cannot listen | Program, Writing | LMSG-31 and continue without a link | Yes | FR-L55 |
| The program does not start or gives no report in time, or another program holds the report for the whole time | Script | End the program, LMSG-31, open the file by the script | Yes | FR-L70 |
| The opener finds a valid pair but the registered page is missing | Opener | LMSG-14 and LMSG-21, exit 1 without a child | No | FR-L19, FR-L83 |
| The registered pair is absent, invalid or unsafe, the opener runs elevated, or the program fails to start after the applicable retry | Opener | LMSG-41 and LMSG-21, exit 1 | No | FR-L82, FR-L83 |
| Program preparation fails, the compiler is missing for a required build, the program path has a `%` sign, or the registration has administrator rights | Registration | Apply the Markdown script fallback, print LMSG-38, and continue to Settings if the fallback succeeds | - | FR-L47, FR-L59, FR-L71, FR-L86 |
| Open with paths are ineligible or opener publication fails after Markdown program registration | Registration | Keep the Markdown program command, retain the previous pair under 5.3 and omit LMSG-40 | - | FR-L59, FR-L81, FR-L86 |
| The sources are absent or the user declines or cannot give consent | Registration | Apply the existing script fallback and keep the existing message behavior | - | FR-L39, FR-L61, FR-L62, FR-L86 |
| A program, opener, stage, report or copy is in use during removal | Registration | LMSG-37, continue the removal and retry the file on the next removal | - | FR-L42 |
| Other people may be able to change the files of GRSMD | Registration | LMSG-39, exit 1 | - | FR-L79 |
| Another program answers at the port | Page | Send no content, end the link, and save as without a link (main spec INV-150 (9)) | - | FR-L51 |
| A name in the path ends with a dot, or the path with a space | Launcher and program, Checking | LMSG-36, exit 1 | No | FR-L73 |
| The program refuses a linked file, or the linked file is missing | Save helper | Answer 403 or 404. The page goes on as for a file without the program, or tells that the file is missing | No | FR-L76 to FR-L78 |
| Another program holds the target without sharing read access | Save helper | Answer 500 to `/read` | - | FR-L51 |
| The target folder does not allow creation of the temporary save file | Save helper | Answer 500, keep the target unchanged and leave no save file | - | FR-L52 |
| More than 25 s have passed since the whole request arrived, before replacement | Save helper | Answer 500 and leave the target unchanged | - | FR-L52 |
| Windows stops replacement halfway and neither file can take the target name | Save helper | Answer 500 and leave the `.new` and the `.old` file for recovery | - | FR-L52, L-10 |
| Another program puts a file in the place of the target after the comparison | Save helper | Put the file of the other program back and answer 409 | - | FR-L72, L-12, L-13 |
| The helper cannot delete a temporary save file | Save helper | Keep the answer, including 409 for a conflict | - | FR-L52, FR-L53 |
| Ctrl+C while waiting | Launcher, Waiting | Delete the copy at once | Deleted | FR-L15 |
| Window closed while waiting | - (the process has ended) | The next run sweeps the copy (FR-L08) | Left (L-2) | FR-L08 |
| Block not decodable | Receiver | Remove block, console warning, start empty | - | FR-G03, FR-G04, FR-G07 |
| File too large, of a type GRSMD does not open, holding U+0000, unsaved changes | GRSMD core (drop path) | As for a drop (main spec INV-11, INV-18, INV-21) | - | UC-1, FR-G11 |

Fallback preserves the previous `OpenWithLaunch` and opener. The sweep protects the program named by the previous value, but the check of the current sources can delete a failed candidate even when the previous value names the candidate. A refusal of consent for a new build or an elevated run starts no GRSMD executable from the previous installation. At launch, the opener reports a missing page or unavailable program, and the program checks the launch slot. If registration cannot apply the Markdown registry values, FR-L47 applies with LMSG-27 and exit 1.

---

## 6. Test

### 6.1 Test Strategy

| Test Level | Target | Policy | Tool / Framework | Pass Criteria | IDs |
| --- | --- | --- | --- | --- | --- |
| Use case test | All marks in Chapter 2 | The scenarios of 6.2. The rows below run SC-L01, SC-L03 to SC-L11 and SC-L13; the owner checks SC-L02 and SC-L12 (`@manual`) | Vitest, Playwright, the owner | All scenarios passed | SC-L01 to SC-L13 |
| Unit test | `readLaunchBlock`, `isLaunchBlock`, the receiver with a launch block, `launchSlotError` and the build plugin, the source page's slot | jsdom pages; every branch of FR-G01 to FR-G07 (SC-L08, SC-L09): a non-ASCII name, kept bytes (BOM, CR LF, NUL), an empty file, each undecodable case, a block outside `<head>`, a drop after the block, the full path (FR-G08), the URL of `GRSMD.html` (FR-G13, FR-G14) | Vitest (`npm test`, `src/__tests__/launchBlock.test.ts`) | All pass | AT-LAUNCH-20 to 32, 36, 47 to 49 |
| Unit test | [New Tab] (FR-G12, main spec INV-125) | The app stack in jsdom: [New Tab] and `n` open the URL of `GRSMD.html`, also after another drop and [Clear]; without a URL, both open the address of the tab | Vitest (`src/__tests__/UIController.documentLinks.test.ts`) | All pass | AT-LAUNCH-50, 51 |
| Unit test | [Save] (FR-G09, FR-G10, main spec INV-105) | The app stack in jsdom with a fake file access and a fake clipboard: a launched Markdown or code document puts the document's path on the clipboard and opens the save dialog; after the first save, no path; a dropped document (with or without a handle) never; off in the initial view and in a code view without the code editor; the tooltip with and without the path; where saving is a download, the path at each press and the download tooltip; a clipboard that refuses the path, with the save dialog still asked for inside the press. Each check was seen to fail on changed code | Vitest (`src/__tests__/UIController.saveButton.test.ts`) | All pass | AT-LAUNCH-37 to 39, 45, 46 |
| Static test | The launcher file | ASCII only (NFR-L05); none of the network names of CON-L1 (NFR-L02); the help of FR-L14; the names, the types, the ranges and the defaults of the five parameters (FR-L37); the same slot, block id and size limit as the build, the receiver and `CONFIG` (DRY across the two languages); git ignores the personal help and `launcher/GRSMD.html` (L-7); the copy prefix written once, the sweep's name pattern made from the prefix; no clipboard command and the [Save] line (FR-L21, FR-L26) | Vitest (`src/__tests__/launcher.test.ts`) | All pass | AT-LAUNCH-01 to 04, 34, 35, 43, 59 |
| Integration test (script) | The launcher, with `-NoStart` except for runs refused in the checks | Vitest starts `powershell.exe` and, when installed, `pwsh.exe`, each with `-NoProfile -ExecutionPolicy Bypass -File` (that process only; no setting changes), in a temporary folder with a copy of the launcher and a small `GRSMD.html`; each run gets a separate `TEMP` and `TMP` (the tests never touch the real temp folder). Checks: the temp folder made in an empty `TEMP` (FR-L32); the copy is the build with the slot replaced, the copy's name carries the delete time, and the copy's block decodes to the file's name (non-ASCII, a space) and bytes (FR-L07); the launcher keeps the copy for `KeepSeconds` and then deletes the copy, with the line of FR-L30 (SC-L03); the sweep by delete time, the sweep's line (FR-L31) and the sweep's warning (SC-L04, FR-L20); a literal relative path, checked by the block's name and bytes (FR-L02); the size limit and an empty file (FR-L17); `-GrsmdPath` (FR-L05); the URL of `GRSMD.html`, with characters that a URL escapes, and a path without a URL (FR-L33, FR-L34); each error of SC-L05 with the error's exact message, exit code 1 and no temp folder; a copy that the launcher cannot write (FR-L13); an error that no other requirement names, also with a stand-in for the window (FR-L49); SC-L06 and `-NoStart` with an unregistered browser when Firefox has no registration (skipped otherwise). The personal help: the help's exact text (and nothing of the opened file), which the launcher leaves untouched when unchanged, a warning when the launcher cannot write the help, and none written by a run that stops in the checks (FR-L27 to FR-L29). Each new check failed on a changed launcher (wildcards expanded, every copy swept, no wait, the personal help always rewritten, the deletion lines removed) | Vitest (`src/__tests__/launcher.test.ts`) | All pass on both PowerShell versions | AT-LAUNCH-05 to 19, 33, 52, 53, 56, 58, 69, 70 |
| Integration test (opening side of the program) | The program with `-NoStart` or refused in the checks, and the hand-over of the script | The program built with the icon, in a folder with a separate `TEMP` and `LOCALAPPDATA`. The cases of the script (names, bytes, times, URL, sizes, errors, sweeps, personal help), a path over 260 characters, closed streams and directory, the report, administrator rights by a stand-in, a hard and a symbolic link, a missing module path of PowerShell, and changed sources | Vitest (`src/__tests__/launchProgram.test.ts`) | All pass | AT-LAUNCH-94 to 98b |
| Integration test (save helper) | Loopback, target file and life | Windows PowerShell 5.1 and PowerShell 7 when installed. Each run has private `TEMP` and `LOCALAPPDATA`. Compile the program once for each test file with the Windows compiler. Check listener address, refusals and preflights including a disallowed origin or host, the connection limit, malformed requests, silent connections up to the limit, target isolation, a folder or a second name that became a link after the start, a link that the helper must not open, a turn that another program keeps, a copy that nobody can replace before the deletion, a read and a deletion that wait, and a request to `/open` for each kind of name, folder and link of 5.3 (`src/__tests__/launcherLinkedFiles.test.ts`). Check shared reads, fingerprints and write time, file metadata and access rules, serialization under a short 8.3 name, the standard reason phrases, whole `.new` content after failed recovery and a later sweep, a late save, a conflict with failed cleanup, and a folder that refuses creation. Check the exact copy changes, access for the current user and SYSTEM, fresh keys and key confinement, lifetime, a page that takes no answer, a save that waits past the end of the link, detached output and directory, and fallback. | Vitest (`src/__tests__/saveHelper.test.ts`, `src/__tests__/saveHelperGuards.test.ts`, `src/__tests__/saveHelperLife.test.ts`) | All pass | AT-LAUNCH-71 to 82b, 99 to 99i |
| Integration test (registration) | The plan, the question, the build, the registration and the removal | Run Windows PowerShell 5.1 and PowerShell 7 when installed. Use private `TEMP` and `LOCALAPPDATA` and redirect the scripts and the C# registry reader to a private test key below `HKEY_CURRENT_USER\Software\GRSMD-Test-<UUID>`. Clean the test key after each run. Replace registry writes and executable starts with errors for plan tests. Use a stand-in for the terminal and suppress notifications to Explorer and Settings for registration tests. Check consent, build and check failures, elevation, full paths, unsafe folders and files, obsolete files, active reports, locked files and both Markdown commands. Check plans for the opener, pair and removal, and the account mutex through check, publication, registry changes and cleanup. | Vitest (`src/__tests__/launcherRegistration.test.ts`) | All pass | AT-LAUNCH-60 to 68, 83 to 83j, 121 to 123 |
| Integration test (Open with registration) | FR-L39, FR-L42, FR-L59, FR-L71, FR-L81, FR-L86, FR-L87 | Check rights before running either stage and refuse publication after an opener rights failure. Write the matching pair last, advertise exactly two extensions, and preserve the Markdown command and messages. Check program rebuild after a published candidate fails, opener rollback after registry failure, and retention across a Markdown registration from a redirected page. Migrate legacy files, remove both roles, stages and the pair, and keep other commands, files, default choices and history. Check LMSG-40, LMSG-42 and LMSG-43. | Vitest (`src/__tests__/launcherRegistration.test.ts`) | All pass | AT-LAUNCH-130 to 132 |
| Integration test (opener and program) | FR-L05, FR-L09, FR-L71, FR-L82 to FR-L84 | Resolve the installed, explicit, adjacent and self-check invocations; reject missing, malformed and unsafe pairs and report a missing page. Check a start racing with cleanup, last successful registration, Unicode and special-character paths, elevated forwarding refusal, and the GRSMD `.html` association with the fallback browsers and with none. Check LMSG-14, LMSG-19, LMSG-21 and LMSG-41. | Vitest (`src/__tests__/launchProgram.test.ts`) | All pass | AT-LAUNCH-133 to 135 |
| Integration test (script page selection) | FR-L05, FR-L70, FR-L84 | Open through a copied script while another folder owns the registered pair, and verify the copied script's page and source lookup. | Vitest (`src/__tests__/launcher.test.ts`) | All pass | AT-LAUNCH-136 |
| Integration test (update with a tab open) | FR-L82, FR-L85 | Keep the earlier tab linked and saving while registration publishes a newer program, then open and save JSON through the same opener path. | Vitest (`src/__tests__/saveHelperLife.test.ts`) | All pass | AT-LAUNCH-137 |
| Integration test (script browser selection) | FR-L09, FR-L88, LMSG-19 | Run the script with isolated registry keys and a stand-in for the process start. Check the shell action for a browser or missing association, Edge for the script command, Chrome for the fingerprinted program, and Firefox for the Open with opener. Check that an unreadable entry allows a later registry location or browser, and that a multi-string value allows a later browser. Check the quoted copy URL with spaces and Japanese characters, and LMSG-19 with no start when the only readable candidate is GRSMD. | Vitest (`src/__tests__/launcherBrowser.test.ts`) | All pass on both PowerShell versions | AT-LAUNCH-138, 139a |
| Integration test (registration and saving safeguards) | FR-L42, FR-L52, FR-L71, FR-L79, FR-L89 | Check the named browser for the registered script as the `.html` default and for a temporary copy as the target, the count of an identifier without an account in a network place, the cleanup with a redirect above the program folder and at the program folder, the stage name of a failed program in use while the tab still saves, and the inheritance marks after an exchange and after a recovery. | Vitest (`src/__tests__/launchProgram.test.ts`, `src/__tests__/launcherRegistration.test.ts`, `src/__tests__/saveHelperGuards.test.ts`) | All pass | AT-LAUNCH-139 to 143 |
| Unit test | GRSMD's link to the helper | Open `/link` before the page takes the document. End the link while the document is still pending and check that the page releases the file and reports the loss once when the document takes the file. | Vitest (`src/__tests__/launcherLinkWiring.test.ts`) | All pass | AT-LLK-08 |
| Static and compiler test | The program, the opener and both scripts | ASCII source, one loopback listener, no prohibited network names, one read of the clock of the PC (for the names and the sweep of the copies), and no compiler warnings in the shared source of both executable roles. The tests compile the program with `src/__tests__/helpers/HelperChecks.cs`: each crossing of the state tables of 5.3 with each guard, and the replacement that stops halfway, finds the target gone, held or taken, or finds the new file changed, the file of another program in the place of the target, or a file that cannot take the name back. | Vitest (`src/__tests__/saveHelper.test.ts`) | All pass | AT-LAUNCH-75c, 75d, 75k to 75m, 84 to 84c |
| Integration test | Program, script and save helper | Displaced files, interrupted reversals, recovery identity, checked cleanup, document identity, personal help, queued requests, timers, deadlines, admissions, deletion retries and sweep failures | Vitest (`src/__tests__/saveHelper.test.ts`, `src/__tests__/launchProgram.test.ts`, `src/__tests__/launcher.test.ts`) | All pass | AT-LAUNCH-103 to 120 |
| Integration test | Ordinary saves | Access rules, creation time, hidden attribute, named stream, cleanup and observation of the document name during 20 saves, with direct Windows replacement as the control for a missing name | Vitest (`src/__tests__/saveHelperGuards.test.ts`) | All pass | AT-LAUNCH-124 |
| Integration test and source check | Ordinary saves through checked handles | Delete sharing, unreadable targets, cloud tags, bounded rename retries, verified backup cleanup and reuse of file information | Vitest (`src/__tests__/saveHelper.test.ts`) | All pass | AT-LAUNCH-125 to 129 |
| Build test | The built HTML | The build fails without exactly one slot in `<head>` (the `launch-slot` plugin, FR-G01, FR-G06); the size limit (NFR-L06); the gzip limit (NFR-L7) | `npm run build`, `npm run build:e2e` | The build passes | (the build) |
| E2E test | SC-L01, SC-L07 | Build to `output/e2e`, make a copy with the launcher (`-NoStart`), open the copy by `file:///` in Chromium (a page route lets through that one URL; the fixtures' guards stay on for everything else): a Markdown file with math and a diagram, a JavaScript file, a PNG file refused with GRSMD's message (FR-G11); [Save] on a launched file puts the file's full path on the clipboard (the copy event) and opens a fake save dialog, and after the save neither (FR-G08, FR-G09); [New Tab] and `n` after the launcher deletes the copy open `GRSMD.html` (FR-G12). Run only after the coordinator's OK | Playwright (`e2e/launcher.e2e.js`, `npm run test:e2e`) | All pass | AT-LAUNCH-40 to 42, 44, 54, 55 |
| Performance test (T-L-PERF) | NFR-L8 | One run that the measurement discards, then 20 runs of the program with a 100 KiB file and `-NoStart`; the median of the time from the start of the process to the line of the copy. Record separately the time from manual opener start to the copy, including the extra process start. | Manual | Program time within NFR-L8; opener time for the record | T-L-PERF |
| Performance test (T-L-PERF) | NFR-L01 | For each PowerShell version and each size (100 KiB and 5 MiB), one run that the measurement discards (PowerShell warm), then 3 runs one after another; the median of the 3, on the reference PC | Manual with `Measure-Command` | Within NFR-L01 (the measured values up to version 0.8: the earlier changelog, versions 0.1 and 0.2) | T-L-PERF |
| Manual test (`@manual`) | Browser startup, the save dialog, desktop shortcut, Ctrl+C, New Tab, registered Markdown double-click and manual Open with | The owner runs PRT-AM01 to AM06 of the pre-release test spec (= M-L1 to M-L6). On real Windows 10 and 11 PCs, PRT-AM06 covers choosing the opener once and Always for JSON, Ctrl+S, update with a live tab, reopening after sign-in, moving the page, removal and reselection. Record Windows registry behavior at each applicable step. | - | Product checks pass; Windows observations go in the test record | M-L1 to M-L6, PRT-AM06 |

**Test record:** The project writes the results of the tests before a release in `test-records/<version>/` (JGQA question V5 = a). The results up to version 0.8 of the launcher spec stay in the earlier changelog ([grsmd_launcher_spec_changelog_anms034_en.md](grsmd_launcher_spec_changelog_anms034_en.md)).

### 6.2 Use Case Tests

```gherkin
Feature: UC-1 Open a file in GRSMD

  @UC-1.OK @FR-L01 @FR-L07 @FR-L09 @FR-G02 @FR-G03
  Scenario: SC-L01 Open a Markdown file
    Given GRSMD.html with the launch slot is next to Open-Grsmd.ps1
    And the user has the file note.md of 2 KB
    When the user runs Open-Grsmd.ps1 note.md
    Then the browser opens a temporary copy in the temp folder
    And GRSMD shows note.md rendered as after a drop
    And the page has no element with the id grsmd-launch-file
    But the system sends no request outside the PC

  @UC-1.OK @FR-L11 @FR-L15 @NFR-L03
  Scenario: SC-L03 The launcher removes the copy
    Given no eligible save helper and the launcher runs with -NoStart and KeepSeconds 3
    When the launcher has waited 3 s and has ended
    Then the copy was there during the wait
    And the temp folder holds no copy of the run

  @UC-1.OK @FR-L08 @FR-L20
  Scenario: SC-L04 The launcher sweeps a left copy
    Given the temp folder holds a copy whose delete time passed 120 s ago
    And the temp folder holds a copy whose delete time is 10 minutes ahead (a run that still waits)
    When the user runs the launcher
    Then the launcher deletes the first copy before the launcher writes the new copy
    But the second copy stays, and so do files with other names

  @UC-1.RJ1 @FR-L03 @FR-L04 @FR-L06 @FR-L18 @FR-L19 @FR-L35
  Scenario: SC-L05 Errors stop before the launcher writes anything
    Given the run has one of the rejected inputs: the file is missing, the path is a folder, the file has 5,242,881 bytes, another program holds the file or GRSMD.html open without sharing, GRSMD.html is missing, GRSMD.html has no slot, KeepSeconds is under 5 without -NoStart
    When the user runs the launcher
    Then the launcher prints the error of 5.2 and ends with exit code 1
    But the launcher writes no temporary copy and starts no browser

  @UC-1.RJ2 @FR-L16
  Scenario: SC-L06 A browser that the PC does not have
    Given the PC has no Firefox
    When the user runs the launcher with -Browser Firefox
    Then the launcher prints "Open-Grsmd: Firefox was not found. Install it, or choose another browser with -Browser." and ends with exit code 1
    And the launcher writes no temporary copy

  @UC-1.OK @UC-1.RJ3 @FR-L01 @FR-G02 @FR-G11
  Scenario: SC-L07 Other file kinds follow the drop rules
    Given the user has a file app.js and a file image.png
    When the user opens each through the launcher
    Then GRSMD shows app.js in the code view
    And GRSMD refuses image.png with the message for a file type that GRSMD does not open (main spec INV-18)

  @UC-1.RJ4 @FR-G03 @FR-G04
  Scenario: SC-L08 The receiver drops a broken block
    Given a page holds a launch block whose text is not Base64
    When the receiver starts
    Then the receiver keeps no early input and removes the block
    And the console has one warning

  @UC-1.OK @FR-G05
  Scenario: SC-L09 A drop before the core wins
    Given a page holds a valid launch block
    When the user drops another file before the core runs
    Then the core opens the dropped file

  @UC-1.OK @FR-L33 @FR-G12 @FR-G14
  Scenario: SC-L10 [New Tab] after the copy is gone
    Given note.md is open through the launcher, and the launcher has deleted the copy
    When the user presses [New Tab]
    Then the browser opens the GRSMD.html of the launch in a new tab
    But the first tab keeps note.md and the unsaved changes

  @UC-1.OK @FR-L10
  Scenario: SC-L11 The pictures next to the file
    Given note.md names a picture in the folder of note.md, a picture in another folder and a picture of a web site
    When the user opens note.md through the launcher
    Then GRSMD shows the picture in the folder of note.md without a question
    And GRSMD asks before GRSMD shows the picture of the other folder (main spec INV-143)
    But GRSMD holds the picture of the web site
    And [Copy SVG] of a diagram gives the URL of a picture as note.md writes the URL

  @UC-1.OK @FR-L39 @FR-L42 @FR-L45 @manual
  Scenario: SC-L12 A double-click on a .md file
    Given the user has run Register-Grsmd.ps1 and has chosen GRSMD for .md in the Windows Settings
    When the user double-clicks note.md
    Then note.md opens in GRSMD without a console window

  @UC-1.OK @FR-L75 @FR-L76
  Scenario: SC-L13 Open a linked file and save the file
    Given note.md is open through the program, and the folder of note.md holds sub/chapter.md
    When the user presses the link to sub/chapter.md, edits chapter.md and presses Ctrl+S
    Then GRSMD opens chapter.md in a new tab without a question
    And GRSMD writes chapter.md without a save dialog
    But note.md stays unchanged
```

```gherkin
Feature: UC-2 Save the document over the target file

  @UC-2.OK @FR-L10 @FR-G08 @FR-G09 @manual
  Scenario: SC-L02 Save over the file through [Save]
    Given note.md is open through the launcher in Edge without a save link
    When the user presses [Save] and pastes the clipboard into the file name with Ctrl+V
    Then the save dialog writes to note.md after the overwrite question
```

---

## 7. Design Principles Compliance

| Category | Identifier | Full Name | Review Perspective | Target | Verdict | Evidence |
| -------- | -------------------- | ------------------------------------- | -------------------------------------------------------------------------- | ---- | ---- | ---- |
| Names and Values | NEIM | "Name Explaining Its Meaning" | Can a reader tell the meaning, function, and responsibility of the target from the name? Does the name match a term of the Glossary (1.11)? (A place which looks up the source of names by a wording ID needs no meaning in the ID.) | Both |  |  |
| Names and Values | OKPN | One Kind Per Name | Does one name (example: variable, argument, key, API field) take values of only one kind? | Both |  |  |
| Names and Values | OMPV | One Meaning Per Value | Does one value carry only one meaning (example: no extra meaning on -1 or an empty string)? | Both |  |  |
| Names and Values | Null Trap | — | Does the design define the handling of an omitted value and the handling of null? | Design |  |  |
| Naming | NDD | Naming Driven Development | Does each name come only from how well the name fits what the name refers to? | Both |  |  |
| Dependencies | Dependency Direction | — | Does the dependency direction follow the architecture layers of 4.1? | Both |  |  |
| Dependencies | SDP | Stable Dependencies Principle | Does each module depend on modules more stable (lower change frequency) than the depending module? | Both |  |  |
| Simplicity | KISS | "Keep It Simple, Stupid" | Does the design choose the simplest working solution? | Design |  |  |
| Simplicity | YAGNI | "You Aren't Gonna Need It" | Does the code leave out features with no current need, and does the design avoid over-engineering? | Both |  |  |
| Simplicity | Minimal Comparison | — | Does ADR-0 in 4.6 compare the design against the minimum configuration and give the reason for each addition? | Design |  |  |
| Simplicity | Design Patterns | — | Does the design use a pattern only when meeting a requirement needs the pattern, with no sign of overuse? | Design |  |  |
| Simplicity | DRY | Don't Repeat Yourself | Are code, logic, and definitions free of duplication? | Both |  |  |
| Separation | SoC | Separation of Concerns | Does the design keep UI, business rules, and data access in separate elements? | Design |  |  |
| Separation | SRP | Single Responsibility Principle | Does each class or module have a single responsibility? | Both |  |  |
| Separation | SLAP | Single Level of Abstraction Principle | Does each function keep one level of abstraction? | Code |  |  |
| SOLID | OCP | Open-Closed Principle | Is each module open for extension and closed for modification? | Both |  |  |
| SOLID | LSP | Liskov Substitution Principle | Does the program still work correctly when a child class replaces the parent class? | Code |  |  |
| SOLID | ISP | Interface Segregation Principle | Does each interface hold only the methods which the users of the interface need? | Both |  |  |
| SOLID | DIP | Dependency Inversion Principle | Does the code depend on abstractions rather than concretions? | Code |  |  |
| Coupling | LoD | Law of Demeter | Does the code use only direct collaborators, without reaching into the internal structure of objects? | Code |  |  |
| Coupling | CQS | Command-Query Separation | Does the code separate commands from queries? | Code |  |  |
| Readability | POLA | Principle of Least Astonishment | Does the code behave as the reader expects? | Code |  |  |
| Readability | PIE | Program Intently and Expressively | Does the code convey the intent clearly? | Code |  |  |
| Testing | Testability | — | Does the design make unit testing easy? Can a test inject mocks and stubs easily? | Both |  |  |
| Purity | Pure / Semi-pure-immutable / Semi-pure-mutable / Non-pure | — | Does each function belong to exactly one category: pure, semi-pure-immutable, semi-pure-mutable, or non-pure? Does the code push side effects and external reads outward (functional core / imperative shell)? | Code |  |  |
| Structure | Collect-Process Separation | Collect, then Process | Within a function or class, does input collection (all reads) finish before processing (transformation), keeping results independent of timing? | Code |  |  |
| State Transition | State Transition | — | Does the code separate getting the transition condition from executing the transition? | Code |  |  |
| State Transition | State Machine | — | Does each state machine pair a diagram with a state transition table, name the definition apart from the current state, fire at most one transition per event (except when several state machines share the event and the result is the same in any order), and define the transitions on a fault? | Both |  |  |
| Concurrency | Concurrency Safety | — | Is the code free of deadlocks, race conditions, and glitches? | Code |  |  |
| Errors | Error Propagation | — | Does the code propagate and handle errors instead of swallowing errors? | Code |  |  |
| Resource Management | Resource Lifecycle | — | Does each acquisition of a resource (example: connection, file, memory) pair with a release? | Code |  |  |
| Immutability | Immutability | — | Does the code keep each value immutable when the value needs no change? | Code |  |  |
| Data | Compatibility | — | Does each format to store or exchange carry a version and separate compatible changes from incompatible changes? | Both |  |  |
| Security | Least Privilege | Principle of Least Privilege | Does each process run with only the minimum privileges the process needs? | Both |  |  |
| Resource Efficiency | Resource Efficiency | — | Does resource use (example: CPU load, memory use, storage wear) stay within the values of the Chapter 3 non-functional requirements? | Code |  |  |

---

## Appendix

### A.1 References

1. GoodRelax/gr-sw-maker, `process-rules/spec-template-en.md`, ANMS v0.36, commit `d4ae5fd` (the `main` of 2026-12-14)
2. GoodRelax/gr-sw-maker, `process-rules/review-standards-en.md`, applied through [grsmd_review_standards_ja.md](grsmd_review_standards_ja.md). At the time of the spec's review, the spec pinned the Japanese text at `63e6fdc` in [upstream_review_standards_ja.md](upstream_review_standards_ja.md) and the English row names at `b723439`; from 2026-11-15 the spec pinned both at `7015aa4`; since 2026-12-14 the spec pins both at `93c36d6`, upstream version `20261213T150146Z`
3. [grsmd_gen2_spec_ja.md](grsmd_gen2_spec_ja.md) (the main spec; the GRSMD side of the launcher is INV-104, INV-105 and INV-125 there): INV-81 (receiver), INV-104 (launch block), INV-105 ([Save]), INV-125 ([New Tab]), CON-03, CON-08, INV-20
4. RFC 4648, The Base16, Base32, and Base64 Data Encodings

### A.2 Licenses

The launcher adds no dependency. The launcher is part of the GRSMD repository (MIT, `LICENSE`).

### A.3 Open Items

| ID | Undecided point | Places searched | Decider | Provisional handling (first candidate and reasons) | Tests to fix on reversal |
| --- | --- | --- | --- | --- | --- |
| OPI-17 | The terms Program, Save helper and Linked file of 1.11 | The launcher spec, the main spec 5.33, the rulings EX18 and EX22 | Owner | The words that both specs already use | — |
| OPI-16 | The wording of LMSG-1 to LMSG-39, except LMSG-32, LMSG-33, LMSG-34, LMSG-38 and the second sentence of LMSG-37 | The rulings EX23, RM1 and ET1 | Owner | One form for all: what happened, and then what the user can do. The owner reviews a list of the texts later (ruling ET1, 2027-01-01) | The tests of `launcher.test.ts`, `launchProgram.test.ts` and `launcherRegistration.test.ts` that compare a message |
| OPI-15 | The value of the "Program Ready Limit, 100 KiB" | The proposal for the program (the 200 ms requirement), the rulings EX1 to EX23 | Owner | 0.2 s, the limit of the proposal: the trial needed 77 to 149 ms. | AT-LAUNCH-95 |
| OPI-1 | The wording of the Chapter 1 line of reasoning (PUR-1, ISS-1, CH-1 to CH-4) and of the intents of UC-1 and UC-2, and a form of GL-4 that an observation can judge. The AI drafted the sentences in the move to ANMS v0.36 from the earlier text (the earlier 1.1 to 1.3 and the earlier Chapter 2). The earlier CH-1 to CH-3 held facts; the facts moved word for word to AN-1 to AN-3, and CH-1 to CH-3 now hold the matching Challenges on the same topics | The launcher spec (version 0.8), the main spec (SC-29, INV-104, INV-105), the rulings PL-1 to PL-23 as the launcher spec cites the rulings, JGQA question V8 | Owner | The drafted sentences. The Goals keep the meaning of the earlier text (GL-2 now in the active voice), and GL-4 keeps the earlier words "few steps" | None |

### A.4 ID Registry

The tool `tools/launcherTables.mjs` makes the table from the original `spec/data/launcher-id-registry.json`. The name and the meaning of a prefix that the main spec uses too come from the main original `spec/data/id-registry.json`.

| prefix | standsFor | meaning | section |
| --- | --- | --- | --- |
| BG | Background | A fact of the domain | 1.1 |
| PUR | Purpose | A reason for the project | 1.2 |
| AN | Analysis | An observation that leads to the Issues | 1.3 |
| ISS | Issue | The question worth answering | 1.4 |
| CH | Challenge | What to take on for the Issue | 1.5 |
| GL | Goal | The state after the Challenge | 1.6 |
| APR | Approach | A choice that affects the whole launcher | 1.7 |
| TRM | Term | The wording ID of a glossary term | 1.11 |
| SC-L | Scope, Launcher | An in-scope item of the launcher spec. The items have one digit (SC-L1 to SC-L8). The scenarios use the same letters with two digits (SC-L01 to SC-L13) | 1.8, 6.2 |
| OS-L | Out of Scope, Launcher | An out-of-scope item | 1.8 |
| CON-L | Constraint, Launcher | A constraint | 1.9 |
| L | Limitation | A limitation of the launcher spec | 1.10 |
| NTN | Notation | A notation rule | 1.12 |
| UC | Use Case | A use case | 2.1 |
| UCF | Use Case Flow | A flow of linked use cases | 2.2 |
| FR-L | Functional Requirement, Launcher | A functional requirement of the launcher | 3.1 |
| FR-G | Functional Requirement, GRSMD | A functional requirement of the GRSMD side of the launcher. The GRSMD side is the receiver, the build, and [Save] | 3.1 |
| NFR-L | Non-Functional Requirement, Launcher | A non-functional requirement | 3.2 |
| ADR-L | Architecture Decision Record, Launcher | A design decision of the launcher. ADR-L0 is the comparison with the minimum configuration | 4.6 |
| LMSG | Launcher Message | The wording ID of a message | 5.2 |
| AT-LAUNCH | Launcher | An automatic test of the PowerShell launcher. AT-LAUNCH-130 to AT-LAUNCH-143 cover Open with, updates, browser selection and safeguards | 6.1 (`src/__tests__`, `e2e`) |
| AT-LLK | Launcher Link | The launcher link state machine and document wiring | 6.1 (`src/__tests__`) |
| T-L-PERF | Test, Launcher, Performance | The performance test | 6.1 |
| M-L | Manual test, Launcher | A manual test of the launcher (= PRT-AM01 to AM05). The cases are in [gen2_prerelease_test_spec_ja.md](gen2_prerelease_test_spec_ja.md) | 6.1 |
| OPI | Open Item | An undecided point (the main spec and the launcher spec share one series of numbers) | A.3 |
| PL | PowerShell Launcher | An owner ruling on the PowerShell launcher (PL-1 to PL-23). The rulings are of 2026-10-30. PL-1 to PL-13: the Q&A sheet of the branch `feature/ps1-launcher`; PL-14 to PL-18: the Q&A sheet of the review; PL-19 to PL-23: the Q&A sheet of the save path. PL-14 replaces the place of PL-6; PL-22 replaces the clipboard of PL-5 | Records outside the spec (the Q&A sheets of 2026-10-30) |
| RL | Relay and Links | An owner ruling on GRSMD Relay and the links of a document (RL-1 to RL-13). RL-12: the launcher writes the place of the original `GRSMD.html` | Records outside the spec (`records/owner-qa/goodrelax-qa-j-grsmd.md`) |
| RVF | Review Finding | A review finding kept in the ledger (deferred or accepted) | Records outside the spec ([review_findings_ja.md](review_findings_ja.md)) |
| INV | Invariant | An invariant requirement (EARS). The launcher spec cites the ones of the main spec | Records outside the spec ([grsmd_gen2_spec_ja.md](grsmd_gen2_spec_ja.md)) |
| CON | Constraint | A constraint. The launcher spec cites the ones of the main spec | Records outside the spec ([grsmd_gen2_spec_ja.md](grsmd_gen2_spec_ja.md)) |
| SC | Scope | An item in scope. The launcher spec cites the ones of the main spec | Records outside the spec ([grsmd_gen2_spec_ja.md](grsmd_gen2_spec_ja.md)) |
| OS | Out of Scope | An item out of scope. The launcher spec cites the ones of the main spec | Records outside the spec ([grsmd_gen2_spec_ja.md](grsmd_gen2_spec_ja.md)) |
| PRT | Pre-Release Test | A manual pre-release test case (example: PRT-A01; the letters name the section). The launcher spec cites the ones of the pre-release test spec | Records outside the spec ([gen2_prerelease_test_spec_ja.md](gen2_prerelease_test_spec_ja.md)) |
| JGQA question | J-team GoodRelax Q&A, question | A question of the owner's Q&A sheet of GRSMD, with the owner's answer (example: V5) | Records outside the spec (`records/owner-qa/goodrelax-qa-j-grsmd.md` on the branch `develop`) |
| Review n (letter and number) | Review finding of the launcher branch | A finding of the reviews 1 to 4 of 2026-10-30 and 2026-10-31 (example: Review 1 (M2)); the earlier changelog names the findings | Records outside the spec (the review reports of the branch `feature/ps1-launcher`) |

### A.5 Hand-over Approaches Compared (PL-2, PL-3)

Measured on the reference PC, 2026-10-30, with Playwright on throwaway local pages and a server on 127.0.0.1 only (no outside request):

- A page in a temporary folder that sets `window.name` to 7 MB and moves to a `file:///` page in another folder: the 7 MB arrive in Edge 156, Chrome 156 and Firefox; WebKit clears `window.name`.
- When that page does not clear `window.name` and the user then opens a web site in the same tab, Edge and Chrome hand the 7 MB to the web site; Firefox clears `window.name`.
- A web page cannot navigate to a `file:///` page in any of the measured browsers.
- Launcher work: 2 KB file, copy 49 ms / small page 19 ms; 5 MB file, about 0.4 to 0.5 s for either (mostly Base64).

| Viewpoint | Copy + slot (chosen) | Copy + before `</head>` | `window.name` + check | `window.name` only |
| --- | --- | --- | --- | --- |
| New input entry | None | None | Any local `file:///` page | Any local `file:///` page |
| Content left in the browser | None | None | Crosses to the next web site when the page does not clear the content | Same, more likely |
| Content on disk | Until deleted | Until deleted | Until deleted | Until deleted |
| Browser dependence | None | None | Relies on `window.name` across `file:///` | Same |
| Old build told apart | Yes (slot) | No | Yes | No |
| Usability | Tab shows the copy; F5 fails after delete | Same | Tab shows GRSMD.html | Same |
| Size limit | None | None | 7 MB tested | 7 MB tested |

Rejected before the comparison: the content in the URL (kept in history; about 32,000 characters on a command line), delivering the page from a local server (ADR-L13), browser remote debugging (opens a control port), the page reading a neighbor file (blocked by the browser and the CSP), the clipboard (PL-2).

### Revision 20270101T000003Z

| Version | Change | Changed IDs | Basis |
| --- | --- | --- | --- |
| 20270101T000003Z | The program recognizes the registered script as the `.html` default, and both launchers use the named browsers for a target that is a temporary copy. The registration counts an identifier without an account as another user in a network place. Cleanup of the program folder looks at a redirect of that folder alone. A program that fails the executable check while a tab uses the program gets a stage name. After a recovery the saved file keeps the inheritance marks of the access rules. | Added: FR-L89, AT-LAUNCH-139 to AT-LAUNCH-143. Changed: FR-L42, FR-L52, FR-L79, 4.3, 4.4, 5.1, 5.3, 6.1, A.4. | GRSMD BOSS ruling 2027-01-01 (launcher review) |
