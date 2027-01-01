# Changelog

All notable changes to GRSMD are recorded here.
Format is loosely based on Keep a Changelog (https://keepachangelog.com/).

As of 2026-07-16 all rendering libraries are bundled into the build (see that
entry), so there are no runtime CDN resources or SRI hashes to maintain. Library
versions live in `package.json`. The earlier entries below record the previous
CDN + SRI era, in which each upstream `/+esm` rebuild required a documented
re-hash.

Versions and their headings follow the version rule in spec/grsmd_gen2_spec_ja.md section 1.7.

---

## [Unreleased]

### Security

- DOMPurify 3.4.16 -> 3.5.1 (fixes the high severity `npm audit` advisory;
  no other package brings its own copy).
- Privacy: GRSMD and its libraries no longer write text of your document to
  the browser's developer console. Before, a code block in a language GRSMD
  does not know, a code block written as raw HTML, and a formula (also one
  in a Mermaid diagram) with Japanese or other characters that LaTeX does
  not take in math, or with `\message`, `\errmessage` or `\show`, could
  write their text there.
  The text was never sent or stored, and the page looks the same as before.
- Images: an image address that starts with certain spaces (for example a
  no-break space) could make the browser ask the server that GRSMD itself
  was opened from, before you gave your consent. It now waits for your
  consent like any other image. No other site could be reached this way.
- Images and diagrams: when you open another document while the one before
  is still on the screen, your consent for the images of the old one no
  longer counts for the new one, and GRSMD no longer asks to send a
  PlantUML diagram of the old one.
- Images: your consent counts only for the document on the screen. GRSMD
  now also asks again when the text in the top box became another document,
  and still not while you edit the same one.
- Links: Firefox no longer looks up the host names of the links of a document
  before you touch them.
- A form in a document keeps its look, and its button now sends nothing by
  two safeguards instead of one.
- The browser no longer remembers the text in the text boxes of GRSMD.
  Before, Firefox wrote it to its session files on your disk. Text that you
  typed and did not save is therefore gone when you leave the page; the
  browser still asks you first.

### Added

- Windows launcher: a small program now opens Markdown, text and code files
  from a double-click in about 0.1 s (the PowerShell script alone needed
  about 0.6 s), and `Ctrl+S` saves into the same file without a dialog.
  `launcher/Register-Grsmd.ps1` builds the program on your PC from
  `launcher/Grsmd.cs` with the C# compiler of Windows, after it asked you.
  Nothing is downloaded, and without the program the script works as before.
- Windows launcher: a link to another document in the same folder (or in a
  folder below it) opens that document in a new tab, and `Ctrl+S` there
  saves into that file.
- Windows launcher: GRSMD asks before you lose text after a save whose
  result it does not know.
- PDF: [Save as] in the edit palette now asks for the kind, .md or .pdf.
  For .pdf you choose the paper (A4 or A3, portrait or landscape) and the
  browser's print window opens with every diagram drawn; choose "Save as
  PDF" there. The browser offers the name of your file (`notes.pdf`).
  `Ctrl+Shift+S` and `Ctrl+Alt+S` save as .md at once, as before.
- The look of a print, and so of a PDF: a print is always in light colors,
  diagrams too, whatever the colors of the screen are. A diagram, a picture
  or a formula is not cut in two by the end of a page, the header row of a
  table shows on each page, long code lines wrap, and the copy buttons of
  the diagrams are not printed. A Gantt chart is drawn as wide as the text
  on the paper, so that its text stays readable. In a table that is too wide
  for the paper the longest words break, so that every column is printed.
  Chrome and Edge print the page number only; before, they also printed the
  date, the title and the address of the page, which can hold your user
  name.

- When you come back to the GRSMD tab and the open file changed on disk,
  a toast says "This file changed on disk." with a [Reload] button. It
  does not show when only the file time changed. More Details in the help
  has one new line on the check before a save.

- Save as has a second key, `Ctrl+Alt+S`. Microsoft Edge takes
  `Ctrl+Shift+S` for its own screenshot, so there the key did not reach
  GRSMD. `Ctrl+Shift+S` still works in the other browsers, and `Cmd+Shift+S`
  on a Mac. Letters typed with AltGr (for example the Polish one on S) are
  typed as before. The tooltip of Save as, the help and the README show both
  keys.

- Spelling: [Spelling] in the top bar (right of [Find]) shows the English
  words that may be misspelled, one row per word, under the Find box.
  Click a row to go to the word and see up to 5 suggestions; in edit mode
  a suggestion replaces the word at that place (one Undo takes it back).
  [Ignore] hides a word until you close the tab; nothing is stored. Code,
  HTML, URLs, images, math, identifiers, words all in capitals and words
  of 3 letters or fewer are not checked. While you edit a text block,
  words that may be misspelled get a wavy underline when you stop typing;
  while you type, the underline is hidden in a block with no hidden
  character marks (with marks, it moves with the text), so typing stays
  as fast as in a block without it. The dictionary (63,367 US and
  UK words, a modified version of SCOWL 2017.08.24, rebuilt from
  wordlist-english 1.2.1) is inside the file and runs only when first
  needed; no text is sent anywhere. The help, the README and the
  third-party notices (the dictionary's notice in full) are updated.

- Code editing: when you edit a text over 48 KB, a toast says "Colors are
  off while editing text over 48 KB." once for each file. Over that size
  the editor shows the text without colors, so that typing stays fast;
  before, nothing told you why. Folding a large JSON in edit mode could
  look like the fold took the colors away. The view (not edit mode) keeps
  the colors, folded or not.

### Fixed

- Formulas in text: `$N$` is now drawn whatever comes right after it, for
  example a Japanese comma or letter, a bracket or a hyphen; only a digit
  keeps it as text. Before, such a formula stayed as text or took all up to
  a later `$` with it, which showed as a red error. Prices (`$5 and $10`,
  `US$5`) and shell variables (`$HOME/$USER`) stay as text.
- Formulas between two lines of `$$` are drawn also right under a line of
  text, with no blank line between, in lists and quotes too. Before, they
  showed as text. A line of only `=` or `-` in such a formula no longer
  makes a heading of it.
- [Insert inline math] puts a space only next to a letter or digit of
  English text, so none comes between Japanese characters.
- Code files: after Save as under a name such as `constructor` or `toString`
  (a name that every JavaScript object has), you can leave edit mode again,
  and the text shows. The file itself was written correctly before too.
- A short formula that defines its own commands on top of each other (with
  `\def` or `\newcommand`; 180 characters were enough) no longer freezes
  the page. It is shown in red as its source, like any wrong formula, and
  the rest of the document is drawn. The same holds for a formula that
  gives very many parts for its length, such as thousands of empty table
  cells. Ordinary commands of your own in a formula work as before; only a
  command that holds a large matrix, used several times in one formula, is
  too much. A formula with very many fractions inside each other no longer
  freezes Safari; it is drawn, and a screen reader reads its source. The
  tooltip of a formula that is too large or too deep says so.
- Gantt charts: on a narrow screen the dates under the chart no longer cover
  each other; every second or third one is left out there.
- The `[?]` button: after the prompt of a long press was closed, the first
  Enter opens the help (before, only the second one did). The prompt no longer
  opens late after a touch with two fingers, after a finger slid off the
  button, or after the browser took the touch away.
- A Gantt chart written in Mermaid is as wide as the page; before, every
  one was drawn 300 pixels wide, with names and dates on top of each other.
  The name of the vertical axis of an XY chart no longer covers its numbers.
- A document with one very large picture written into the text (a data URI
  of about 8 MB or more) shows; before, Chrome and Firefox showed
  an error ("Couldn't read this Markdown: ...") instead of the whole
  document. Any other paragraph of that length (a long link, a
  code span, text without line breaks) failed in the same way and now shows
  too.
- A document with many Mermaid diagrams shows as soon as the diagrams on
  screen are drawn; before, nothing showed until all of them were (100
  diagrams took 21 seconds in the WebKit of our tests, now under 1). The
  others show "Loading diagram..." and are drawn when you scroll near them,
  and the text you read stays where it is. A print still has every diagram:
  they are drawn before the print window opens, which can take a while in a
  document with hundreds of them.
- Code view: a large file whose content does not look like its type (long
  text in a .cs file, for example) no longer freezes the page. Files over
  20,480 characters are now colored in the background. When that takes over
  10 seconds (Firefox itself gives up after about 5), GRSMD stops it, shows
  the code without colors, and a toast says so. Ordinary code keeps its colors. When only the colors are late,
  the text shows first. In the code editor, a file whose coloring takes
  over 1 second shows without colors, with a toast.
- Find: a regular expression that takes very long (nested repeats on a long
  line, for example) no longer freezes the page, which could cost you
  unsaved edits. GRSMD stops it after 2 seconds and says "Stopped: too
  slow". Replace and All by a regular expression stop in the same way and
  then change nothing. Plain text searches work as before.
- Find: when you went back to typing in an editor before a search had
  ended, its first match was selected under your keys, and the next key
  deleted it. The search now only shows the count then, and moves when you
  press Down in the Find box.
- Find: in a very long line, the match could stay outside the window at
  the right. The view now moves sideways until the match itself shows.
- The colors of large code and a search by a regular expression run in a
  worker that the page makes from its own code, so the page's
  Content-Security-Policy now has `worker-src blob:`. Your document still
  does not leave the page. If a browser refuses the worker, large code shows
  without colors and a regular expression search says that it is not
  available.
- [Reload] now gets the images on web servers again, so you see an image
  that changed there; before, the browser showed its saved copy. To do so
  GRSMD adds `grsmd=<time>` to the image address, which the image's server
  can see. Signed addresses stay as written, and your file does not change.
- Code editing: the colors no longer flicker with each key you type.
- Documents with a very long reference link definition (for example an
  image written into the file as a data URI) no longer take a lot of memory
  and time to show and edit.
- Saving: before Save overwrites a file, GRSMD now reads the file again and
  compares its content with the content GRSMD read or saved last. When
  another app or tab changed it, GRSMD stops and shows a window with the
  two file times and [Overwrite] [Cancel]; the focus starts on [Cancel].
  Before, GRSMD compared the file time only and asked with the browser's
  own confirm, and a file that another tab had changed could still be
  overwritten. When only the file time changed (OneDrive does this) and
  the content is the same, GRSMD saves without asking. Code files follow
  the same rule. A Save that goes through the save dialog (Save as, or a
  document without a file of its own) can't compare: Chrome and Edge empty
  an existing file you choose there before GRSMD gets it, so the
  browser's own "replace" question is what protects that file.

- Privacy: the paste box and the table cell you edit now turn the
  browser spell checker off, as the other edit boxes already did. Some
  browsers can send the text you type to a spell-check server (Microsoft
  Edge with its default settings), and a page can stop that only by turning
  the checker off. No browser underlines misspelled words in these boxes now.

- Code editor: in a very long line (a one-line JSON, for example) the
  colored text stayed off the caret by up to 69 px in Chromium browsers
  and by about 30 px in WebKit. Long lines of half-width text now stay
  within 1 px of the caret at a zoom of 100 %, up to the 48 KB limit of
  colored text; they keep their colors while you type, and typing in
  them is faster in Chromium browsers.
- Code editor, known limits of long lines (spec 5.19.12):
  - Where the colored text of a very long line (over 3,000 characters)
    would stand off the cursor by more than half a half-width character,
    the colors are now off while you edit the file, so each character
    stands at the cursor. They come back when the line is gone, and the
    view always has them. A toast says once for each file: "Colors are
    off while editing text with a very long line." It happens mostly in
    Safari, in lines with many full-width characters (Japanese, for
    example) and at a zoom other than 100 %. Before, the colored text
    stood up to about 160 px off there at 100 %, and up to about 350 px
    at other zooms. To edit with colors, break the long line.
  - The same now holds for files with no colors, such as .txt: in a very
    long line the characters stood up to 362 px off the cursor in
    Firefox and up to 15 px in Chromium browsers. No toast comes there,
    because there are no colors to lose.
  - Search in a text over 48 KB (and in any text whose colors are off)
    now marks the current match on the screen while you edit. Before,
    the view went to the line but nothing showed the match. In a file
    of many thousand lines the view now goes to the right line too:
    before, it could stop more than a screen away (in Safari by up to
    1,700 px at line 100,000). The mark stays on the match when you zoom,
    and when Save as gives the file another type.
  - Firefox: far along a line of a text over 48 KB (which has no colors
    while you edit it, in every browser) that is wider than about
    280,000 px, the characters stand off the cursor: 146 px at character 48,000, 330 px at character 59,000.
    This is not new. Up to 48 KB the colors stay and stand at the
    cursor. What you type and save is right. To avoid it, break the
    long line.
  - WebKit (Safari): in a file whose screen is full of
    lines over 256 characters, a key takes about 110 ms to show (about
    50 ms before); Chromium browsers show it faster than before (about
    34 ms before, 7 ms now).

- Switching between Light and Dark (or reloading a file) no longer makes
  the page jump while its Mermaid diagrams are drawn again: what you were
  reading stays where it is the whole time. When the file changed, this
  holds for the first block on the screen that is still in the file.
  Known limit: text right below a PlantUML diagram or an image that is in
  view can still move while that one is loaded again.
- If the browser fails to draw a change you made (an edit, an inserted
  table, Undo), GRSMD now draws the whole document again. If that fails
  too, a message says "Displaying the change failed. Save the file." Before,
  the screen stayed as it was and nothing told you; the document itself
  always had the change.
- Scrolling with the Up and Down keys now respects the "reduce motion"
  setting of your system: each key press moves the page one step at once,
  with no speeding up and no gliding on, and the key hint at the top goes
  away without a fade. A change of the setting counts at once, with no
  reload. Without the setting nothing changes.
- In a block editor, Enter on the last line in view of a long paragraph
  could leave the cursor below the screen. The page now scrolls just
  enough to show it.
  Known limit: in a very long text block (over 20,000 characters before
  the cursor) the cursor can still end up below the screen.
- On touch screens, a tap on a table's "Markdown" tab, or on another block
  while you edit one, opened the editor but your typing did not go into it
  until you tapped again. It now does at once.
- A click on a relative link in your document (such as `[notes](b.md)`) no
  longer takes you to a "not found" page and closes your document. GRSMD
  stays on the page and tells you to open the file in GRSMD directly
  ("GRSMD can't open b.md from a link. Open b.md in GRSMD directly."). A link with an
  empty address no longer reloads the page. Web links and mail links work as
  before.
- Links to headings in your document (such as `[Chapter 2](#chapter-2)`) now
  work, with the same names as on GitHub: Japanese, repeated headings
  (`#notes-1`) and places you name in HTML (`<a id="x"></a>`) too. The
  heading comes to the top, as with the Index. The address bar does not
  change, so the browser's Back button does not go back to the link.
  Known limit: names that the browser uses itself, such as `id="links"` or
  `id="title"` written in HTML, do not work; a heading "Links" does.
- Edit mode: a click on a link, a button or an image placeholder below a block
  you had made longer or shorter did nothing, because the block was applied
  first and the link moved away under the pointer. The click now reaches what
  you pressed. After a tap that opens or closes a block, a link that moves
  under your finger is no longer pressed.
- When formulas or PlantUML diagrams were drawn late, the view could go back
  to where it was before you scrolled or followed a link. It now stays.
- Dragging a diagram that has links no longer follows the link where the drag
  ends.
- Index, Find and Spelling: when you went to a heading, a match or a word
  with a very short click (under about 60 ms) while a block with changes was
  open, the view could jump there and then back. It now stays at the place
  you went to.
- PowerShell launcher: [New Tab] and the N key now open your `GRSMD.html`
  after the launcher has deleted its temporary copy; before, the browser
  showed "file not found". Replace both `Open-Grsmd.ps1` and `GRSMD.html`
  to get this. The place of `GRSMD.html` stays in the page's memory and is
  not stored or sent.
- In a tall block (a long code block, for example), Undo, Backspace and
  Delete could throw the view far away from the cursor in Chromium
  browsers. The view now stays.
- Scrolling with the Up and Down keys could fail to start while you held
  the key, in Firefox and on displays with a high refresh rate.
- Firefox: Undo (Ctrl+Z) in a block editor could do nothing right after a
  wavy underline or a hidden character mark went away.
- A line with thousands of quote marks (`> `), list marks (`- `) or
  emphasis marks (`*`) no longer turns the whole document into an error.
  The first 200 levels are shown nested and the deeper marks as plain text;
  the rest of the document looks as usual, and your text never changes.
- A quote that gets one level shallower on each line, as in a long mail
  thread, could freeze the page from about 20 levels on. It now shows
  within about a second; past a limit its inner quote marks are shown as
  plain text. Quotes of usual depth look the same as before.
- A formula with thousands of nested braces no longer turns its whole
  paragraph, list or table into an error. Only the formula shows its
  source in red, as a wrong formula does.
- When a mistake in GRSMD itself stops what you are doing (typing, applying
  a block or a cell, Undo, Redo, opening, saving), your text no longer gets
  lost: it stays in the document or in the open editor, and the unsaved
  mark stays right. When starting a document, applying a block or a cell or
  making a PDF stops that way, a toast says what failed, for example
  "Applying your edit failed. Your text is safe."
- Text that you typed on the start screen and did not open yet is no longer
  thrown away without a word: dropping a file, [Clear] and closing the tab
  ask first, as for a document with unsaved changes. The same holds after
  you show the text with [Light], [Dark] or a paste, until you save it to a
  file; before, GRSMD asked only when you had changed it.
- Messages about a failure now start with what failed, for example
  "Save failed. Your changes are safe." in place of "Couldn't save. Your
  changes are kept."
- Files in Windows-1252 (Western European text of older Windows apps) open
  and save in that encoding. GRSMD suggests it only when no other encoding
  can read the file, and you can always choose it in the open window.
- Table cells: typing or pasting over the whole text of a link takes the
  link off. Before, the first letter could stay in the link.
- Table cells: a line break at the end of a cell (`<br>`) goes away when you
  clear the cell or type over its text; before, it stayed.
- Table cells: tags that the browser drops, such as `<name>`, `<head>` or a
  lone `</b>`, stay in the file when you change the text of the cell; before,
  they went away without a word. Such a cell opens as its Markdown text.
- Table cells: a line break that you make with Enter inside code stays when
  you apply the cell; before, it went away. The code becomes two pieces of
  code, one on each line.
- Code editing in Safari: in a file of more than about 12,000 short lines
  the colored text and the line numbers no longer drift away from the
  cursor (at line 20,000 it was about 5 lines).
- Bold, italic, text color and links work on text right after a backslash;
  before, nothing happened.
- Find: replacing one emoji by a regular expression no longer breaks other
  emoji.
- Block editing: in the editor of a gap between blocks and of an empty
  document, Enter after text now inserts a line break (two trailing
  spaces), as in a paragraph, so the new paragraph shows the break.
  Headings, code, tables, HTML and math keep a plain new line; the line
  end spaces get their marks, and the ones that make no line break go on
  commit. In any block, Enter in a paragraph that starts with a line of
  only `$` or `$$` (a math block you are typing) now inserts a plain new
  line, so the closed block shows as math.

### Changed

- Code View: a file of more than 2,000 lines shows its first screen sooner.
  Find, selecting, copying, printing and the line numbers still cover the
  whole file.
- AI prompt (long press [?]): eight sentences are clearer, so that the answer
  of an AI shows as it should: nothing before or after the six backticks,
  line breaks in diagrams are allowed, block formulas get an empty line before
  and after, and more.
- Help: the Japanese help calls the [Paste copied link] button by its name on
  screen; the privacy section counts pictures in Mermaid diagrams as external
  images; the Code view section says that only a code file with mixed line
  endings asks how to read it.
- The keys for a new line while you edit:

  | Where | Enter | Shift+Enter | Ctrl+Enter (Mac: Cmd+Enter) |
  |-------|-------|-------------|------------------------------|
  | Text (paragraph, list, quote) | a line break in the preview too (as before) | a new line in the Markdown only; the preview joins the lines (before: the same as Enter) | not used |
  | Table cell | a line break inside the cell (before: the cell below) | a line break inside the cell (as before) | the cell below (before: nothing) |
  | A table's Markdown | a new line (as before) | `<br>` (as before) | the cell below (before: a new line in some browsers) |
  | Code | a new line (as before) | a new line (as before) | not used |

  Shift+Enter keeps the `>` of a quote and the indent of a list item. On the
  last row of a table, Ctrl+Enter finishes the table. A line break left at
  the end of a cell is not written. More Details in the help lists the places
  where Enter does not break the line in the preview, and the known limits.

- Bundled libraries and development tools move to newer releases:

  | Package | Version |
  |---------|---------|
  | highlight.js | 11.12.0 -> 11.13.0 |
  | katex | 0.18.11 -> 0.19.1 (an override in package.json, because marked-katex-extension still says `<0.19`) |
  | marked | 18.1.0 -> 18.4.4 |
  | mermaid | 11.17.2 -> 13.0.0 (with @mermaid-js/plugin-hand-drawn 13.0.0) |
  | vite | 8.3.4 -> 8.4.4 |
  | vite-plugin-singlefile | 2.3.3 -> 2.3.4 |
  | vitest | 5.0.3 -> 5.1.2 |
  | jsdom | 28.1.0 -> 29.1.1 (30 and later need Node 24.15) |

  - marked reads Markdown closer to CommonMark and GFM. What you may see:
    - `www.` addresses become links only at the start of a line, after a
      space or after `*`, `_`, `~` or `(`, as on GitHub. Before, they did so
      after any character, for example a Japanese comma.
    - A line under a list item that holds only `=` is text, not a heading.
    - An indented line right after a link definition is text, not code.
    - A line after an empty quote or an empty list item is outside of it.
    - A table that starts on the line right after a list item or a quote,
      without an indent, is text. Put an empty line before the table.
    - In a code block inside a list item, a line without the indent of the
      item ends the item and its code, and what follows can turn into code.
      Indent that line.
    - A repeated link definition is a block of its own in edit mode. Before,
      a new block near it could only go to the end.
    - A code span in the text of a link keeps its backslashes.
    - Bold on a punctuation mark right after italics (`*i***.** text`) shows
      its `**`. Before, the mark was bold. GRSMD could write such text
      before; now it does not. Write the italics as `_i_` there.
    - A link text in brackets that names a link definition can be pasted as
      it is. Before, the address took its place.
  - A formula at the start of a line of a paragraph (`$x$`) is drawn. Before,
    it needed a space before it. From the second line of a paragraph on, two
    amounts of money (`$90k a year, $ only`) are still text there.
  - Known limits of the new marked are in the spec, section 5.13.4.
  - Mermaid 13 draws a diagram as a picture without touching the page. What
    you may see:
    - Diagrams have new colors, shapes and distances, and are drawn faster.
    - In a label, HTML other than `<b>`, `<i>`, `<u>`, `<s>`, `<sub>`,
      `<sup>`, `<br>` and `<a>` shows as it is written.
    - A formula (`$$x^2$$`) is drawn as shapes of the picture, in the size
      and the color of the label, also in titles, class members, git graphs
      and ZenUML. It is in a copied SVG and PNG, and its letters cannot be
      selected. A wrong formula shows its source in red.
    - Text like `**bold**` in a plain label shows its `**`; it is bold in a
      label written as "`...`", in mind maps and in state diagrams.
    - An icon (`fa:fa-user`, `::icon(...)`) shows as it is written.
    - The menu of an actor (`link`, `links` in a sequence diagram) is gone.
    - `themeCSS` has no effect; `themeVariables` has.
    - An image in a node without a size of its own is drawn 80 x 80 px at
      most, in its own proportions.
    - A diagram with a mistake says in which line it is, and why.
    - The layout that a text names (`layout: elk`, `swimlane`, `compass`) is
      not used: every diagram has the default layout of its kind.
  - A short diagram can no longer stop the page for many seconds: a venn
    diagram has at most 40 sets, unions and texts, a swimlane diagram at
    most 50 edges, and a JSON diagram at most 250 characters on a line
    and 2,000 in all outside its value (a YAML diagram: 250 on the line with
    the word `yaml`). A diagram over a limit says so. A name of thousands of
    characters that many parts repeat is drawn or refused within a second
    too: ids of more than 1,000 characters are shortened. A diagram that lays
    out more than 450,000 characters, for example one long label on hundreds
    of edges, says that it has too much text, and one with a label of more
    than 20,000 characters says that the label is too long. The
    characters that many computers have no font for, such as those of old or
    rarely used scripts, count far more, so that only a small diagram of
    them is drawn. Letters are at most 100 px large and lines at most
    1,000 px wide. A line is drawn plain when it has very many dashes, or
    dashes in a unit other than px or finer than 1 px. A line wider than
    20 px has no dashes and does not mix its color (`mix-blend-mode`).
    A YAML diagram shows its aliases (`*name`) without lines to what they
    name, and very large shapes of the hand-drawn look have plain outlines.
  - Code colors are finer in some languages, for example calls in Python
    and options of shell commands. The 36 languages stay the same.
  - `npm audit`: 1 critical and 3 high findings are gone (vite, es-toolkit,
    undici, parse5). The critical one needs a development server that is open
    to the network; the one of GRSMD listens on localhost only. The
    released file has no finding left.

- For developers: `npm run test:perf` runs the timed unit tests alone,
  one file after the other. The e2e tests that failed in Firefox, or on a
  loaded machine, because of how they were written are corrected.
- The code is now TypeScript (step 2 of 2): the files of `src/js` and the
  unit tests are `.ts`, and the types that were in JSDoc comments are
  TypeScript types under `strict`. `npm run typecheck` now checks the unit
  tests, `tools/` and `vite.config.js` too (new `tsconfig.node.json`).
  `tools/`, `e2e/` and the config files stay JavaScript. The app does not
  change, and the built file keeps its size.
- Review standard: GRSMD now follows gr-sw-maker's review standard at
  commit `93c36d6` (merge `d4ae5fd`, tag `v0.36`, version
  `20261213T150146Z`). The upstream copy
  `spec/upstream_review_standards_ja.md` is replaced, and the checklist
  grows from 90 to 104 rows. A row that breaks the standard is now FAIL
  even when a ruling explains it (NA means only "does not apply"). A
  finding is fixed, deferred or accepted; a new ledger
  `spec/review_findings_ja.md` keeps the deferred and accepted findings
  (`RVF-<number>`) and maps the rows of the old and new versions. Findings
  that a change brings are still all fixed. The comment lint names its
  kind rule `R3 Comments (Kinds)`, the new English row name. The app does
  not change.
- Size limit of the built file: gzip 1,510 kB -> 1,610 kB, for the
  spelling dictionary. The build was then about 1,592 kB gzip (about
  1,498 kB before).
- Size limit of the built file: gzip 1,610 kB -> 1,620 kB, for the
  changes still to come before the release. The build was 1,607.66 kB on
  2026-12-22.
- Dependencies: `wordlist-english` 1.2.1 (exact version), for the
  spelling dictionary. When it was added, npm also copied
  `"license": "Apache-2.0"` from package.json into the root entry of
  package-lock.json; GRSMD's license did not change.
- GitHub editing is removed from the code: the release already hid it
  (owner ruling D40), and now its classes, modules, dialogs, styles,
  settings and tests are gone, and the spec keeps only the retired IDs.
  The page sends nothing to GitHub, as before; the app
  does not change for you.
- Review standard: the variables that hold the current state of each state
  machine are now named `current...State` (for example
  `_currentBlockEditState`; the getters `currentSaveOperationState` and
  `currentPageStartupState`), as the state machine naming row of the review
  standard asks. The view kind of the preview (`unrendered`, `markdown`,
  `code`) is now a state machine of its own in the spec (11-i), with a table,
  a diagram and a test of every cell. Where the spec and the test spec mean
  a version, they now use the review standard's Japanese word for it, and
  so do the help and the README. The app does not change.
- Line spacing: the rendered document now has a fixed line height of 1.6
  times the font size (the value of GitHub's rendered Markdown). It was
  left to the browser ("normal"), which follows the font's own metrics, so
  the same text looked tighter or looser on different PCs. The font stays
  the browser's sans-serif. The Code View, the code editor and the dialogs
  keep their own spacing. Text now takes a little more height, so a page
  is a little longer than before.
- Code colors: highlighted code (code blocks, the Code View and the code
  editor) shows no bold and no italic; the colors stay the same.
- Top bar: the **Render Light** and **Render Dark** buttons are now
  **Light** and **Dark**, on one line, so the two buttons are narrower.
  The keys (`L` / `D`) and what the buttons do stay the same. The help
  and the README use the new names.
- Review standard: the two middle purity values of `@purity` tags are now
  `semi-pure-immutable` (reads only immutable state) and
  `semi-pure-mutable` (reads mutable state), as in gr-sw-maker's review
  standard at commit `0db4e95`. The classification itself is unchanged, so
  each old value maps to one new value. The code, the launcher, the spec
  and the purity checker use the new names, and a new test fails when a
  tracked text file still holds an old value. The app does not change.
- Review standard: GRSMD now follows gr-sw-maker's review standard at
  commit `7015aa4` (version `20261108T161004Z`). The upstream copy
  `spec/upstream_review_standards_ja.md` is replaced, and the purity test
  now checks it too. The checklist grows from 70 to 90 rows: it adds 21
  rows for naming (NDD), design patterns, comments and state machines,
  and nine of them (the state machine rows) replace the old single state
  machine row. Requirements notation (EARS) is now a MUST
  row. The spec, the test spec and the review standard now use the
  upstream's Japanese word for "state machine", and spec
  11-b names the spec's state transition table as the source of truth for
  each diagram. The app does not change.
- Review standard: a new test (`commentKinds.test.js`, spec 5.16.3) checks
  the comments in `src/`, `tools/` and `e2e/` against the R3 comment
  rules: each comment starts with a kind (`Why:`, `Spec:`, `Summary:`,
  `Temporary:` and the others), is ASCII, cites only spec IDs that exist,
  keeps a `Summary` short, and gives each `Temporary` an `Until:`. Older
  comments are fixed when a change touches them, so the test keeps a
  per-file count of today's misses: it fails when a count grows, and
  when a count drops until the change that fixed the comments lowers the
  count too. The app does not change.

## [Unreleased] - 2026-11-01

The version that is on GitHub Pages since 2026-11-01.

### Changed

- License: GRSMD is now licensed under the Apache License 2.0 (it was
  the MIT License). `LICENSE` holds the full text, and a new `NOTICE`
  file names the copyright holder. The built file's notices comment now
  starts with GRSMD's own copyright and license notice, the help's
  **Licenses** section starts with one line on GRSMD's own license, and
  the header and the MCBSMD prompt show the new license. The versions
  published before this change remain under the MIT License.
- Code View: the **Edit** button is no longer disabled (it starts code
  editing), `Ctrl+S` / `Ctrl+Shift+S` save the file instead of doing
  nothing, the second line of the file info adds the file's encoding and
  line endings (for example `Shift_JIS  |  CRLF`), and the **Index** works
  for the languages listed under Added. The key hint lists `[I] Index`,
  `[P] Commands`, `[E] Edit` and the fold keys (on a Mac, `Option+Left` /
  `Option+Right`).
- Block editing: the editor shows its text the way the block is shown. A
  paragraph, heading, list or quote is edited in the body text's font,
  size and line spacing (a heading at its own size, in bold, with its `#`
  marks), and a code block in the code font. A table's source, math and
  diagrams stay in the monospace font, so the table pipes still line up.
  The editor has no inner padding; its blue frame is drawn around it and
  takes no room, so the text does not jump when it opens or closes. A new
  block (in an empty document, or opened from a gap between blocks) is
  edited in the body text's font too.
- Block editing: the caret goes where you double-clicked (or clicked, in
  edit mode), not to the end of the block, and that line stays where it
  was on the screen. When you press Esc or click outside, the caret's line
  stays where it was too. Before, the lines of a long block (a code block,
  a long list) moved when it opened or closed, and the first key typed
  jumped to the end of the block. In a very long paragraph (more than 20,000
  characters before the caret) the block's top stays in place instead, so
  that opening it stays quick.
- Block editing: typing no longer moves the view, also near the end of the
  document (for example in a tall code block at the end of the document,
  seen in Edge).
- The Index and Search panels let less of the page show through (15%, it
  was 25%), so they are easier to read.
- Faster startup: the page is usable before the whole file has arrived
  (within 1 s on a 4 Mbps line with a 100 ms round trip, where it waited
  for the whole file; a new tab is fast too). The file now starts with the styles,
  the page and the app itself; mermaid, highlight.js, KaTeX and the
  PlantUML encoder come after it as data that runs when a document needs
  it, or when the page is idle. Until then a formula shows its TeX source
  in a dashed box, code is shown without colors and a diagram shows
  "Loading diagram..." (a PlantUML diagram too; see below); each
  is drawn as soon as its library is in. The code view waits up to 3
  seconds for highlight.js, then shows the code plain and colors it when
  highlight.js comes. A file dropped or text pasted while the
  page is still loading is opened once the app runs (the browser no longer
  opens the dropped file instead). Still one file, with the same
  Content-Security-Policy rules: every script, the libraries' data included,
  runs only by its hash.
- The save dialog (Save as, or Save of a document that has no file yet;
  Chrome and Edge) now opens in the folder you last used instead of the
  browser's default: the folder of the `.md` file you dropped or last chose
  in this tab, otherwise the folder the browser remembers for this dialog
  (that one survives a reload). GRSMD itself stores nothing. Browsers
  without the save dialog (Safari, Firefox, iPhone, iPad) still download.
- Code blocks in the Markdown view (paste, drop, Render or editing): a
  block longer than 20,480 characters (about 20 KB) is shown without syntax
  highlighting, and a block without a language has its language detected
  from its first 3,072 characters (about 3 KB) only. highlight.js could take seconds on a long block (some
  language patterns are quadratic, and detection runs every language over
  the whole block): a block of 100,000 blank lines stopped the render.
  The help says so in both languages.
- Rename the tool to **GR Simple Markdown** (formerly "GR Simple MD Renderer &
  Viewer"): it now edits documents in place, not just renders them. The
  short name GRSMD, the repository name and the URL stay. The header logo,
  the help's title and the page's title, description, Open Graph, Twitter
  and JSON-LD data carry the new name; the descriptions and JSON-LD
  (`alternateName`) keep the former name.
- Help: an `English | Japanese` switch next to the close button shows one
  language at a time. The first language follows the browser's language;
  the choice is kept in memory only. Both languages have the same sections
  (the Japanese help gains Sample Data).
- Help: a **Download GRSMD** button at the top (the latest GitHub release's
  `GRSMD.html`, opened in a new tab), a one-line note that it is a single
  HTML file that works offline, and the version of the open file.
- Help: Reload works in Chrome and Edge only; Esc (also closes the help),
  Copy SVG / Copy PNG (PC), printing, pasting on a phone, where the
  Download button goes, and that the clipboard permission note applies on
  goodrelax.github.io.
- While the help or the AI prompt is open, the one-key shortcuts (I, F, L,
  D, R, N, C, E, arrows, Esc) no longer act on the page behind it; Esc closes it.
  Opening it moves the focus in (the help's chosen language, or the prompt's
  close button), Tab and Shift+Tab go round inside it, and closing it gives
  the focus back to [?]. The close control is a real button (keyboard and
  screen readers).
- Page metadata: the title stays short; the former name and the reason for
  the rename are in the descriptions (also Open Graph and Twitter), the
  keywords and the JSON-LD.
- Esc in a block editor or a table cell now applies the change and closes
  it (it used to discard it). Ctrl+Z right after it takes the change back.
  With a change still open, the palette's Undo (and Ctrl+Z outside the
  editor) applies it and undoes it, so Redo can bring it back. Esc during
  IME composition still only cancels the composition.
- Undo goes back up to 30 changes (it was 1), and Redo goes forward again
  with Ctrl+Y or Ctrl+Shift+Z (Mac: Cmd+Shift+Z). There is no Redo button.
  In an open block, Redo is always the browser's (typing undone with Ctrl+Z
  comes back). The undo history does not keep a full copy of the text per
  change: 30 changes of a 1 MB document take about 2 MB (also with reference
  link definitions or many blank lines at the top).
- Enter in a table's Markdown source is a plain new line; Shift+Enter
  inserts `<br>`.
- The palette's red, blue and green are GitHub's colors (light `#CF222E`,
  `#0550AE`, `#1A7F37`; dark `#F85149`, `#58A6FF`, `#3FB950`), easier to
  tell apart. Text written with the former colors keeps its color as
  written.
- Help: the title row (title, language switch, close button) stays at the
  top while the help scrolls; the help's text is 75% of its former size;
  the Editing chapter is gone. Details lists Esc, Undo / Redo and the new
  insert line. The note on the clipboard permission of Paste copied link
  (shared by the pages of goodrelax.github.io in Chrome and Edge, and how
  to withdraw it) moves to Privacy & Security.
- Touch editing, PlantUML and small fixes: on a phone or tablet, a double
  tap on the preview no longer starts editing (to zoom, use a pinch; Safari
  does not zoom on a double tap over the body text, owner ruling IPD1);
  press `[Edit]`, then tap a block (a mouse double-click still
  opens the block; a pen works as touch, also on a PC, owner ruling AQ13).
  The help's Details and the fourth line of the start
  screen now say how to start editing. A PlantUML diagram shows
  "Loading diagram..." until the page has fully loaded; then one dialog
  asks for all the diagrams that waited, and only the allowed ones are
  sent (a diagram added by an edit still waits for its Render button;
  Copy SVG / PNG of an allowed diagram fetches it again without asking).
  The mouse wheel over the dashed insert line between blocks, or over the
  bar of selected blocks, now scrolls the page as it does over the text
  (it did nothing). Ctrl+B / Ctrl+I (Mac: Cmd) in the Search box no longer
  formats the text of a block left open.
- Opening files: only the file types in a fixed list open (the table in
  spec section 5.4, generated from `spec/data/file-types.json`; owner
  rulings AQ1, AQ5, AQ9, AQ12). `.md` and `.markdown` open in the Markdown
  view (a `.markdown` file used to open in the code view), the other listed
  types in the code view. Any other file is refused with an alert ("GRSMD
  can't open this type of file. It opens only known text file types.") and
  nothing changes; before, any file without a NUL byte in its first 8 KB
  opened in the code view, and a list of binary extensions was refused.
  New in the list: `.mmd`, `.puml`, `.plantuml`, `.bat`, `.cmd`, `.rst`,
  `.adoc`, `.jsonl`, `.gitignore`, `.gitattributes`, `.editorconfig` and
  `LICENSE` (no colors), `.vue` and `.svelte` (XML colors), `.env` and
  `.properties` (INI colors). A file whose decoded text holds U+0000
  anywhere is refused ("GRSMD can only open text files.") before the open
  dialog or the unsaved question; so a UTF-16 file with a BOM opens, and a
  NUL late in a file is found too (owner rulings AQ6, AQ11, AQ15).
- Reload (`r` or the button) runs the same checks on the file it reads
  again (type by name, 5 MB, U+0000), shows the same alert and changes
  nothing. In the code view, Reload now reads and checks the file before
  it asks about unsaved changes; on a refusal, a read error or Cancel, code
  editing goes on with your text as it was.
- Top bar: every button but `[?]` has one shape in every browser, a
  rounded rectangle (6px corners, a 1px frame) in the theme's colors, with
  a blue focus ring. Before, each browser drew its own buttons (on an iPad,
  Search and the Render buttons looked oval). While you edit (a Markdown
  document or a code file, with the palette minimized too), `[Edit]` is
  green with white text.
- Tables: a short cell's text now starts at the top of its row, level with
  the first line of a long cell beside it (it was centred up and down).
  The side alignment still follows the table's delimiter row.

### Added

- Hidden characters: when a document opens (a dropped file, a paste that
  starts a document, Reload), a toast says in how many places it holds
  characters that can hide text, for example instructions for an AI: tag
  characters (U+E0000 to U+E007F), zero-width characters (U+200B, U+200C,
  U+200D, U+2060, and U+FEFF inside the text) and direction controls
  (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F). The Markdown view
  and the code view show a framed label before each place, such as `ZWSP`
  or `RLO`, and for tag characters the hidden text itself (`hidden: ...`).
  The labels are not part of the text: copy, search and saving do not see
  them, and they are printed. Diagram and math sources, link targets and
  HTML comments get no label, so the toast says only that those in the
  text are marked. One ZWJ between two emoji and the England, Scotland and
  Wales flags are not reported. The light marks of an open block or table
  cell now cover tag characters and direction controls too (owner rulings
  AQ6, AQ10, AQ14, AQ16, AQ17).

- [Save] button in the top bar, right of [Edit]: saves as `Ctrl+S` does. The
  top bar's buttons are a little narrower to make room, and the help's
  Details has a line for it (spec INV-105).
- PowerShell launcher (Windows): `launcher/Open-Grsmd.ps1 <file>` opens a
  file in the GRSMD you keep on your PC (`GRSMD.html` next to the script),
  as if you had dropped it. The script writes a temporary copy of
  `GRSMD.html` that carries the file into `%TEMP%\grsmd-launcher` (outside synced
  folders such as OneDrive; the script keeps that folder's full path in
  `grsmd-launcher-personal-help.md` next to itself),
  opens the copy in the browser and deletes the copy after 30
  seconds, saying so in its window. To save over the file, press the new
  [Save] button: for a launched file it puts the file's full path on the
  clipboard, to paste as the file name in the save dialog (spec INV-105).
  Nothing is sent over the network and the CSP is unchanged: the
  build has one launch slot (an HTML comment) in `<head>`, and the page
  reads the launch block that replaces it, then removes it (spec SC-29,
  INV-104; the launcher's own spec is `spec/grsmd_launcher_spec_en.md`).

- Edit files other than `.md` in the code view: **Edit** (or `e`) turns
  the whole file into one editor, with colors and line numbers and no
  wrapping. While you type, the text shows without colors; 0.2 s after you
  stop typing, the colors, the line numbers, Search's marks and the unsaved
  mark follow, so a key does no work on the whole file (GRSMD's own work
  per key stays under 4 ms in the median). Tab, Shift+Tab, Undo, Redo, a
  replace and a fold rewrite only the lines they change. A file over
  48 KB has no colors while you edit it. Files up to the 5 MB load limit
  can be edited; starting to edit a file of 200 KB or more shows a toast
  once that showing and editing it may take time (owner ruling NE-32); the
  help's Code view line says so too.
  The edit palette then shows only
  the grip, Save, Save as, Undo, Redo and Find. Tab / Shift+Tab indent
  or outdent the selected lines by the file's own indent, Enter keeps the
  line's indent, and Esc leaves the editor (edit mode stays until **Edit**
  or `e`). Undo and Redo are GRSMD's own, up to 30 steps: a step ends when
  you stop typing for 1 s or move the caret, and a replace, an indent or a
  fold is one step. Undo puts the caret back where the step began; a held
  `Ctrl+Z` undoes once (owner rulings NE-1 to NE-5, NE-7, NE-14, NE-18,
  NE-26).
- Code files keep their encoding and line endings: UTF-8, Shift_JIS,
  EUC-JP, UTF-16LE and UTF-16BE, with or without a BOM, and CRLF, LF or
  CR. A dialog asks only when a file is not valid UTF-8 (the guessed
  encoding, which you can change, and the first 5 lines) or mixes line
  endings (unify them to CRLF or LF, or keep them). Save and Save as work
  as for Markdown. A file that is not UTF-8 asks whether to save it in its
  own encoding or in UTF-8 (Save asks once, Save as every time). If the
  encoding cannot hold some characters, GRSMD shows their line numbers and
  asks, before the save dialog, whether to save in UTF-8 instead; Cancel
  saves nothing (owner ruling NE-31). Where files cannot be written
  (download), Save remembers the answer too. A UTF-16 file with a BOM of a
  listed file type opens (see Opening files above). Shift_JIS and EUC-JP are written with a table built from the
  browser's own decoder, so no table is bundled. Save as offers the name
  with the extension the file was opened with and can change it; a name
  ending in `.md` is written in UTF-8 (a toast says so when you had chosen
  another encoding) and opens in the Markdown view (owner rulings NE-6, NE-8, NE-15, NE-16, NE-19, NE-24,
  NE-25, NE-30).
- JSON folding in the code view: `Ctrl+Left` puts the deepest `{ }` and
  `[ ]` that span several lines on one line each, and `Ctrl+Right` spreads
  the shallowest one-line ones out again, one level at a time (Mac:
  `Option`). Only the folded brackets change; the rest of the text,
  blanks at line ends included, stays as it is. In the view only the display changes; in the editor the text
  changes (one Undo; inside the editor `Ctrl+Shift+[` / `Ctrl+Shift+]`,
  Mac `Cmd+Option+[` / `]`). A **Commands** button (or `p`) shows the two
  commands as buttons, for touch screens too (owner rulings NE-10 to
  NE-13, NE-21 to NE-23, NE-27).
- Index in the code view: Python, JavaScript / TypeScript, JSON and YAML
  get two levels; C, C++, C#, Java and Go one level (imports, types,
  functions; a run of imports is one entry such as `import (12)`; a
  `package` line is not counted, and `#` lines between `using` lines do
  not break the run) (owner rulings NE-9, NE-20). While a code file is
  edited, Search finds the editor's text and can replace one match or all
  of them (one Undo each).
- Search: a **Find** button right of Index (or the `f` key; in edit mode
  also `Ctrl+F` / `Cmd+F`) shows a search box above the Index. It finds text
  in the Markdown source (in the code view, the file), including diagram and
  math source; `Aa` matches case and `.*` takes a regular expression (it is
  searched when you stop typing). `Down` / `Up` in the box go to the next /
  previous match; Enter does nothing. The block of the match gets a frame
  and its text a color (the current one orange), and a big table scrolls to
  the right row, sideways too. In edit mode, **Replace** and **All** replace
  the current match or all of them (`$1` and the like with a regular
  expression, read as the browser's `String.replace` reads them), and one
  Undo takes it back. A regular expression is run only when you search
  (stop typing, `Down` / `Up`, Replace / All): after a commit or an Undo
  the count says "Down: search again". A slow regular expression can still
  freeze the page while it runs: save before you replace with one. `Esc` in
  the box closes it;
  elsewhere `Esc` hides the edit palette first, then Search, then the Index.
  Nothing of it is stored or printed. The help says so in both languages.
- Index: an **Index** button, the first of the top bar's buttons (left of
  Find and Render Light), or the `i` key, shows the
  document's headings (h1 to h6) in a panel floating at the right edge of the
  Markdown view, under the top bar. Its ground lets 25 % of the text behind
  show through, and the panel scrolls by itself. Press a heading to bring it
  to the top of the view; the panel stays open until Index, `i` or `Esc` is
  pressed (`Esc` hides the edit palette first). The list follows every
  render, commit and Undo (only the changed blocks' headings are built
  again). Math in a heading is shown as its TeX source. The
  button is off on the start screen and in the code view, and the panel is
  not printed. The help says so in both languages.
- Math templates in the edit palette: the Text format popover has a second
  row with two buttons. **Insert inline math** puts the formula for Euler's
  number (Napier's constant) at the cursor of the open block; a space goes
  before or after it only where Markdown needs one to read it as math, and
  where it would not read as math (or not as before) nothing changes and a
  toast says so. It is off in a table cell. **Insert math boxes** adds three
  display math boxes at once, each under its name: Maxwell's Equations,
  Einstein Field Equations and Christoffel Symbols, and Schroedinger
  Equation, Wavefunction Normalization, and Pauli Matrices. They go in like
  Insert table and the Mermaid samples (the open block is applied and cut at
  the cursor line; refused inside code, math, HTML and a table's source),
  nothing opens afterwards so they are seen drawn, and one Undo takes all
  of them away. The help says so in both languages.
- The edit palette's grip (`::`) also shrinks the palette to the grip, and
  brings it back, on a double click; a press and hold still works. On a
  phone or tablet, and with a pen, two quick taps (within 0.5 s) do it; the
  palette takes no browser zoom, so the double tap does not zoom the page.
  Only two plain presses in a row on the grip count: moving the palette, a
  press and hold, or a press anywhere else in between breaks the pair. The double click selects no text and leaves the open
  block, its cursor and its selection as they were. The grip's tooltip and
  the help say so (owner rulings PD1 to PD3).
- In edit mode, drag over the text of some blocks (on a phone, long press
  and move the handles) to select those blocks whole: they get a blue frame
  and a small bar [Delete] [Cut] [Copy] shows under the selection (above it
  when there is no room). Even one block works. `Delete` / `Backspace`
  delete them, `Ctrl+X` cuts and `Ctrl+C` copies their Markdown source
  whole (Mac: `Cmd`), as do the context menu's Copy, a phone's callout and
  a Mac's Edit menu; Shift+Delete deletes too. The Copy button shows a check
  for a moment. No dialog
  or toast; one Undo brings all deleted blocks back. `Esc` clears the
  selection first. Outside edit mode a selection stays the browser's own.
  The clipboard is only written, never read; if the browser refuses the
  write, a toast says so and a cut deletes nothing. Paste with the existing ways
  (a block's editor, or the "+" between blocks).

- In edit mode, a dashed line with "+" shows in the gap between two blocks
  (and before the first and after the last one) under the mouse; click it
  to type a new block there, for example below a diagram or a table at the
  end of the document. On a phone, tap the gap to show the line, then tap
  the line. An empty one changes nothing; one Undo removes the new block.
  A block added at the end keeps the file's last newline.

- Date-time versions: `npm run build:release` shows the release's version in
  the help; any other build shows "Development build" and the time of the
  HEAD commit. `tools/release.mjs` writes a release's version and prints the
  tag and GitHub release commands. A test keeps `package.json`,
  `package-lock.json`, this file and `README.md` on the same version.

- A beta build: `npm run build:beta` makes the production build (into
  `output/beta/`) and writes `docs/grsmd-beta.html` from it: the same file
  as `docs/index.html` except that it asks search engines not to index it
  (`<meta name="robots" content="noindex" />`). That robots meta is the only
  difference: no BETA mark, and the same help,
  Content-Security-Policy and scripts. `docs/index.html` is not touched. It
  lets the next release be tried on a device without a local server (for
  example an iPad), at
  https://goodrelax.github.io/gr-simple-md-renderer/grsmd-beta.html once it
  is placed on `main`.

- Third-party notices: the built file now carries the copyright and license
  texts of the open source software it bundles, in a comment at the end of
  the file (a one-line pointer sits near the top), and the help gains a
  short **Licenses** section that lists them (name, version, license). The
  list covers every package whose code is in the bundle (direct and
  indirect, nested copies included), code that other tools bundled into a
  package's dist (for example langium and chevrotain inside
  @mermaid-js/parser, pako inside plantuml-encoder, the four packages
  inside roughjs, fmin inside @upsetjs/venn.js, gl-matrix inside cytoscape),
  the helpers that tools put into a dist (Babel, webpack, browserify,
  esbuild, @rollup/plugin-commonjs), the KaTeX fonts (SIL Open Font License 1.1) and the
  bundler's helpers (Vite, Rolldown). The
  texts come from node_modules, and from `tools/third-party-licenses/` for
  code whose own package is not installed (copied once from the npm
  tarballs); the build fetches nothing. DOMPurify is shown under
  Apache-2.0, chosen from its (MPL-2.0 OR Apache-2.0). The build fails on a
  license outside the allowed list (no GPL and the like), a missing text,
  or bundled code that `tools/third-party-extras.mjs` does not list (found
  by its marks, by a declared dependency that is not a module, or because a
  prebuilt dist has no record for its version, which means reading that dist
  again on each update), so a dependency update cannot drop a notice
  silently. The CSP hash does
  not change (comment and text only). About +15 KB gzip.

- Review standard: `spec/grsmd_review_standards_ja.md` is the rule for code
  reviews before a feature goes into `develop`. It takes the review standard
  of gr-sw-maker (a verbatim copy, pinned to commit `63e6fdc`, is
  `spec/upstream_review_standards_ja.md`), maps its rows onto GRSMD, marks
  the rows that do not apply, and adds GRSMD's own rows (privacy, single
  file, documents in step, tests that fail before the fix). The spec now
  names review rules by chapter and name instead of the old row numbers.

### Fixed

- Block editing on an iPad: after `[Edit]` and a tap, the first key no
  longer throws the caret to the start of the block (it came back at the
  next key). GRSMD no longer makes the editor one line high to measure it
  while you only add text. When the browser moves the view as you type
  (Safari at a line break in a long paragraph, by up to a few screens;
  Chrome and Edge by a line), GRSMD puts it back and scrolls only as far as
  the caret's line needs.
- Code View on an iPad held upright: with a `.json` file, the file
  information next to the title no longer breaks into one word per line and
  stretches the top bar to a quarter of the screen. Each line stays on one
  row, cut with an ellipsis.
- Math in a document that opens while the page is still loading (a file
  dropped very early, or opened by the PowerShell launcher) is drawn again
  when the document also has a Mermaid diagram. Mermaid's tooltip, added at
  the end of the page during loading, came between KaTeX's data and its
  arrival note, so KaTeX was reported as "no data block for katex" and the
  math stayed as TeX (spec INV-81 (2)).
- A full render (Render, a theme switch, a dropped or pasted document) no
  longer takes the view back to where it was when the render began if you
  moved the view while the diagrams were being drawn (the Index, Search,
  the mouse wheel, a finger, a scroll key or the scroll bar): the view comes
  back to the text you were reading when you last moved it, even when the
  diagrams above it grow. Other keys (such as Shift) and presses outside the
  text do not count: the view goes back where it was.
- In edit mode, Delete now deletes the selected blocks in Microsoft Edge
  too. Edge shows its mini menu (Copilot, Copy, Search) beside a text
  selection, and while it shows, the keys do not reach the page. A mouse
  drag that selects text in the preview in edit mode no longer brings up
  that menu, also when the drag starts with a block open; a click
  (also on the selected text, which still clears the selection), the
  right-click menu and the selection itself are as before.
- A diagram's drag-to-pan now starts only past 5 px of movement, as every
  other tap-versus-drag decision does; a move of exactly 5 px no longer
  pans.
- A document with many leading blank lines no longer hangs on Render, paste
  or opening a `.md` file. The check for an AI ```` ```markdown ```` wrapper
  tried every way to split the blank lines, so each line doubled the time
  (41 lines took hours in Chrome; about 1 s in Safari). It now reads them
  line by line, with the same result. A static test flags nested
  quantifiers in the source's regular expressions.
- Long runs of spaces or newlines inside a line or a block no longer make
  editing slow. The end spaces and trailing newlines were found with
  patterns like `/[ \t]+$/`, which read a run that is not at the end again
  from every start in it (100,000 spaces in a line: seconds for each
  check). They are now counted from the end, with the same result. A
  static test flags such patterns and lookbehinds (which Safari before
  16.4 cannot parse).
- A long HTML block with many `<` and no `>` after them no longer makes
  opening or editing the document slow (600 KB took 16 s). The tags are
  now looked for only up to the last `>`, with the same result.

### Known issues

- Edit mode: the text selection callout of a phone or tablet (iPhone,
  iPad, Android) still shows over selected blocks; the bar shows below it.
  If Edge's mini menu shows anyway (for example after Ctrl+A), press Esc
  or click to close it before pressing Delete; Edge's settings can turn
  the mini menu off.
- Code View: a file whose content does not look like its language can take
  long to show (a `.js` file of only blank lines, 200 KB: 17.6 s), because
  some highlight.js language patterns are quadratic there. Real code is
  linear (5 MB in about 2 s; times of highlight.js alone, measured in
  Node). Open such a file with an extension that fits its content. The
  20,480-character limit of Markdown code blocks does not apply to Code
  View. The same holds for the colors while you edit such a file: they
  are redone each time you stop typing.
- Code editing has not yet been checked on a real iPad, with an input
  method (IME), or for clashes of its fold keys with the browser
  (`Ctrl+Shift+[` / `]`, `Cmd+Option+[` / `]`, `Option+Left` / `Right`).
- Typing in a large code file: GRSMD's own work per key stays under 4 ms
  (median), but the browser's own text box takes longer as the file grows.
  Measured from a key to the next frame (median): 4.1 ms at 200 KB and
  19.5 ms at 1 MB in Chromium; 12 ms at 100 KB and 116 ms at 1 MB in WebKit
  (on Windows; a real Safari is not measured yet). Tab, Undo and Redo
  rewrite only the changed lines, yet Chromium's text box still takes about
  0.4 s for one of them at 1 MB (2.4 s at 5 MB). A replace, a replace of
  all and a JSON fold read the whole file, so they take longer in large
  files (for example 11 ms, 11 ms and 33 ms of GRSMD's own work at 1 MB in
  Chromium). With the Index shown, the pause after typing in a 5 MB file
  takes about 0.2 s in WebKit (it was 1.8 s).

## [Unreleased] - 2026-10-10

### Security

- Sanitize all Markdown output with DOMPurify before it is inserted into the
  DOM. marked (v18) has no built-in sanitizer, so raw HTML such as
  `<img src=x onerror=...>` in a Markdown file used to run script as soon as
  it was rendered. Only the MathML `<semantics>` / `<annotation>` wrappers that
  KaTeX emits are added to the allow list; `<style>` is forbidden.
- Gate external images behind user consent, like PlantUML. External `img`
  `src` / `srcset` are held back and shown as click-to-load placeholders.
  Consent is kept in memory only and is revoked by Clear or a new file drop.
  Other remote-loading attributes (media, `poster`, `background`, CSS `url()`,
  SVG `image` href) are always removed, and `<img>` in Mermaid labels is
  dropped.
- Add a Content-Security-Policy `<meta>` to the built file (build-time sha256
  hash of the inlined script, `default-src 'none'`, `connect-src` limited to
  the PlantUML server).
- Escape the error message on the Markdown parse-error path, and make
  `escapeHtml` escape single quotes.

### Fixed

- Code View no longer imports highlight.js from cdnjs at runtime. That static
  import made the whole app fail to start when cdnjs was unreachable (offline,
  blocked proxy), and it had no SRI. Code View now uses the bundled
  highlight.js instance shared with the Markdown renderer. A build check now
  fails the build if the output still imports code from `http(s)://` or
  mentions `cdnjs`.
- Math is 1.5em again, as before the libraries were bundled. The bundled
  KaTeX CSS came after the app's rule and had set it to 1.21em.
- Diagram panning ends on pointer up and pointer cancel, and when the mouse
  moves with no button pressed. Before, after clicking a diagram (for
  example to open its code) in Safari, moving the mouse alone could scroll
  the preview.
- On touch screens, the prompt opened by a long press on `[?]` no longer
  closes as soon as the finger is lifted.
- Code View: a dropped file that cannot be read shows the read error and
  goes back to the start screen (no unhandled error), Reload of a file that
  cannot be read shows a notice, and Reload with no file says that no file
  is open instead of asking for Chrome / Edge 86+.

### Removed

- `docs/bak-index.html`, the CDN-era build kept for rollback since
  2026-07-16. It was still publicly served on GitHub Pages, loaded libraries
  from CDNs, and did not sanitize HTML in Markdown.
- The commented-out eruda debug loader in `src/index.html` (an unpinned CDN
  script that the new CSP would block anyway).

### Added

- In-place Markdown editing (SC-22 to SC-24). `[Edit]` (or `E`) shows a
  movable edit palette; while it is shown, clicking (tapping) a rendered block
  opens its Markdown source in place. Clicking outside applies the change and
  only the changed blocks are rendered again; `Esc` cancels. Lists, tables,
  `<details>` and other raw HTML open as one block; reference definitions and
  hidden HTML show as thin bands in edit mode.
  - Palette: a 7 x 2 grid of icons. Bold, Italic, Format (text color, paste
    link, remove link), four Mermaid samples, Save, Save as, Insert table,
    Insert / Delete row, Insert / Delete column, Table options (column
    alignment) and Undo. Buttons run on press-and-release inside the button;
    moving off a pressed button, or pressing a disabled one, drags the palette
    instead. A long press on the grip minimizes the palette to the grip (a dot
    marks unsaved changes) and restores it. The palette is pointer only: it
    takes no keyboard focus, and the keyboard uses the shortcuts below.
  - Undo also works while editing. It takes back the last change unit: a
    block commit, an insert, a cell commit, or a table row / column /
    alignment operation. If an open editor or cell has changes, Undo cancels
    those changes instead and leaves the last unit as it is.
  - Shortcuts: Ctrl+S / Ctrl+Shift+S save (the browser's "Save page" is
    always blocked in the GRSMD tab), Ctrl+Z is the Undo above in edit mode
    (inside a changed block editor it stays the browser's own undo), Ctrl+B /
    Ctrl+I in an editor or a cell. Mac uses Cmd. A held key runs once, and a
    held `Esc` cancels once.
  - Outside edit mode, a double-click (double-tap) on the preview enters edit
    mode and opens what was clicked: a block, or a table cell.
  - Table cells are edited in place as they are rendered. Tab / Shift+Tab move
    right / left, Enter moves down (and ends on the last row), Shift+Enter
    adds a line break, and `Esc` cancels the open cell only. A cell that
    cannot go back to the same Markdown (math, images, footnote references,
    HTML other than bold, italic, a line break or text color) opens as its
    Markdown text; a table whose rendered structure differs from its source
    opens the whole table source with a notice. The "Markdown" tab above a
    table opens the whole table source. Links in a cell keep their notation
    (reference, `<URL>`, bare URL).
  - Committing a changed table aligns its pipes (full-width characters count
    as two columns).
  - Text color (red, blue, green) is written as `<span style="color: ...">`
    and shown with dark-theme values in the dark theme. Bold, Italic and
    color split and merge spans without nesting them, and keep emphasis
    markers where they work next to punctuation.
  - Links: select text and paste a URL with Ctrl+V (Cmd+V) to make it a link,
    with no clipboard permission. The "Paste link" button reads the clipboard
    when pressed; the browser may ask for permission. In Chrome and Edge that
    permission is shared with the other pages on the same site
    (`goodrelax.github.io`); it can be withdrawn in the site settings. The
    button makes one clipboard read at a time, and a read still pending when
    edit mode ends is dropped. "Remove link" keeps the text. Nothing is sent
    over the network.
  - Enter / Shift+Enter in a paragraph, list item or quote inserts a Markdown
    line break (two trailing spaces); trailing spaces that make no line break
    are removed on commit. New list items are typed by the user (`- `). In a
    very large block (over 50,000 characters) Enter is the browser's plain
    newline, and the format and link buttons are checked when pressed (a
    notice says so when the format cannot be applied or there is no link to
    remove).
  - While editing, invisible characters (no-break spaces, zero-width
    characters except the ones that join or style emoji, soft hyphens) and the
    two spaces of a line break are shown with a light mark (not in very large
    blocks or with more than 2,000 marks).
    The file keeps the characters as they are.
  - Save overwrites the dropped file through the File System Access API
    (Chrome / Edge, after the permission prompt), and asks before overwriting
    a file that changed on disk. Save as picks a new file. Browsers without
    file write support download the file instead, and the document stays
    marked unsaved. The original line endings, BOM and AI wrapper fence are
    written back.
  - Unsaved changes put `* ` in front of the tab title (never the file name)
    and make leaving the page, Reload, Clear and file drops ask first. Nothing
    is saved automatically and nothing is stored in the browser.
  - On the empty start screen, `[Edit]`, a double-click or a double-tap
    starts a new empty document.
  - Editing a PlantUML block never sends it automatically: the block shows a
    placeholder with a `[Render]` button that asks for consent first.
- `docs/sample-data-2.md` / `.txt`: a "9. Images" section with a small SVG
  embedded as a data URI.
- The help text now mentions math (LaTeX) support.
- Development: browser tests of the built file with Playwright
  (`npm run test:e2e`, Chromium and WebKit; `npm run test:e2e:firefox` for
  Firefox). `@playwright/test` is a devDependency only; see `e2e/README.md`.
- The help (English and Japanese) describes the editing features above:
  double-click editing, Undo and the shortcuts, the palette and its grip, table
  cells and the "Markdown" tab, text color and links, line breaks and list
  items, and the marks for invisible characters. It also says that in Chrome
  and Edge, once "Paste link from clipboard" is allowed, other pages on
  goodrelax.github.io can read the clipboard without asking, and how to set
  Clipboard back to Ask or Block in the site settings. The Details list gains
  the Ctrl+S / Ctrl+Shift+S line. The old line about moving from a block to
  the palette with `Tab` is removed.

### Changed

- Plain English UI texts. Toasts, confirms, alerts, the texts shown in place
  of diagrams and images, and the edit palette's tooltips are rewritten in
  short, everyday English (for example `Couldn't save. Your changes are
  kept.`, `Downloading: NAME. It's still not saved.`). The top input box is
  called "the top box". Palette names: "Paste link from clipboard" is now
  "Paste copied link", "Table options" is "Align column" and "Default
  alignment" is "Remove alignment"; the help follows.
  - The consent messages are one short question each. PlantUML: "Is it OK to
    send your PlantUML diagram data to the official PlantUML server
    (www.plantuml.com)?". Images from other sites: "Is it OK to get images
    from other sites?"; the dialog no longer lists the host names (the
    placeholders still show them). How consent works is unchanged.
  - Every text that JS shows to the user is now in `src/js/config.js`
    (`CONFIG.messages`); a static check keeps it there. The unused
    `fileDrop.messages.unsupportedType` and `externalImage.maxHostsInDialog`
    are removed.
  - A long toast wraps inside the screen instead of running off both sides.
- Insert table and Insert Mermaid sample no longer show the template's
  Markdown in the open editor. While a block is open, the editor is committed
  first, then the new block goes in at a line boundary: after the caret's
  line, or before it when the caret is at the start of a line (never in the
  middle of a word). Only paragraphs, lists and quotes are cut in two (a list
  between its items); other blocks get the new block above or below them. A
  table's first cell `Col1` then opens with its text selected (typing
  replaces it); a Mermaid sample opens its source with the caret after its
  first diagram line. In an empty document the table takes the empty block's
  place.
  - Inside code (including Mermaid and PlantUML), math, HTML or a table
    (also a table's source), at any depth in lists and quotes, the press is
    refused with the toast "Can't insert here. Try outside this block." and
    nothing changes.
  - Until the new cell or source opens, one-key shortcuts (such as `n` and
    `c`) are ignored, so typing right after the press opens no tab and
    clears nothing.
  - The commit and the insert are two undo steps: one Undo removes only the
    inserted block. A line break mark (two spaces or a backslash) left at
    the end of the cut line goes in the insert's step.
  - A cut never splits bold, italic, a link, a code span, a text color or
    other inline formatting that runs over two lines: the new block goes
    below that paragraph instead.
  - The opened cell or editor is scrolled into view only as far as needed.
- **Behaviour change: while a Markdown document is shown, rendering
  from the top `#editor` box no longer strips a ```` ```markdown ```` wrapper.**
  The box already holds the document body, and stripping it again cut the
  fences off a document that starts with a `markdown` example block and ends
  with a code block. Line endings are still normalized. To strip the wrapper
  of a pasted AI answer, Clear first and paste again (the initial paste and a
  dropped `.md` file still strip it, as before).
- Colors follow GitHub (Primer): the whole dark theme, the light preview and
  Code View, an inline code ground, prettylights syntax colors (no
  highlight.js theme CSS), 16 px code block padding, and printing in the light
  colors (diagrams keep the colors they were drawn with). The editing color is
  blue.
- The full render now builds the preview block by block (one wrapper per
  top-level Markdown block). The output is the same HTML as before, sanitized
  the same way, but every existing view is affected; the pre-release tests
  A to T are to be run again.
- Line endings are normalized before the ```` ```markdown ```` wrapper is
  split, so a CRLF file no longer leaves `\r` in the body.
- Reload reads the file again with its BOM and line endings, and asks first
  when there are unsaved changes.
- Code View: files with an unknown extension, and languages that are not in the
  highlight.js common build, are shown as plaintext. `highlightAuto` is no
  longer used (slow on large files, unreliable guesses).
- `package.json` declares `"type": "module"` (silences the Vite 8 config
  loader notice), and Vitest skips agent worktrees under `.claude/`.
- README rewritten to match the current app (math, Code View, consent for
  external images, CSP, development steps). The pre-release test spec
  (`spec/gen2_prerelease_test_spec_ja.md`) is updated to v2.1 with a new
  security section, and to v2.2 with sections U to X for in-place editing and
  a chapter that lists the automated test IDs (`AT-...`).

- Update bundled dependencies to the latest release within the same major
  version (plantuml-encoder unchanged at 1.4.0, already the latest):

  | Library | Version |
  |---------|---------|
  | marked | 18.0.5 -> 18.1.0 |
  | mermaid | 11.16.0 -> 11.17.2 |
  | highlight.js | 11.11.1 -> 11.12.0 |
  | katex | 0.17.0 -> 0.18.11 |
  | marked-katex-extension | 5.1.10 -> 5.1.13 |
  | dompurify | 3.4.12 -> 3.4.16 (still deduped with mermaid's copy) |

  - katex stays on 0.18.x: 0.19.0 is out, but marked-katex-extension 5.1.13
    declares `katex >=0.16 <0.19` as its peer range.
  - katex 0.18.0 prefixes its internal CSS classes (for example `base` ->
    `katex-base`). GRSMD only styles `.katex`, which is unchanged. The font set
    (20 faces) is unchanged, and the build still embeds woff2 only.
  - katex 0.18.2 fixes GHSA-238p-pmpm-9mq7 (prototype pollution gadget) for the
    top-level copy.
  - highlight.js 11.12.0 keeps the same 36 languages in `lib/common`; the new
    `freedesktop` grammar is not in the common build.
  - Dev tooling (same major only): vite 7.3.6 -> 7.3.7,
    vite-plugin-singlefile 2.3.0 -> 2.3.3, vitest 4.1.10 -> 4.1.11
    (jsdom stays on 28.1.0, the latest 28.x).
  - Single file: ~4.37 MB (gzip ~1.38 MB), about +10 KB.

- Dev tooling major updates (bundled libraries unchanged):

  | Package | Version |
  |---------|---------|
  | vite | 7.3.7 -> 8.3.4 |
  | vitest | 4.1.11 -> 5.0.3 |

  - vite 8 replaces Rollup/esbuild with Rolldown/Oxc. `vite.config.js` needs
    no option changes: the inline PostCSS plugin (`katexWoff2Only`),
    `assetsInlineLimit` and both `generateBundle` plugins still run, and the CSP
    hash still matches the final inlined script. The Oxc minifier writes
    `import(...)` specifiers as template literals, so the `no-external-imports`
    check now also matches `` import(`https://...`) ``.
  - Single file: ~4.38 MB -> ~4.33 MB (gzip ~1.39 MB -> ~1.37 MB).
  - jsdom stays on 28.1.0: jsdom 30 requires Node `^22.22.2 || ^24.15.0 ||
    >=26.0.0`, and the current dev environment runs Node 24.12.0. Tests pass on
    jsdom 30.1.2 too, so it can be bumped after a Node update.
  - npm audit: the postcss, nanoid, source-map-js and undici findings are gone.
    The 3 high findings left (braces via micromatch via vite-plugin-singlefile)
    are build-time only and have no fixed braces release yet.
  - mermaid 12.1.0 was evaluated and deferred: it bundles the ELK layout engine
    (about +0.5 MB gzip) and makes it the default, which changes the layout of
    flowchart, state, class and requirement diagrams.
- Internal: the document lifecycle moves out of `UIController` into a new
  class, `DocumentLifecycle` (use case layer, no UI). It holds the current
  `DocumentSession` and `DocumentLocation`, the document id, the save
  operation state machine (11-e) and runs Save / Save as and the Reload read.
  `main.js` composes it (with `SaveDocument` / `SaveDocumentAs`) and passes it
  to `UIController` as `services.documents` instead of `services.fileAccess`.
  No change in behavior.

### Known issues

- mermaid 11.17.2 still pins its own nested `katex ^0.16.47` (used only for
  `$$...$$` math inside diagram labels, rendered as sanitized MathML). No
  0.16.x release fixes GHSA-238p-pmpm-9mq7 (low severity), so
  `npm audit --omit=dev` reports 2 low findings (katex, mermaid). mermaid 12.1.0
  pins the same range.

---

## [Unreleased] - 2026-07-16

### Changed

- Bundle all rendering libraries into the build instead of loading them from a
  CDN at runtime. marked, mermaid, highlight.js, katex, marked-katex-extension
  and plantuml-encoder are now npm dependencies, inlined into `docs/index.html`
  by vite-plugin-singlefile. The only remaining external call is the optional
  PlantUML rendering server (unchanged, still consent-gated).
  - Permanently ends the recurring jsdelivr `/+esm` SRI breakage: those bundles
    are no longer fetched at runtime, so there are no more SRI hashes to chase.
  - Zero external CDN requests; the app works fully offline after load.
    (Correction: Code View still imported highlight.js from cdnjs until
    2026-10-10. See the Fixed section of that entry.)
  - katex fonts are embedded as data URIs in woff2 only. All glyph coverage is
    retained; the woff/ttf fallbacks are dropped because every browser that can
    run this app supports woff2.
  - Single file grows from ~54 KB to ~4.37 MB (gzip ~1.38 MB).
  - Published as `docs/index.html`. The previous CDN-based build is kept as
    `docs/bak-index.html` for rollback.

### Removed

- All CDN `<script>` / `<link>` tags and their SRI `integrity` attributes from
  `src/index.html`.

---

## 2026-07-13

jsdelivr rebuilt the marked-katex-extension `/+esm` bundle again (about 11
days after the 2026-07-02 update), changing its bytes and breaking SRI once
more. Version unchanged; integrity refreshed to the value the browser now
computes. This is the second `/+esm` breakage - a permanent fix (bundle into
the build, or drop SRI on `/+esm`) is still pending.

### Fixed

- Refresh SRI after upstream `/+esm` rebuild (version unchanged):

  | Library | Version | integrity |
  |---------|---------|-----------|
  | marked-katex-extension | 5.1.10 | sha384-x9xvDHWk3lUv72Gr7xAxUj8r8t+tOPNMJgXRCqZo5w6YwLKb0+rIPoRo548HIel9 |

---

## 2026-07-02

Update CDN libraries to latest stable, refresh the SRI hashes for the
jsdelivr `/+esm` bundles that had drifted upstream, and add Markdown table
borders.

### Changed

- Update CDN libraries to latest stable (highlight.js unchanged at 11.11.1):

  | Library | Version | integrity |
  |---------|---------|-----------|
  | marked | 17.0.1 -> 18.0.5 | sha384-MU0bL51BF1u980ujv+Pk0Z0qCjhzfBIEHIFPkUq81289nkiAr+q1jSxEkdlIeHLJ |
  | mermaid | 11.12.2 -> 11.16.0 | sha384-H3I/GBuI2vR7qAVY20j3ATk7IbKGz5cjGE6Yu5r32ybgMxbG6WBs1dWh+nVIJzxW |
  | katex (css) | 0.16.28 -> 0.17.0 | sha384-vlBdW0r3AcZO/HboRPznQNowvexd3fY8qHOWkBi5q7KGgqJ+F48+DceybYmrVbmB |
  | marked-katex-extension | 5.1.6 -> 5.1.10 | sha384-4ilMNG5L/wzW3TbP7r/nxwO0/MqiurTlUVcNURb6DX670dmjbF+J58dsIp/O2tTL |

### Fixed

- plantuml-encoder: refreshed SRI only (version stays 1.4.0). Its jsdelivr
  `/+esm` bytes were rebuilt upstream and broke the integrity check.
  New integrity: `sha384-d/kiW+3z12HCqBMXLEwBmEa5t1QxA6p9Ba6Q148eFIuMvF+vakXndEOPSNWz12ud`

### Added

- Light-gray borders for Markdown tables (light and dark themes).

---

## [Baseline] - 2026-03-07

Snapshot of the current production state, recorded before the first
documented CDN update. Values reflect what is embedded in `src/index.html`
at this point.

### CDN dependencies

| Library                          | Version | integrity                                                                                       | Embed (src/index.html) |
| -------------------------------- | ------- | ----------------------------------------------------------------------------------------------- | ---------------------- |
| marked                           | 17.0.1  | sha384-AkwdwVgEdZpqPMfydlmViIGgV90b6sHb/NoxnNdlecRKY3puoyKdw/pi64E32c+6                         | line 84                |
| mermaid                          | 11.12.2 | sha384-bBdf+Hx1qc+N2a4poQjInyeO803gqSNqanHQiQ3DgvXaz/aeQz4mQLhIXpK9MP83                         | line 91                |
| highlight.js (es module)         | 11.11.1 | sha512-818kY2uYH1PRlHNZZL17hgbHng9LBOgA4k8TQVsXYTaKwgg5pMxBahxeHDUdAMTPUJ82CXLQmJZOl3OQUKZ18Q== | line 105               |
| highlight.js (css theme, vs2015) | 11.11.1 | sha512-mtXspRdOWHCYp+f4c7CkWGYPPRAhq9X+xCvJMUBVAb6pqA4U8pxhT3RWT3LP3bKbiolYL2CkL1bSKZZO4eeTew== | line 98                |
| katex (css)                      | 0.16.28 | sha384-Wsr4Nh3yrvMf2KCebJchRJoVo1gTU6kcP05uRSh5NV3sj9+a8IomuJoQzf3sMq4T                         | line 120               |
| plantuml-encoder                 | 1.4.0   | sha384-0soUzyKltgTFXRsH4USkmq6FPG3emb/n2JkcG7etR4fIXjKFFJkCLqTl6sM7boxe                         | line 113               |
| marked-katex-extension           | 5.1.6   | sha384-sXM6dT1KwUCU7buT3pldq9hy6hhfkoUXunVhnhf+ISmpQh3ofLks2w7oMwyG24Ex                         | line 126               |

Known issue at baseline: the `plantuml-encoder` and `marked-katex-extension`
entries use jsdelivr `/+esm` bundles. Their upstream bytes were rebuilt, so
the SRI hashes above no longer match and the browser blocks these resources.
This is the defect addressed by the next entry.

### Coupling rules (must stay consistent)

- marked and marked-katex-extension: the extension's peer range must include
  the chosen marked version.
- katex: the JS (pulled in by marked-katex-extension) and the CSS (loaded
  separately) must be the same version.
- highlight.js: the ES module and the CSS theme must be the same version.
- Version strings appear in both `src/index.html` and `src/js/main.js`;
  update both.

### Re-hash procedure

Paste the resource URL into https://srihash.org/, copy the generated
`integrity` value into `src/index.html`, then run `npm run build` to
regenerate `docs/index.html`.
