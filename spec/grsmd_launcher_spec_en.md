**Version:** 20261227T083000Z
**Template:** ANMS v0.36
**Changelog:** [grsmd_launcher_spec_changelog_en.md](grsmd_launcher_spec_changelog_en.md)

# GRSMD Launcher (Open-Grsmd.ps1) Specification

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
| AN-2 | Every way of carrying a document into a browser page must keep the privacy rules of GRSMD: no network, no browser storage, no weaker CSP (main spec CON-03, CON-11, CON-12, INV-20) |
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
| GL-3 | CH-2 | The privacy rules of GRSMD hold: no network, nothing in browser storage, the CSP as before, no new way for a web page to push a document into GRSMD. |
| GL-4 | CH-4 | Saving the edited file back takes few steps although GRSMD has no handle to the file (PL-5). |

### 1.7 Approach

The decisions of the launcher stay in 4.6 (ADR-L1 to ADR-L11), and 4.1 gives the overview of the approach. 1.7 holds only the decision on the machine-readable sources.

| ID | Text |
| --- | --- |
| APR-1 | The launcher code is one file (`launcher/Open-Grsmd.ps1`), and one reading of the launcher spec takes about 20,000 to 30,000 tokens (about 3 % of the window). The window of the AI in use holds about 1,000,000 tokens. The project keeps the glossary and the ID registry of the launcher spec in JSON (`spec/data/launcher-glossary.json`, `spec/data/launcher-id-registry.json`), and a tool makes the tables of 1.11 and A.4 from the JSON. The spec has no state transition table (4.4). The owner decided on JSON on 2026-12-22 (JGQA question LO4). |

### 1.8 Scope

**In scope**

| ID | Item |
| --- | --- |
| SC-L1 | `launcher/Open-Grsmd.ps1`: a script for Windows PowerShell 5.1 and PowerShell 7 on Windows |
| SC-L2 | The launch slot in the GRSMD build and the slot's build check |
| SC-L3 | The receiver's reading of the launch block (main spec INV-104) |
| SC-L4 | The script's built-in help (`Get-Help`), with examples for a terminal and a desktop shortcut (PL-12) |
| SC-L5 | Tests: Vitest (unit and script runs), one Playwright e2e (PL-11) |
| SC-L6 | `launcher/Register-Grsmd.ps1`: the registration of GRSMD for a double-click on `.md` and `.markdown`, and the removal of the registration (JGQA EX6 = a) |
| SC-L7 | The pictures next to the target file (main spec INV-143) |

**Out of scope**

| ID | Item | Reason |
| --- | --- | --- |
| OS-L1 | Saving over the original file (Ctrl+S writes to the file) | GRSMD gets no file handle (L-1). PL-5 accepts Save as; [Save] makes Save as one paste (PL-19) |
| OS-L2 | Explorer integration other than the double-click of SC-L6 (Send to, context menu) | PL-12 |
| OS-L3 | GitHub Pages GRSMD | PL-1. Taking the page from the web would be a network request |
| OS-L4 | macOS and Linux | The launcher does not target PowerShell on those systems. The browser start is a Windows way |
| OS-L5 | Attaching the script to a GitHub Release | Not asked. A user takes the script from the repository |
| OS-L6 | Opening several files at once | One page holds one document (main spec OS-04) |
| OS-L7 | The launcher in GRSMD's own help ([?]) | PL-15: the launcher is an option outside GRSMD; the launcher's help is the script's own (`Get-Help`, FR-L14) and the README only. GRSMD's help has one [Save] line that does not name the launcher (PL-23, main spec INV-105 (7)) |

### 1.9 Constraints

| ID | Constraint |
| --- | --- |
| CON-L1 | The launcher makes no network request. The launcher uses no web cmdlet or class (`Invoke-WebRequest`, `Invoke-RestMethod`, `Start-BitsTransfer`, `System.Net.WebClient`, `System.Net.Http.HttpClient`, `curl`, `wget`) |
| CON-L2 | Nothing of the document goes into browser storage (main spec CON-03, CON-13). The receiver removes the launch block from the page after the receiver reads the launch block |
| CON-L3 | The CSP of GRSMD stays the same (main spec INV-20). The build's script and `text/plain` checks do not become looser |
| CON-L4 | The script is English and ASCII only: code, comments, messages, help (main spec CON-06) |
| CON-L5 | `Open-Grsmd.ps1` does not change the execution policy, the registry or any setting. The script writes only the temporary copy (in the temp folder) and `grsmd-launcher-personal-help.md` next to the script. The script does not touch the clipboard (PL-22). `Register-Grsmd.ps1` alone changes the registry, and only under `HKEY_CURRENT_USER` (FR-L40) |
| CON-L6 | No new dependency (npm or other). No `npx` in the tests or the tools |
| CON-L7 | The size limit is the one of GRSMD: the "Maximum Target Size" of the 5.1 Configuration table (main spec CON-08, `CONFIG.fileDrop.maxBytes`) |

### 1.10 Limitations

| ID | Limitation | Effect | Way around |
| --- | --- | --- | --- |
| L-1 | Ctrl+S cannot write to the original file | Save asks where to save (Chrome, Edge) or downloads (Firefox), as after a drop in Firefox | Press [Save] in GRSMD ([Save] puts the path on the clipboard, main spec INV-105), paste the path as the file name with Ctrl+V, confirm the overwrite. Later saves write to the file. In Firefox, [Save] downloads the file and puts the path on the clipboard at each press: paste the path where Firefox asks where to save (when the user sets Firefox to ask) |
| L-2 | The temporary copy holds the document on disk until the launcher removes the copy | The document is in the temp folder for `KeepSeconds` (5.1; Ctrl+C deletes the copy at once). When the user closes the window during the wait, the copy stays until a later run after the copy's delete time (FR-L08) | The temp folder is `%TEMP%\grsmd-launcher`, outside synced folders (PL-14). The user can open and empty the folder |
| L-3 | The tab shows the temporary copy's address | After the launcher removes the copy, the browser's reload (F5) shows "file not found". GRSMD keeps working, and [New Tab] opens `GRSMD.html` (FR-G12) | Run the launcher again |
| L-4 | The script waits `KeepSeconds` before the script ends | The terminal or the shortcut's window stays open for that time (at least the "Minimum KeepSeconds With a Browser" of 5.1 when the launcher starts a browser, FR-L18) | `-KeepSeconds` sets the time |
| L-5 | `GRSMD.html` must have the launch slot | The launcher refuses an older build (FR-L06) | Use a newer `GRSMD.html` |
| L-6 | [Save] replaces the clipboard's former content with the path (only before the first save of a launched document) | Windows clipboard history (Win+V), when on, keeps the path | - |
| L-8 | [New Tab] opens the `GRSMD.html` of the launch, at the place of the launch | After the user moves or deletes `GRSMD.html`, [New Tab] shows "file not found" | Run the launcher again |
| L-7 | `grsmd-launcher-personal-help.md` holds the full path of the user's temp folder (the path has the user's name) | The file is personal; a copy of the launcher's folder shared with others would show the user's name | Ignored by git (`launcher/grsmd-launcher-personal-help.md`). The file holds nothing of the opened files |

### 1.11 Glossary

The tool `tools/launcherTables.mjs` makes the table from the original `spec/data/launcher-glossary.json` (APR-1). An editor changes the original and runs `npm run generate`. A term of the main spec (the row `receiver`) comes from the main original `spec/data/glossary.json`. The rows from `path` down hold the external identifiers. The owner confirmed the terms (JGQA GL11, GL12 2026-12-24; JGQA GL13 2026-12-25).

| Key | Term (label) | Definition | Rephrasings to Avoid | Rename History | Ruling Record |
| --- | --- | --- | --- | --- | --- |
| launcher | Launcher | The script `launcher/Open-Grsmd.ps1` | — | — | JGQA GL11, GL12 2026-12-24 |
| grsmdHtml | GRSMD.html | A GRSMD build (the file named GRSMD.html of a release) that the user keeps on the PC (PL-1) | — | — | JGQA GL11, GL12 2026-12-24 |
| targetFile | Target file | The file that the user names on the command line | — | — | JGQA GL11, GL12 2026-12-24 |
| launchSlot | Launch slot | The HTML comment `<!--grsmd-launch-slot-->` in the `<head>` of the build. The launcher replaces the comment | — | — | JGQA GL11, GL12 2026-12-24 |
| launchBlock | Launch block | `<script type="text/plain" id="grsmd-launch-file" data-name="..." data-path="..." data-last-modified="..." data-grsmd-url="...">...</script>`: the target file's name, full path, last write time and bytes, and the URL of `GRSMD.html` (5.3) | — | — | JGQA GL11, GL12 2026-12-24 |
| temporaryCopy | Temporary copy | A copy of `GRSMD.html` with the launch block in place of the launch slot: `%TEMP%\grsmd-launcher\grsmd-launch-<delete time>-<32 hex>.html` (FR-L07) | — | — | JGQA GL11, GL12 2026-12-24 |
| deleteTime | Delete time | The UTC time from which any run may delete a copy: the time of writing plus that run's `KeepSeconds`, in the copy's name | — | — | JGQA GL11, GL12 2026-12-24 |
| tempFolder | Temp folder | `%TEMP%\grsmd-launcher`: the folder `grsmd-launcher` in the user's temporary folder (`[System.IO.Path]::GetTempPath()`, from `TMP` / `TEMP`) (PL-14). Outside the repository and outside synced folders such as OneDrive | — | — | JGQA GL11, GL12 2026-12-24 |
| receiver | Receiver | A small script that runs before the core (`boot.ts`, which the build makes from `bootScript.ts`). The receiver sets `window.__grsmdBoot`, receives the notes that the data of a library has arrived, and holds in memory only the drops and pastes that come before the core runs (INV-81 (4)). | — | — | JGQA GL11, GL12 2026-12-24 |
| earlyInput | Early input | The last drop or paste that the receiver keeps until the core runs (`takeEarlyInput`) | — | — | JGQA GL11, GL12 2026-12-24 |
| personalHelp | Personal help | `grsmd-launcher-personal-help.md` next to the launcher: the temp folder's full path, how to open the folder, and where the usage is (5.3, PL-16 to PL-18) | — | — | JGQA GL11, GL12 2026-12-24 |
| referencePc | Reference PC | The development PC of 2026-10-30: Windows 11 Pro, PowerShell 7.6.9 and Windows PowerShell 5.1, Edge 156, Chrome 156 | — | — | JGQA GL11, GL12 2026-12-24 |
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
| trigger | When the user starts the launcher with a target file |
| precondition | — |
| postcondition | The system holds the target file as a dropped file, together with the full path of the target file. The system has deleted the temporary copy. |

**steps**

1. The user provides the target file to the system.
2. The system shows the target file in GRSMD as after a drop.

**rejection**

- RJ1 (step 1) If the system finds the target file missing, unreadable, a folder, or over the size limit, or finds `GRSMD.html` missing, unreadable, or without the launch slot, or finds `KeepSeconds` under the floor for a browser start, the system shows the error and ends before the system writes anything.
- RJ2 (step 1) If the browser that the user names is missing, the system shows the error and ends before the system writes anything.
- RJ3 (step 1) If the system refuses the target file by the rules of a drop (main spec INV-11, INV-18, INV-21), the system shows the message of the refusal.
- RJ4 (step 1) If the system fails to decode the target file from the launch block, the system starts GRSMD empty and writes one warning to the console.

#### UC-2 Save the document over the target file (SaveOverTargetFile)

| Field | Content |
| -- | ---- |
| intent | The user saves the edited document over the target file. (provisional: OPI-1) traces: UCF-1 |
| trigger | When the user starts a save of a document that the launcher opened |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The system has saved the document: to the target file, or as a download where the browser saves by download. |

**steps**

1. The user asks the system to save the document.
2. The system puts the full path of the target file on the clipboard.
3. The system asks the user for the place to save.
4. The user provides the full path as the file name.
5. The user confirms the overwrite of the target file.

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
| FR-L04 | If the target file is larger than the "Maximum Target Size" of the 5.1 Configuration table, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | — |
| FR-L17 | The launcher shall accept a target file from 0 bytes up to the "Maximum Target Size" of the 5.1 Configuration table, whatever the content of the target file is (GRSMD decides on the content as on a drop). | UC-1.OK, GL-2 | — |
| FR-L05 | The launcher shall take `GRSMD.html` from the path of `-GrsmdPath` (5.1; the default is `GRSMD.html` in the folder of the launcher). | UC-1.OK | PL-4 |
| FR-L19 | If the `GRSMD.html` of FR-L05 is missing, then the launcher shall end with exit code 1 and the error of 5.2 that names the tried path, before the launcher writes anything. | UC-1.RJ1 | — |
| FR-L35 | If the launcher fails to read the target file or the `GRSMD.html` of FR-L05, then the launcher shall end with exit code 1 and the error of 5.2 that names the path and the reason, before the launcher writes anything. | UC-1.RJ1 | Review of the whole product, 2026-12-24 |
| FR-L06 | If `GRSMD.html` has no launch slot before the first `</head>`, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | ADR-L4 |
| FR-L18 | Where the `-NoStart` switch is off, if `KeepSeconds` is less than the "Minimum KeepSeconds With a Browser" of the 5.1 Configuration table, then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ1 | Review 1 (M2) |
| FR-L16 | Where the `-Browser` setting is `Edge`, `Chrome`, or `Firefox` and the `-NoStart` switch is off, if the named browser has no entry under `App Paths` (`msedge.exe` / `chrome.exe` / `firefox.exe`, current user first, then the machine), then the launcher shall end with exit code 1 and the error of 5.2 before the launcher writes anything. | UC-1.RJ2 | PL-7 |
| FR-L08 | When the checks (FR-L03 to FR-L06, FR-L16, FR-L18, FR-L19, FR-L35) have passed, the launcher shall delete the copies in the temp folder whose delete time (in the name, FR-L07) has passed. | UC-1.OK, GL-3 | PL-13, ADR-L8 |
| FR-L20 | If the launcher fails to delete a copy of FR-L08, then the launcher shall print the warning of 5.2 without ending the run. | UC-1.OK | — |
| FR-L27 | When the checks have passed, the launcher shall write the personal help (5.3) next to the launcher, before the sweep of FR-L08. | UC-1.OK | PL-16, PL-17, PL-18 |
| FR-L28 | While the personal help already holds the same text, the launcher shall keep the personal help unchanged. | UC-1.OK | PL-16, PL-17, PL-18 |
| FR-L29 | If the launcher fails to write the personal help, then the launcher shall print the warning of 5.2 without ending the run. | UC-1.OK | PL-16, PL-17, PL-18 |
| FR-L07 | The launcher shall write the temporary copy into the temp folder as the bytes of `GRSMD.html` with the launch block (5.3) in place of the first launch slot, under the name `grsmd-launch-<delete time>-<32 hex>.html`, where the delete time is the UTC time of writing plus `KeepSeconds`, as `yyyyMMddTHHmmssZ`. | UC-1.OK | ADR-L8 |
| FR-L32 | While the temp folder is missing, when the checks have passed, the launcher shall create the temp folder before the launcher writes the temporary copy (FR-L07). | UC-1.OK | — |
| FR-L09 | Where the `-NoStart` switch is off, the launcher shall open the temporary copy with the browser that `-Browser` chooses: `Default` = the program that Windows associates with `.html`; `Edge` / `Chrome` / `Firefox` = the program of FR-L16, with the `file:///` URL of the copy. | UC-1.OK | PL-7 |
| FR-L23 | When the launcher has started the browser, the launcher shall print the line "Opened in GRSMD" of 5.2. | UC-1.OK | — |
| FR-L10 | The launcher shall put the full path of the target file in the launch block (`data-path`, 5.3), for the [Save] of GRSMD (main spec INV-105). | UC-2.OK | PL-19, PL-22 |
| FR-L36 | The launcher shall put the last write time of the target file in the launch block (`data-last-modified`, 5.3), for the file information of GRSMD (main spec INV-104). | UC-1.OK | RVF-119 |
| FR-L33 | The launcher shall put the `file:` URL of the `GRSMD.html` of FR-L05 in the launch block (`data-grsmd-url`, 5.3), for the [New Tab] of GRSMD (main spec INV-125). | UC-1.OK | RL-12; owner ruling JGQA KD9 = a, 2026-12-21 |
| FR-L34 | If the path of `GRSMD.html` has no `file:` URL (example: a path that starts with `\\?\`), then the launcher shall leave out `data-grsmd-url`. | UC-1.OK | ADR-L11 |
| FR-L21 | When the launcher has started the browser, the launcher shall print the [Save] line of 5.2. | UC-2.OK | PL-22 |
| FR-L12 | Where the `-NoStart` switch is on, the launcher shall print the line `Temporary copy: <full path>` of 5.2 instead of starting a browser. | UC-1.OK | — |
| FR-L26 | The launcher shall leave the clipboard unchanged. | GL-3 | PL-22 |
| FR-L24 | When the launcher has written the copy and has started the browser or has printed the line of FR-L12, the launcher shall print the waiting line of 5.2. | UC-1.OK | — |
| FR-L11 | When the launcher has printed the waiting line, the launcher shall wait `KeepSeconds` seconds (5.1) before the launcher ends. | UC-1.OK | PL-6 |
| FR-L15 | When the launcher ends (after the wait, on an error, or on Ctrl+C), the launcher shall delete the temporary copy (or the written part of the copy) (L-2 covers a closed window). | UC-1.OK, GL-3 | PL-13 |
| FR-L30 | When the launcher has deleted the temporary copy of the run (FR-L15: after the wait, on an error, or on Ctrl+C), the launcher shall print the line "Deleted the temporary copy" of 5.2. | UC-1.OK | Owner request 2026-10-30 |
| FR-L31 | When the launcher has deleted an old copy (FR-L08), the launcher shall print the line "Deleted an old temporary copy" of 5.2. | UC-1.OK | Owner request 2026-10-30 |
| FR-L25 | If the launcher fails to delete the temporary copy at the end, then the launcher shall print the warning of 5.2. | UC-1.OK | — |
| FR-L13 | If the launcher fails to write the temporary copy or fails to start the browser, then the launcher shall end with exit code 1 and the error of 5.2. | UC-1.OK | — |
| FR-L14 | The launcher shall carry a comment-based help (`Get-Help Open-Grsmd.ps1 -Full`) with the synopsis, every parameter, examples for a terminal and for a desktop shortcut, the [Save] and Ctrl+V tip (L-1), and the way to run a downloaded script without a change of the execution policy. | UC-1.OK | PL-12 |
| FR-L37 | When another program or a shortcut runs the launcher with `-Path`, `-GrsmdPath`, `-Browser`, `-KeepSeconds`, or `-NoStart`, the launcher shall give the parameter the meaning that 5.1 of version 20261226T092000Z states, also after a later version replaces the parameter with another form. | UC-1.OK | Owner ruling JGQA EX2 = a, 2026-12-26: the names and the meanings are a promise to other tools. The promise stands until the owner decides the new form of the external editor (JGQA EX1, EX3-2); the owner then decides the end of the promise again |
| FR-L38 | Where the `-ErrorWindow` switch is on, when the launcher ends with an error of 5.2, the launcher shall show the message in a window before the launcher ends. | UC-1.RJ1, UC-1.RJ2 | A double-click has no console window |
| FR-L39 | When the user runs `Register-Grsmd.ps1`, the registration script shall write the registry values of 5.3. | UC-1.OK | JGQA EX6 = a |
| FR-L40 | The registration script shall write and delete under `HKEY_CURRENT_USER` only. | GL-3 | JGQA EX6 = a |
| FR-L41 | Where the `-Plan` switch is on, the registration script shall print each change of the registry and shall change nothing. FR-L43 and FR-L44 apply to a run with `-Plan` too. | UC-1.OK | JGQA EX6 = a |
| FR-L42 | Where the `-Remove` switch is on, the registration script shall delete the keys of GRSMD and only the values of GRSMD in the shared keys of 5.3. | UC-1.OK | JGQA EX6 = a |
| FR-L43 | If `Open-Grsmd.ps1` or `GRSMD.html` is missing next to the registration script, then the registration script shall end with exit code 1 and the error of 5.2 before the registration script writes anything. | UC-1.RJ1 | — |
| FR-L44 | If the path of the folder has a `%` sign, then the registration script shall end with exit code 1 and the error of 5.2 before the registration script writes anything. | UC-1.RJ1 | Windows replaces `%1` in the command |
| FR-L45 | When the registration script has written the values, the registration script shall tell the Explorer and shall open the page of the Windows Settings where the user chooses the default app. | UC-1.OK | Windows lets no program make the choice |
| FR-L46 | The registration script shall carry a comment-based help with the synopsis, every parameter and examples. | UC-1.OK | — |
| FR-L47 | If the registration script fails to change the registry, then the registration script shall end with exit code 1 and the error of 5.2. | UC-1.RJ1 | — |
| FR-L48 | If the registration script cannot tell the Explorer about the change, then the registration script shall print the warning of 5.2 and shall go on. | UC-1.OK | The registry holds the change by then |
| FR-L49 | If an error that no other requirement names stops the launcher, then the launcher shall end with exit code 1 and the error of 5.2 that gives the reason. | UC-1.RJ1 | A double-click shows only the errors of 5.2 (FR-L38) |

**GRSMD (receiver and build). The normative text is main spec INV-104, INV-105 and INV-125; the rows here trace the main spec.**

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
| NFR-L02 | The launcher file shall contain none of the network names of CON-L1. | GL-3 | — |
| NFR-L03 | When a run ends in any way other than a closed window (the states Done and Failed of 4.4), the launcher shall leave none of the copies of the run in the temp folder. | GL-3 | PL-13 |
| NFR-L04 | The launcher shall run with the same results on Windows PowerShell 5.1 and on PowerShell 7 (Windows 10 and 11). | UC-1.OK | — |
| NFR-L05 | The launcher file shall hold only the bytes 0x20 to 0x7E, TAB, LF, and CR. | UC-1.OK | — |
| NFR-L06 | The build shall grow by at most the "Launch Slot Size Limit" of the 5.1 Configuration table for the launch slot and the explaining comment of the launch slot. | UC-1.OK | — |
| NFR-L7 | The build with the launch slot shall stay within the "Build Gzip Limit" of the 5.1 Configuration table (the gzip limit of the main spec, unchanged by the launcher). | UC-1.OK | — |

---

## 4. Architecture

### 4.1 Architecture Concept

The launcher is a small imperative shell around pure helpers (functional core, imperative shell). On the GRSMD side the change sits in the receiver and the pure rules of early input; the core stays the same. Layers use the Clean Architecture legend of the template.

Overview of the approach (the decisions: 4.6):

- The user keeps `GRSMD.html` (a GRSMD build) on the PC (PL-1).
- A PowerShell script `launcher/Open-Grsmd.ps1` (PL-9) writes a temporary copy of `GRSMD.html` into the temp folder `%TEMP%\grsmd-launcher` (PL-14; the temp folder replaces the folder next to the script of PL-6, which a cloud service may sync). In the copy, the script replaces the **launch slot** (one HTML comment in `<head>`) with the **launch block**: a `<script type="text/plain">` element that holds the file's name, full path and bytes, and the URL of `GRSMD.html`, in Base64. The script opens the copy in a browser (PL-3).
- The receiver of GRSMD (`src/js/boot.ts`, main spec INV-81 (4)) reads the launch block when the receiver starts, removes the block from the page, and hands the file to the core as an early drop. The core opens the file on the drop path.
- The launch block never executes, so the CSP and the CSP's hashes stay unchanged.
- A launched document is always an early input: the document opens while the browser still parses the rest of the page (the on-demand libraries). The early opening needs the receiver fix of main spec INV-81 (2) (2026-10-30): an element that the page adds at the end of `<body>` during parsing (Mermaid's tooltip) no longer hides a library's data block from the block's arrival note.
- GRSMD's [Save] button (main spec INV-105) puts the file's full path from the block on the clipboard when the user presses [Save], so that the save dialog takes one paste (PL-5, PL-19 to PL-21). The script does not touch the clipboard (PL-22).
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
    Save -->|"puts the path"| Clip["Clipboard"]:::framework
    Build["Build<br/>vite.config.js launch-slot check"]:::framework -->|"puts one slot in head"| Fs
    classDef entity fill:#FF8C00,stroke:#333,color:#000
    classDef usecase fill:#FFD700,stroke:#333,color:#000
    classDef adapter fill:#90EE90,stroke:#333,color:#000
    classDef framework fill:#87CEEB,stroke:#333,color:#000
```

| Component | Responsibility | Public interface | traces | Purity |
| --- | --- | --- | --- | --- |
| OpenFileInGrsmd: the launcher main flow (`Open-Grsmd.ps1`) | Check the inputs, write the copy, start the browser, wait and delete | The command line of 5.1 | UC-1 | non-pure |
| Launch block rules (in the script) | Turn a file name and bytes into the launch block text; find the launch slot in the bytes of a build; turn a path into a URL | `New-LaunchBlock(Name, FullPath, GrsmdUrl, Bytes)` returns the block text; `Get-FileUrl(FullPath)` returns the `file:` URL of a path, or an empty text; `Find-LaunchSlot(Html)` returns the byte offset of the slot inside `<head>`, or -1 | FR-L06, FR-L07, FR-L10, FR-L33, FR-L34 | pure |
| `readLaunchBlock` (`earlyInput.ts`) | Turn a launch block element into `{name, path, bytes}` or `null` | `readLaunchBlock(block)`; `isLaunchBlock(element, head)` returns a boolean | FR-G02, FR-G04, FR-G08 | semi-pure-immutable (reads the element) |
| `readGrsmdUrl` (`earlyInput.ts`) | Turn a launch block element into the `file:` URL of `GRSMD.html` or `null` | `readGrsmdUrl(block)` | FR-G12, FR-G13 | semi-pure-immutable (reads the element) |
| Receiver (`boot.ts`) | Take the block at start, remove the block, keep the file (and the file's full path) as the early drop, keep the URL of `GRSMD.html` for the page | `takeEarlyInput()`, `grsmdUrl` | FR-G02, FR-G03, FR-G05, FR-G07, FR-G08, FR-G13, FR-G14 | non-pure |
| GRSMD core (the drop path of `UIController`) | Open the early drop with every check of a drop (main spec INV-11, INV-17, INV-18, INV-21) | The drop path of the main spec | FR-G11 | non-pure |
| SaveOverTargetFile: [Save] (`UIController.saveFromButton`) | Put the full path of a launched document on the clipboard before the document's first save, then save as Ctrl+S does (main spec INV-105) | `saveFromButton()` | UC-2 | non-pure |
| [New Tab] (`UIController._openNewTab`) | Open `GRSMD.html` by the URL of the launch block, else the address of the tab | `_openNewTab()` | FR-G12 | non-pure |
| `launchSlotError` (`vite.config.js`) | Say what is wrong with the slot in a built HTML text, or null | `launchSlotError(html)` returns a string or null | FR-G01, FR-G06 | pure |

### 4.3 File Structure

```text
launcher/
  Open-Grsmd.ps1          the launcher (FR-L01 to FR-L38, FR-L49)
  Register-Grsmd.ps1      the registration of the double-click (FR-L39 to FR-L48)
  GRSMD.html              placed by the user (ignored by git)
  grsmd-launcher-personal-help.md   written by the launcher (ignored by git, PL-16 to PL-18)
%TEMP%\grsmd-launcher\     temporary copies (outside the repository, PL-14)
src/index.html            the launch slot before </head> (FR-G01)
src/js/earlyInput.ts      LAUNCH_BLOCK_ID, isLaunchBlock, readLaunchBlock, readGrsmdUrl (FR-G02, FR-G04, FR-G08, FR-G13)
src/js/boot.ts            the receiver takes the block (FR-G02 to FR-G05, FR-G08, FR-G13, FR-G14)
src/js/classes/UIController.ts   [Save] (FR-G09, FR-G10, main spec INV-105), [New Tab] (FR-G12, main spec INV-125)
src/js/classes/HoldMarkdownDocument.ts, CodeEditController.ts   pathToOffer, isSavedByDownload (FR-G09, FR-G10)
vite.config.js            LAUNCH_SLOT, launchSlotError, the launch-slot plugin (FR-G01)
src/__tests__/launcher.test.ts       AT-LAUNCH-01 to 19, 33 to 35, 43, 52, 53, 56, 58 to 64, 66 to 70: static checks and script runs
src/__tests__/launchBlock.test.ts    AT-LAUNCH-20 to 32, 36, 47 to 49: the block, the receiver, the slot
src/__tests__/UIController.saveButton.test.ts   AT-LAUNCH-37 to 39, 45, 46: [Save]
src/__tests__/UIController.documentLinks.test.ts   AT-LAUNCH-50, 51: [New Tab]
e2e/launcher.e2e.js       AT-LAUNCH-40 to 42, 44, 44b, 54, 55, 65: the copy opened in a browser, [Save], [New Tab], the pictures next to the file
```

### 4.4 Domain Model

**Launch block** (5.3): one element, five values.

| Value | Where | Type | Meaning | traces |
| --- | --- | --- | --- | --- |
| name | attribute `data-name` | Base64 of the UTF-8 bytes of the target file's name (no folder) | The file name the drop path uses (classification by extension, Save as name) | FR-G02 |
| path | attribute `data-path` | Base64 of the UTF-8 bytes of the target file's full path | What [Save] puts on the clipboard (FR-L10, FR-G08, FR-G09) | FR-L10, FR-G08, FR-G09 |
| last modified | attribute `data-last-modified` | Decimal digits: the milliseconds since 1970-01-01 UTC | The time that the file information of GRSMD shows (FR-L36, FR-G15) | FR-L36, FR-G15, FR-G16 |
| GRSMD URL | attribute `data-grsmd-url` | Base64 of the UTF-8 bytes of the `file:` URL of `GRSMD.html` | What [New Tab] opens (FR-L33, FR-G12) | FR-L33, FR-L34, FR-G12, FR-G13 |
| bytes | element text | Base64 of the target file's bytes | The file's content, unchanged | FR-L07, FR-G02 |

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
| Checking | Read every input before the launcher writes anything | FR-L03, FR-L04, FR-L06, FR-L16, FR-L18, FR-L19, FR-L35 |
| Writing | Write the personal help, sweep the old copies, write the temporary copy | FR-L07, FR-L08, FR-L27, FR-L32 |
| Starting | Start the browser, or print the path of the copy with `-NoStart` | FR-L09, FR-L12 |
| Waiting | Wait `KeepSeconds` | FR-L11, FR-L24 |
| Done | Delete the temporary copy and end with exit code 0 | FR-L15, FR-L30 |
| Failed | Print the error and end with exit code 1 | FR-L13, FR-L15 |
| Stopped | End without the deletion (a closed window); a later run sweeps the copy | FR-L08 |

The launcher run is a straight sequence in one script, and the code holds no state machine for the run. The spec keeps no state transition table (5.x State Management) for the run.

The receiver adds no state: the launch file is one more source of the existing early input (main spec 3.3 11-g, the row `earlyInputArrived` in `receiving`).

### 4.5 Behavior

traces: UC-1, UC-2

```mermaid
sequenceDiagram
    participant U as User
    participant L as Launcher
    participant F as Temp folder
    participant B as Browser
    participant R as Receiver boot.ts
    participant C as GRSMD core
    U->>L : Open-Grsmd.ps1 note.md
    L->>L : check file, size, GRSMD html, slot
    L->>F : delete old copies, write copy with launch block
    L->>B : open copy
    L->>U : message
    B->>R : parse head, run receiver
    R->>R : read launch block, remove it, keep early drop
    B->>C : run core
    C->>R : takeEarlyInput
    C->>C : open as a dropped file
    U->>C : Save button
    C->>U : path on clipboard, save dialog
    L->>F : after KeepSeconds delete copy
```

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
| ADR-L10 | Accepted | A page cannot open the save dialog at a path (`showSaveFilePicker` takes only a handle or a well-known folder; `suggestedName` is a name), and any later copy replaces a path put on the clipboard at launch (the owner's manual check) | The launcher passes the full path in the block (`data-path`); GRSMD's [Save] puts the path on the clipboard when the user presses [Save], before the first save (main spec INV-105) | The page holds the full path in memory until the first save (5.3); L-6. The launcher no longer touches the clipboard | Owner, PL-19 to PL-22 |
| ADR-L11 | Accepted | The launcher deletes the copy after `KeepSeconds`, and [New Tab] opened the address of the copy (defect R7) | The launcher passes the place of the original `GRSMD.html` in the block. The value is the `file:` URL, not the path: the launcher already makes such URLs with .NET, which escapes `#`, `%` and non-ASCII characters, so GRSMD needs no path rules of Windows. The URL is optional: a path without a URL, and an older launcher or an older `GRSMD.html`, keep working with the former [New Tab] | The page holds the place of `GRSMD.html` in memory until the tab closes (5.3); L-8. The copy on disk holds the place too, under the limits of L-2 | Owner, RL-12 (the form: session) |
| ADR-L12 | Accepted | A double-click starts a program without a console, and PowerShell alone shows a black window for the whole wait | The registered command runs the launcher under `conhost.exe --headless`, a part of Windows, so the launcher needs no further file | The launcher shows an error in a window (`-ErrorWindow`). If a later Windows drops the switch, a small program takes the place of `conhost.exe` | Session, trial of 2026-12-26 |
| ADR-L7 | Accepted | The core already opens a dropped file with all the core's checks | The receiver hands the launch file over as an early drop | GL-2 holds by construction. No second open path | Session |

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
| `-GrsmdPath` | string | `GRSMD.html` in the launcher's folder | - | The GRSMD build to copy (FR-L05) |
| `-Browser` | `Default`, `Edge`, `Chrome`, `Firefox` | `Default` | The four values | The browser (FR-L09) |
| `-KeepSeconds` | int | 30 | 0 to 3600; at least the "Minimum KeepSeconds With a Browser" unless `-NoStart` (FR-L18) | The wait before the launcher deletes the copy (FR-L11); with the time of writing, the value makes the copy's delete time (FR-L07) |
| `-NoStart` | switch | off | on, off | Do not start a browser, do not look `-Browser` up (FR-L12, FR-L16) |
| `-ErrorWindow` | switch | off | on, off | Show an error in a window too (FR-L38). The parameter is not a part of the promise of FR-L37 |
| Maximum Target Size | bytes | 5,242,880 (5 MiB; main spec CON-08, `CONFIG.fileDrop.maxBytes`) | Fixed | The largest target file (FR-L04, FR-L17, CON-L7) |
| Minimum KeepSeconds With a Browser | seconds | 5 | Fixed | The floor of `-KeepSeconds` when a browser starts (FR-L18) |
| Run Time Limit, 100 KiB | seconds | 1.0 | Fixed | The longest run for a 100 KiB file (NFR-L01) |
| Run Time Limit, 5 MiB | seconds | 2.0 | Fixed | The longest run for a 5 MiB file (NFR-L01) |
| Launch Slot Size Limit | bytes | 200 | Fixed | The largest growth of the build for the launch slot and the explaining comment (NFR-L06) |
| Build Gzip Limit | kB | The gzip limit of the build in the main spec (since the spelling checker) | Fixed | The largest gzip size of the build (NFR-L7) |

`Register-Grsmd.ps1` has two switches: `-Remove` (FR-L42) and `-Plan` (FR-L41).

Exit codes of both scripts: 0 = done; 1 = any error of 5.2.

### 5.2 UI Elements Map

The launcher's own words are English ASCII. A `<reason>` is the system's message, in the language of Windows. Normal lines go to the output stream. Warnings go to the warning stream (PowerShell shows the warnings with PowerShell's own word for "WARNING", in the language of Windows, and may wrap a long line) and the run goes on. The launcher writes errors as one line to the standard error of the process (`[Console]::Error`, not the PowerShell error stream: `$Error` does not get the errors) and the run ends with exit code 1. The rows hold messages only, so the column of the ruling record stays empty.

| Wording ID | Screen | Part | Name (`text`) | Ruling Record or Provisional Mark | traces |
| --- | --- | --- | --- | --- | --- |
| LMSG-1 | Terminal | Output stream | `Opened in GRSMD: <full path of the target file>` |  | FR-L23 |
| LMSG-2 | Terminal | Output stream | `To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.` |  | FR-L21 |
| LMSG-3 | Terminal | Output stream | `Temporary copy: <full path of the copy>` |  | FR-L12 |
| LMSG-4 | Terminal | Output stream | `The temporary copy is deleted in <n> s (Ctrl+C deletes it now).` |  | FR-L24 |
| LMSG-5 | Terminal | Console, written directly (shows after Ctrl+C too) | `Deleted the temporary copy: <full path of the copy>` |  | FR-L30 |
| LMSG-6 | Terminal | Output stream | `Deleted an old temporary copy: <full path of the copy>` |  | FR-L31 |
| LMSG-7 | Terminal | Warning stream | `Could not delete an old temporary copy: <path>` |  | FR-L20 |
| LMSG-8 | Terminal | Warning stream | `Could not delete the temporary copy: <path>` |  | FR-L25 |
| LMSG-9 | Terminal | Warning stream | `Could not write <path of the personal help>: <reason>` |  | FR-L29 |
| LMSG-10 | Terminal | Standard error | `Open-Grsmd: File not found: <path>` |  | FR-L03 |
| LMSG-11 | Terminal | Standard error | `Open-Grsmd: Not a file: <path>` |  | FR-L03 |
| LMSG-12 | Terminal | Standard error | `Open-Grsmd: The file is larger than 5 MB (<n> bytes): <path>` |  | FR-L04 |
| LMSG-13 | Terminal | Standard error | `Open-Grsmd: Cannot read <path>: <reason>` |  | FR-L35 |
| LMSG-14 | Terminal | Standard error | `Open-Grsmd: GRSMD.html not found: <path>. Put GRSMD.html next to this script or pass -GrsmdPath.` |  | FR-L19 |
| LMSG-15 | Terminal | Standard error | `Open-Grsmd: -KeepSeconds must be 5 or more when a browser is started (0 to 4 only with -NoStart).` |  | FR-L18 |
| LMSG-16 | Terminal | Standard error | `Open-Grsmd: <path> has no launch slot. Use a newer GRSMD.html.` |  | FR-L06 |
| LMSG-17 | Terminal | Standard error | `Open-Grsmd: Cannot write the temporary copy in <folder>: <reason>` |  | FR-L13 |
| LMSG-18 | Terminal | Standard error | `Open-Grsmd: <Edge or Chrome or Firefox> was not found.` |  | FR-L16 |
| LMSG-19 | Terminal | Standard error | `Open-Grsmd: Cannot start the browser: <reason>` |  | FR-L13 |
| LMSG-20 | Browser | Console of GRSMD | `GRSMD: the launch file could not be read.` |  | FR-G07 |
| LMSG-21 | Window | Message, with the title `GRSMD` | `<the error of LMSG-10 to LMSG-19 or LMSG-30 without "Open-Grsmd: ">` |  | FR-L38 |
| LMSG-22 | Terminal | Output stream | `GRSMD is now offered for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.` |  | FR-L45 |
| LMSG-23 | Terminal | Output stream | `GRSMD is no longer offered for .md and .markdown files.` |  | FR-L42 |
| LMSG-24 | Terminal | Output stream | `Nothing was changed.` |  | FR-L41 |
| LMSG-25 | Terminal | Standard error | `Register-Grsmd: Not found: <path>. Put Register-Grsmd.ps1, Open-Grsmd.ps1 and GRSMD.html in one folder.` |  | FR-L43 |
| LMSG-26 | Terminal | Standard error | `Register-Grsmd: The path of the folder has a % sign: <folder>. Use another folder.` |  | FR-L44 |
| LMSG-27 | Terminal | Standard error | `Register-Grsmd: Cannot change the registry: <reason>` |  | FR-L47 |
| LMSG-28 | Terminal | Warning stream | `Could not open the Windows Settings: <reason>` |  | FR-L45 |
| LMSG-29 | Terminal | Warning stream | `Could not tell the Explorer about the change: <reason>` |  | FR-L48 |
| LMSG-30 | Terminal | Standard error | `Open-Grsmd: <reason>` |  | FR-L49 |

### 5.3 Data Schema

| Format | Where | traces |
| --- | --- | --- |
| Launch slot | The build, once, inside `<head>` | FR-G01, FR-G06, FR-L06 |
| Launch block | The temporary copy, in place of the launch slot | FR-L07, FR-L10, FR-L33, FR-G02, FR-G04, FR-G08, FR-G13 |
| Personal help | `grsmd-launcher-personal-help.md` next to the launcher | FR-L27 |
| Registry values | `HKEY_CURRENT_USER`, written by `Register-Grsmd.ps1` | FR-L39, FR-L42 |

**Launch slot** (in the build, once, inside `<head>`):

```html
<!--grsmd-launch-slot-->
```

**Launch block** (written by the launcher in place of the slot; one line):

```html
<script type="text/plain" id="grsmd-launch-file" data-name="BASE64_OF_UTF8_NAME" data-path="BASE64_OF_UTF8_FULL_PATH" data-last-modified="MILLISECONDS" data-grsmd-url="BASE64_OF_UTF8_FILE_URL">BASE64_OF_FILE_BYTES</script>
```

- Base64 is the standard alphabet with padding (RFC 4648 section 4), no line breaks.
- `data-name` is the leaf name only (no folder): the name the drop path uses.
- `data-path` is the full path, for [Save] (FR-L10, FR-G08, FR-G09) and for the pictures next to the document. The page keeps the path in memory only (CON-03). For [Save], the page keeps the path until the first save, and [Save] puts the path on the clipboard when the user presses [Save] (main spec INV-105). For the pictures, GRSMD takes the folder of the document from the path and keeps the folder until the next document, also after a save (main spec INV-143 (1)). The page loads a picture from the full address of the picture, and the text of a placeholder names the folder of a picture that waits. [Copy SVG] and [Copy PNG] give the URL of a picture as the document writes the URL (main spec INV-143 (6)); a copy of the shown text that the browser makes (Ctrl+C) can hold the full address of a picture. A block without `data-path` (an older launcher) gives no path.
- `data-last-modified` is the last write time of the target file, read before the bytes, as the milliseconds since 1970-01-01 UTC in decimal digits (FR-L36, FR-G15). A block without `data-last-modified` (an older launcher) gives no time, and GRSMD shows the time as unknown (FR-G16, main spec INV-89 (5)).
- `data-grsmd-url` is the `file:` URL of `GRSMD.html`, for [New Tab] (FR-L33, FR-G12). The place can hold the user's name, so the limits of `data-path` apply: the page keeps the URL in memory only, and uses the URL only as the address of a new tab. The URL never goes to the console, the page, the saved file or the network (main spec INV-125 (5)). Unlike `data-path`, the URL belongs to the tab, not to the document, and stays after a save, another drop and [Clear]. A block without `data-grsmd-url` (an older launcher, FR-L34) gives no URL.
- The receiver accepts the block only as a child of `<head>` with `type="text/plain"`: a document rendered later can never stand in for the block (the document does not exist yet when the receiver runs, and GRSMD drops ids that start with `grsmd-` from documents, main spec INV-81 (5)).

**Registry values** (under `HKEY_CURRENT_USER\Software`; `-Plan` prints the values with the full texts):

| Key | Value | Removal |
| --- | --- | --- |
| `Classes\GRSMD.Markdown` and the keys below the key | The name of the file type, the name of the app, and the command of a double-click (ADR-L12) | The whole key |
| `GRSMD\Capabilities` and the key below the key | The name and the description of the app, and the file types `.md` and `.markdown` | The whole key `GRSMD` |
| `RegisteredApplications` | `GRSMD` = the place of `GRSMD\Capabilities` | The value alone |
| `Classes\.md\OpenWithProgids`, `Classes\.markdown\OpenWithProgids` | `GRSMD.Markdown` | The value alone |

**Personal help** (`grsmd-launcher-personal-help.md`, written by the launcher next to the launcher; UTF-8 without BOM, LF; three paragraphs, nothing else):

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
| `KeepSeconds` under the "Minimum KeepSeconds With a Browser" (5.1) with a browser | Launcher, Checking | Message, exit 1 | No | FR-L18 |
| Temp folder not writable (or a file named `grsmd-launcher` in the folder's place) | Launcher, Writing | Message, exit 1 | No (partial file deleted) | FR-L13, FR-L15 |
| The launcher cannot delete an old copy | Launcher, Writing | Warning, go on | - | FR-L20 |
| Browser start fails | Launcher, Starting | Delete the copy, message, exit 1 | Deleted | FR-L13, FR-L15 |
| Ctrl+C while waiting | Launcher, Waiting | Delete the copy at once | Deleted | FR-L15 |
| Window closed while waiting | - (the process has ended) | The next run sweeps the copy (FR-L08) | Left (L-2) | FR-L08 |
| Block not decodable | Receiver | Remove block, console warning, start empty | - | FR-G03, FR-G04, FR-G07 |
| File too large, of a type GRSMD does not open, holding U+0000, unsaved changes | GRSMD core (drop path) | As for a drop (main spec INV-11, INV-18, INV-21) | - | UC-1, FR-G11 |

---

## 6. Test

### 6.1 Test Strategy

| Test Level | Target | Policy | Tool / Framework | Pass Criteria | IDs |
| --- | --- | --- | --- | --- | --- |
| Use case test | All marks in Chapter 2 | The scenarios of 6.2. The rows below run SC-L01 and SC-L03 to SC-L11; the owner checks SC-L02 and SC-L12 (`@manual`) | Vitest, Playwright, the owner | All scenarios passed | SC-L01 to SC-L12 |
| Unit test | `readLaunchBlock`, `isLaunchBlock`, the receiver with a launch block, `launchSlotError` and the build plugin, the source page's slot | jsdom pages; every branch of FR-G01 to FR-G07 (SC-L08, SC-L09): a non-ASCII name, kept bytes (BOM, CR LF, NUL), an empty file, each undecodable case, a block outside `<head>`, a drop after the block, the full path (FR-G08), the URL of `GRSMD.html` (FR-G13, FR-G14) | Vitest (`npm test`, `src/__tests__/launchBlock.test.ts`) | All pass | AT-LAUNCH-20 to 32, 36, 47 to 49 |
| Unit test | [New Tab] (FR-G12, main spec INV-125) | The app stack in jsdom: [New Tab] and `n` open the URL of `GRSMD.html`, also after another drop and [Clear]; without a URL, both open the address of the tab | Vitest (`src/__tests__/UIController.documentLinks.test.ts`) | All pass | AT-LAUNCH-50, 51 |
| Unit test | [Save] (FR-G09, FR-G10, main spec INV-105) | The app stack in jsdom with a fake file access and a fake clipboard: a launched Markdown or code document puts the document's path on the clipboard and opens the save dialog; after the first save, no path; a dropped document (with or without a handle) never; off in the initial view and in a code view without the code editor; the tooltip with and without the path; where saving is a download, the path at each press and the download tooltip; a clipboard that refuses the path, with the save dialog still asked for inside the press. Each check was seen to fail on changed code | Vitest (`src/__tests__/UIController.saveButton.test.ts`) | All pass | AT-LAUNCH-37 to 39, 45, 46 |
| Static test | The launcher file | ASCII only (NFR-L05); none of the network names of CON-L1 (NFR-L02); the help of FR-L14; the names, the types, the ranges and the defaults of the five parameters (FR-L37); the same slot, block id and size limit as the build, the receiver and `CONFIG` (DRY across the two languages); git ignores the personal help and `launcher/GRSMD.html` (L-7); the copy prefix written once, the sweep's name pattern made from the prefix; no clipboard command and the [Save] line (FR-L21, FR-L26) | Vitest (`src/__tests__/launcher.test.ts`) | All pass | AT-LAUNCH-01 to 04, 34, 35, 43, 59 |
| Integration test (script) | The launcher, with `-NoStart` except for runs refused in the checks | Vitest starts `powershell.exe` and, when installed, `pwsh.exe`, each with `-NoProfile -ExecutionPolicy Bypass -File` (that process only; no setting changes), in a temporary folder with a copy of the launcher and a small `GRSMD.html`; each run gets a separate `TEMP` and `TMP` (the tests never touch the real temp folder). Checks: the temp folder made in an empty `TEMP` (FR-L32); the copy is the build with the slot replaced, the copy's name carries the delete time, and the copy's block decodes to the file's name (non-ASCII, a space) and bytes (FR-L07); the launcher keeps the copy for `KeepSeconds` and then deletes the copy, with the line of FR-L30 (SC-L03); the sweep by delete time, the sweep's line (FR-L31) and the sweep's warning (SC-L04, FR-L20); a literal relative path, checked by the block's name and bytes (FR-L02); the size limit and an empty file (FR-L17); `-GrsmdPath` (FR-L05); the URL of `GRSMD.html`, with characters that a URL escapes, and a path without a URL (FR-L33, FR-L34); each error of SC-L05 with the error's exact message, exit code 1 and no temp folder; a copy that the launcher cannot write (FR-L13); an error that no other requirement names, also with a stand-in for the window (FR-L49); SC-L06 and `-NoStart` with an unregistered browser when Firefox has no registration (skipped otherwise). The personal help: the help's exact text (and nothing of the opened file), which the launcher leaves untouched when unchanged, a warning when the launcher cannot write the help, and none written by a run that stops in the checks (FR-L27 to FR-L29). Each new check failed on a changed launcher (wildcards expanded, every copy swept, no wait, the personal help always rewritten, the deletion lines removed) | Vitest (`src/__tests__/launcher.test.ts`) | All pass on both PowerShell versions | AT-LAUNCH-05 to 19, 33, 52, 53, 56, 58, 69, 70 |
| Build test | The built HTML | The build fails without exactly one slot in `<head>` (the `launch-slot` plugin, FR-G01, FR-G06); the size limit (NFR-L06); the gzip limit (NFR-L7) | `npm run build`, `npm run build:e2e` | The build passes | (the build) |
| E2E test | SC-L01, SC-L07 | Build to `output/e2e`, make a copy with the launcher (`-NoStart`), open the copy by `file:///` in Chromium (a page route lets through that one URL; the fixtures' guards stay on for everything else): a Markdown file with math and a diagram, a JavaScript file, a PNG file refused with GRSMD's message (FR-G11); [Save] on a launched file puts the file's full path on the clipboard (the copy event) and opens a fake save dialog, and after the save neither (FR-G08, FR-G09); [New Tab] and `n` after the launcher deletes the copy open `GRSMD.html` (FR-G12). Run only after the coordinator's OK | Playwright (`e2e/launcher.e2e.js`, `npm run test:e2e`) | All pass | AT-LAUNCH-40 to 42, 44, 54, 55 |
| Performance test (T-L-PERF) | NFR-L01 | For each PowerShell version and each size (100 KiB and 5 MiB), one run that the measurement discards (PowerShell warm), then 3 runs one after another; the median of the 3, on the reference PC | Manual with `Measure-Command` | Within NFR-L01 (the measured values up to version 0.8: the earlier changelog, versions 0.1 and 0.2) | T-L-PERF |
| Manual test (`@manual`) | What the automatic tests cannot reach: the browser started by the `.html` association and by `-Browser`, [Save] and the save dialog with the pasted path, the desktop shortcut, Ctrl+C during the wait, [New Tab] after the wait | By the owner on the reference PC: PRT-AM01 to AM06 of the pre-release test spec (= M-L1 to M-L6); PRT-AM06 is the double-click with the registration and the removal | - | All pass | M-L1 to M-L6 |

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
    But the system makes no network request

  @UC-1.OK @FR-L11 @FR-L15 @NFR-L03
  Scenario: SC-L03 The launcher removes the copy
    Given the launcher runs with -NoStart and KeepSeconds 3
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
    Then the launcher prints "Open-Grsmd: Firefox was not found." and ends with exit code 1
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
```

```gherkin
Feature: UC-2 Save the document over the target file

  @UC-2.OK @FR-L10 @FR-G08 @FR-G09 @manual
  Scenario: SC-L02 Save over the file through [Save]
    Given note.md is open through the launcher in Edge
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
| SC-L | Scope, Launcher | An in-scope item of the launcher spec. The items have one digit (SC-L1 to SC-L7). The scenarios use the same letters with two digits (SC-L01 to SC-L12) | 1.8, 6.2 |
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
| AT-LAUNCH | Launcher | An automatic test of the PowerShell launcher | 6.1 (`src/__tests__`, `e2e`) |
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

Rejected before the comparison: the content in the URL (kept in history; about 32,000 characters on a command line), a local server (needs a looser `connect-src`; a backend), browser remote debugging (opens a control port), the page reading a neighbor file (blocked by the browser and the CSP), the clipboard (PL-2).
