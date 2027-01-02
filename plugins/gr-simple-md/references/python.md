# Python is missing

The tool needs Python 3.8 or later. On Windows, a `python` that only prints
"Python was not found" or opens the Microsoft Store counts as missing.

## Install it, after the user said yes

Ask first, in words that a person who knows only office programs understands;
say that it is free, that it comes from the official source, and that a window
may ask for permission. Never install it without a yes. Never type a password:
the user does that.

| System | How |
|:---|:---|
| Windows | `winget install --id Python.Python.3.13 --exact --scope user`. winget may show licence terms: show them to the user before you accept |
| Mac | the installer for macOS from https://www.python.org/downloads/ ; the user opens it and follows it |
| Linux | the tool of the distribution, for example `sudo apt install python3` or `sudo dnf install python3`; the user types the password |

Then run `py -3 --version` (Windows) or `python3 --version`. Windows finds a new
program only in a new window: until then use the full path,
`%LOCALAPPDATA%\Programs\Python\Python313\python.exe`. If it does not work,
say so in one line and go on by hand.

## By hand, when the user says no

Say in one line that you go on by hand, slower and with more slips. Do every
step, every round.

1. **Before you read or edit,** copy the sheet to
   `old/<name>_yyyymmdd_hhmm.md`. That copy is the user's version.
2. Edit the sheet.
   - Write the sheet ID alone on line 1, for example `GQA`. The title, the
     two head lines, the count and the four parts follow as in `layout.md`,
     with `***` between the parts.
   - The open mark (U+2753) starts each heading with an empty answer field, the
     free notes included. An answered question leaves the questions part: a
     decision row quotes the answer word for word, or a new question `3-2` does.
   - Count the headings with the open mark: the total goes to the count line,
     the count of each area to its heading. A count of 0 reads as the done mark
     (U+2705).
3. From the second round, compare with the user's version (`git diff
   --no-index`) and put the changed mark (U+1F504) with `*...*` around each
   changed heading, paragraph and table cell. Remove every older changed mark.
   The first version carries none.
4. **Before you write,** compare the sheet with the copy of step 1. If it
   differs, the user saved meanwhile: start again with the new version.
5. Copy your version to `old/` as well.
6. Once the user has the sheet, do not write it until they say that they are
   done. An answer from the chat gets a decision row with their words, "chat" and
   the date; where chat and sheet differ, the newer one counts, and you say so.
7. Give the full path and the count left. Ask the user to write their answers
   after `Answer:`, add `U` to the ID on line 1, save, and type the updated
   tag in chat. Use the sheet's actual ID.
8. Is `<skill>/GRSMD.html` there? Then show the sheet the first time. Windows:

   ```text
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<skill>/launcher/Open-Grsmd.ps1" "<sheet>" -GrsmdPath "<skill>/GRSMD.html"
   ```

   It waits 30 seconds; run it in the background. Mac and Linux: open
   `GRSMD.html` and the folder of the sheet (`open` or `xdg-open`), and ask the
   user to drop the file on the page.
