---
name: grsmd-setup
description: Set up GRSMD for double-clicking Markdown files on Windows. Use when the user asks to open .md files with a double-click, or to install, update, or remove the Windows program.
---

# GRSMD setup

On macOS and Linux, explain that this setup is for Windows and that GRSMD
opens in the browser. On Windows, run only the preview steps before the user
explicitly agrees to the proposed change.

`<skill>` is the plugin folder (`${CLAUDE_PLUGIN_ROOT}`). Pass the script path
as one quoted argument.

```text
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<skill>/scripts/Install-Grsmd.ps1" -Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<skill>/scripts/Install-Grsmd.ps1" -Plan
```

1. Run `-Status`, then `-Plan`. For removal, use `-Plan -Remove`.
2. In the user's language, explain in two or three plain sentences what will
   change, then ask if they want to proceed. The install puts the files in a
   fixed folder for their Windows account. A small program can be built on
   their PC with the Windows compiler. If it cannot be built, PowerShell
   still opens Markdown files. For removal, explain that Windows will stop
   offering GRSMD and that they may need to choose a different default app.
3. After an explicit yes, tell the user that only they can answer the build
   question in the window if it appears, and only they can choose the default
   app in Windows Settings. Run the same command with no switch to install or
   update, or with `-Remove` to remove. Let the user answer in the window.
   The command waits until that window closes, so give it a long timeout
   (10 minutes).
4. Report the result in the user's language. On install or update, remind the
   user to choose GRSMD for Markdown files in Windows Settings. Run `-Status`
   again and report what it says about the local files.
