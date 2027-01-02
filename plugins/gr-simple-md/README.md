# GoodRelax Simple Markdown

([Japanese](README-ja.md))

This plugin brings **GRSMD** (GoodRelax Simple Markdown), a one-file Markdown
viewer and editor that runs in your browser, and three skills for Claude Code:

| Skill | Command | What it does |
|:---|:---|:---|
| grsmd-qa | `/gr-simple-md:grsmd-qa` | Claude lists its questions on one sheet (a GQA); you answer in place, in GRSMD |
| mcbsmd | `/gr-simple-md:mcbsmd` | writes a document as one Markdown block with code and diagrams inside |
| grsmd-setup | `/gr-simple-md:grsmd-setup` | installs, updates, or removes the Windows program for opening Markdown files with a double-click |

## The question sheet

When Claude has many questions, answering them one by one in the chat is hard
work. With grsmd-qa, you write a or b in the empty places of one sheet, add
`U` to the ID on line 1, save, and post the updated tag in chat.

## Install (once)

Type these two lines into Claude Code:

```text
/plugin marketplace add GoodRelax/gr-simple-md-renderer
/plugin install gr-simple-md@gr-simple-md
```

If the commands do not show up, run `/reload-plugins`.

## The first time

1. Ask Claude, for example: "Help me prepare next month's seminar. Put your
   questions into a GQA."
2. If Claude asks to install Python, a free tool, answer "yes". You are not
   asked when you have it.
3. Claude asks where to keep your decisions. If in doubt, answer `a`.
4. The sheet opens in your browser. (On Mac and Linux, drop the file from the
   folder that opens beside it onto the page.)
5. Press **Edit** at the top right, double-click the answer field and write `a`
   or `b` after it. You can also ask back, or add a condition. Leave empty what
   you do not know.
6. Add `U` to the ID on line 1 (`GQA` becomes `GQAU`), then press **Save**.
   When the Windows program links the sheet, Save writes back to it. If a
   save dialog opens on Windows, press Ctrl+V in the file name box, then
   Save, then Yes.
7. Type the updated tag in Claude's chat. If you forgot the `U`, you can
   tell Claude in chat that you answered.

Claude moves what you decided into the table at the top and asks only what is
still open. Repeat steps 5 to 7 until nothing is left.

## If something is odd

| When | Do this |
|:---|:---|
| the sheet does not open | ask: "Show me the GQA on the screen" |
| it was saved under another name | tell Claude: "I saved it under another name" |
| you would rather say it | write "question 3 is b" in the chat; it counts the same |
| you wonder about a mark | red question mark: waits for you; green check: done; blue arrows: changed since last time |

## Your files

The sheet and your answers are files on your PC. The tools of this plugin and
GRSMD send them nowhere, except PlantUML diagrams and external images that you
allow with a click (Claude, who writes the questions, reads them as it reads
your chat). Edge and Chrome can save back into the file. Firefox and Safari
download a copy, which then has to replace the file.

## You need

- Claude Code
- Python 3.8 or later (no packages). If it is missing, Claude asks you before it
  installs it.
- git is optional. Keep the folder `old/` (backups) out of it.

## Update

Type `/plugin`, choose Marketplaces, gr-simple-md, then Update marketplace. You
can turn on auto-update at the same place.

## License

Apache-2.0. `GRSMD.html` is a copy of the GRSMD page that this repository
publishes.
