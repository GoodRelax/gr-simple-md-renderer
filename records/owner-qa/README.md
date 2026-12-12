# Owner Q&A records (GQA)

This folder keeps the GRSMD team's GQAs: Markdown Q&A sheets that the owner
reads and answers in place in GRSMD. Git keeps every version, so a lost or
broken sheet can be restored.

| File | Sheet |
|:---|:---|
| `goodrelax-qa-j-grsmd.md` | JGQA, the main GQA of team J (GRSMD) |
| `goodrelax-qa-j2-tests.md` | JGQA2, the test GQA |

## Rules

- One live copy: the owner answers in the `develop` worktree that the team
  keeps outside any temporary folder. Copies of this folder in other
  worktrees are only git copies.
- The team's lead session (BOSS) commits the sheet. The owner decides when
  and how often (open as of 2026-12-12).
- Before each commit, the lead session counts home folder paths, user names,
  e-mail addresses and secrets in the sheet, and commits only when every
  count is 0. A masked home folder reads `%USERPROFILE%`.
- `old/` holds working backups of the sheets. `.gitignore` covers it; nobody
  commits it.
