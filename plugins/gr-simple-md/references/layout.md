# The layout of a GQA

## The four parts

The tool writes the fixed words in the sheet's language (`scripts/texts.py`).

```text
GQA                        <- line 1: the sheet ID (the tool writes it)

# <subject>

> <how to answer>          <- two head lines (the tool writes them)
> <legend>

<one line: when made>

Open: N                    <- the number of open fields (the tool writes it)

***                        <- a part separator (the tool writes it)

## Decisions

### [ip] Index             <- an area: a fixed id in brackets, then its name
<decision table; then settled designs as tables or figures>

***

## Questions

### [ip] Index (N open)    <- the same id; the tool writes the count, or the done mark for 0

#### Question 4. <title>
...
#### Question 3-2. <follow-up>   <- question 3 is gone; its answer stands quoted here

***

## Free notes              (one answer field for the whole sheet)
```

- The sheet ID alone on line 1 means it waits for the user. After answering,
  the user adds `U` (`GQA` becomes `GQAU`), saves, and posts `GQAU` in chat.
  They can also say in chat that they answered.
- An area id has 1 to 16 lower-case letters, digits or hyphens, and never
  changes. A sheet with one subject needs no areas.
- A `---` line inside a part is fine; the tool keeps `***` for the separators.
- An answered question never stays in the questions part. A decision row or an
  open follow-up stands for it, and `finish` deletes it.
- Both parts keep their `##` heading and their area headings while nothing
  stands below them; the tool writes the done mark there.
- An answer from the chat stands in the last cell of its decision row like the
  others, with the word "chat" before the date. When chat and sheet differ, the
  newer one counts, and the user is told in one line.
- The sheet holds only what is decided and what is open. A topic that comes
  up later is a new area or a new question, not a new file.

## Marks

| Mark | Meaning | Set by |
|:---|:---|:---|
| open (U+2753) | an empty answer field below this heading | the tool |
| done (U+2705) | an area or a count with nothing open; in the draft also an answered question that you have not handled yet | the tool |
| changed (U+1F504) + *italics* | changed since the user's last save | the tool |
| star (U+2605) | emphasis | the user only; quote it, never add one |

How a change shows: in prose, headings and table cells, the changed mark and
italics; in a `text` block, the mark at the start of the changed line; in a
Mermaid label, the mark in the label; for any other code block, one note line
above it, so that the user can copy the block as it stands. The first version
carries no mark. Deleted text leaves no mark: say in chat what you removed when
it matters.

## Many small questions in one table

One row per question is allowed when each answer is one word. The header of
the answer column is `Answer` (or the sheet's word for it); leave its cells empty.

```text
| Term | Description now | Proposal | Answer |
|:---|:---|:---|:---|
| Save | ... | a keep (recommended) / b delete | |
```

## Figures, trees and code

- Prefer Mermaid. GRSMD draws it without asking. PlantUML and external images
  need a click from the user.
- Draw a tree in a `text` block with ASCII `+-` and `|`; box-drawing
  characters break the columns in Japanese fonts. For a tree in two languages,
  `python <skill>/scripts/tree_align.py <rows.tsv>` prints aligned columns
  from rows of `tree_and_english<TAB>japanese<TAB>note`.
- Keep one tree in one place. Check every name in it against the latest
  decision.
- Commands that the user copies go in a code block (`bash`, `powershell`).
- GRSMD hides HTML comments and drops inline styles; do not use them.

## Several sessions, one sheet

`finish` takes the lock, merges what other sessions wrote meanwhile, and gives
the lock back. Pass `--actor <your name>`. If you own only some areas, pass
`--area <id>` for each: findings in other areas then only warn.

## The user saved under another name

`gqa.py merge <sheet> [<copy>]` finds a copy beside the sheet (`<name>-u.md`,
`<name> (1).md`), compares it with the kept version that it began as, and
writes its answers into the sheet by area and question number. An answer
whose question is gone or reads differently now goes into the free notes with
its number. The copy itself stays as it is. Then run `start`.

## Closing

When no question is left:

- Keep the decisions and the final figures. Delete the empty talk around them.
- Hand the decisions to whoever applies them, or apply them now if that is
  your task. Say in chat what will change and where.
- Run the project's checks once, now, and commit only if the project's rules
  and the user allow it.
- The next subject goes into the same sheet, as a new area.
