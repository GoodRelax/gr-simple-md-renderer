# GRSMD for a GQA

GRSMD (GR Simple Markdown) is a one-file Markdown viewer and editor that runs
in the browser: https://goodrelax.github.io/gr-simple-md-renderer/ . It sends
the text nowhere, except PlantUML diagrams and external images that the user
allows with a click.

| The user wants to | How |
|:---|:---|
| open a GQA | `gqa.py open <sheet>` shows it on their screen. By hand: drop the file on the page |
| answer | Press Edit, double-click the block with the answer field, and write after `Answer:`. Add `U` to the ID on line 1 before saving. Post the updated tag in chat after saving. |
| save | Save writes back when the Windows program links the sheet, or when Chrome or Edge can write to a dropped file. If `open` leads to a save dialog on Windows, use Ctrl+V in the file name box, then Save, then Yes. If the browser downloads a copy, replace the original with it |
| see your new version | Re-load (Chrome and Edge), or drop the file again |
| find what waits | search for the open mark, U+2753 (key `f`) |
| find what changed | search for the changed mark, U+1F504 |
| jump between headings | Index (key `i`) |

On Windows, use `/gr-simple-md:grsmd-setup` to install, update, or remove the
program for opening Markdown files with a double-click.

Any other Markdown editor works too: the sheet is plain Markdown.
