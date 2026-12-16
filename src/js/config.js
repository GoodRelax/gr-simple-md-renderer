import { FILE_TYPES } from "./fileTypes.js";

// Summary: The prompt that [?] (long press) offers to copy holds the MCBSMD output rules, given to an AI chat as is.
const PROMPT_BODY = `
## Output Format

- Output the entire content **as a single Markdown code block** so it can be copied in one go.
- **Enclose the entire Markdown with six backticks \` \`\`\`\`\`\` \` at the beginning and end.** Specify its language as markdown.
- **Use these six backticks only once as the outermost enclosure.**
- **Never output speculation or fabrications.** If something is unclear or requires investigation, explicitly state so.
- This method is called **MCBSMD** (Multiple Code Blocks in a Single Markdown)

### Code and Diagram Block Rules

- As a rule, use Mermaid for diagrams. Use PlantUML only when the diagram cannot be expressed in Mermaid.
- Any diagrams or software code inside the Markdown must each be enclosed in their own code blocks using triple backticks \` \`\`\` \`.
- Each code block must specify a language or file type (e.g., \` \`\`\`python \` or \` \`\`\`mermaid \`).
- Each code or diagram block must be preceded by a descriptive title in the format **title:**
  (e.g., \`**System Architecture:**\`, \`**Login Flow:**\`)
- Always follow the structure below for every code or diagram block:

  > **title:**
  >
  > \`\`\`language
  > (code or diagram content here without truncation or abbreviation)
  > \`\`\`
  >
  > Write the explanation for the code block here, immediately after the block, following a blank line.

- Do not write explanations inside the code blocks.
- In all diagrams, prefer alphanumeric characters and underscores (\`_\`); non-ASCII text (no spaces) is allowed only when non-English is more appropriate for the diagram. Special symbols (e.g., \`\\\`, \`/\`, \`|\`, \`<\`, \`>\`, \`{\`, \`}\`) are strictly prohibited.
- Output all diagram content without omission. Never use \`...\` or any shorthand.

### Diagram Label and Notation Rules

- All arrows and relationship lines in diagrams MUST have labels. Follow these notation rules:
  1. Mermaid \`flowchart\` and \`graph\`: place the label inside the arrow using pipes (e.g., \`A -->|Label| B\`)
  2. Other Mermaid diagrams / All PlantUML: place the label after the arrow using a colon (e.g., \`A --> B : Label\`)
- For line breaks in labels or node text:
  1. Mermaid: use \`<br/>\` inside a quoted string (e.g., \`A -->|"Line1<br/>Line2"| B\`, \`A["Line1<br/>Line2"]\`)
  2. PlantUML: use \`\\n\` (e.g., \`A -> B : Line1\\nLine2\`)

### Math Rules

- Use standard LaTeX notation for all mathematical formulas.
  1. Inline math: always use single dollar signs. Place a space before the opening \`$\`
     and a space after the closing \`$\`
     (e.g., \`The function is $y = x + 1$ here.\`)
  2. Block equations: always place \`$$\` on its own line, above and below the formula.
     Example:
     > $$
     > E = mc^2
     > $$
`;

export const CONFIG = {
  rendering: {
    stabilityTimeout: 1000,
    stabilityDebounce: 50,
    // Spec: 5.8.1.
    // Why: highlight.js has language patterns that are quadratic in a long block, so a long block is not highlighted.
    // Summary: A block without a language is detected from its first highlightDetectChars characters, and a block longer than highlightMaxChars is not highlighted (plain text).
    highlightDetectChars: 3072,
    highlightMaxChars: 20480,
  },
  plantuml: {
    imageLoadTimeout: 5000,
    serverUrl: "https://www.plantuml.com/plantuml/svg/",
    darkTheme: "cyborg",
  },
  ui: {
    longPressDuration: 300,
    copyFeedbackDuration: 250,
    maxTextSelection: 99999,
  },
  zoom: {
    min: 0.5,
    max: 5.0,
    step: 0.1,
  },
  pan: {
    activationThresholdPx: 5,
  },
  // Spec: INV-11, INV-18, 5.4.
  fileDrop: {
    maxBytes: 5 * 1024 * 1024,
    messages: {
      tooLarge: "This file is too big. The limit is 5 MB.",
      readError: "Couldn't read this file.",
      binaryFile: "GRSMD can only open text files.", // Summary: The decoded text holds U+0000 (INV-18)
      notAllowed: "GRSMD can't open this type of file. It opens only known text file types.", // Summary: The file is not in FILE_TYPES (INV-18)
    },
  },
  // Summary: Every text the user sees from JS is here, and toasts and confirms use contractions with the ASCII apostrophe (R13, R15).
  messages: {
    plantuml: {
      // Spec: CON-04, INV-02.
      // Summary: The text is asked with window.confirm before anything is sent.
      consent:
        "Is it OK to send your PlantUML diagram data to the official PlantUML server (www.plantuml.com)?",
      canceled: "PlantUML diagram (not sent)",
      encodingFailed: "Couldn't prepare this PlantUML diagram.",
      /** @param {number} seconds */
      timeout: (seconds) => `The PlantUML server didn't answer in ${seconds} seconds.`,
      serverError: "Couldn't get the diagram from the PlantUML server.",
      diagramAlt: "PlantUML Diagram", // Summary: The alt text of the server image.
    },
    hiddenChars: {
      // Spec: INV-101.
      // Summary: The toast shows at open and on Reload, once, when there is at least one run.
      // Why: Some places get no mark (diagram and math sources, link targets, HTML comments), so the text says only those in the text are marked (review L1).
      /** @param {number} count */
      found: (count) =>
        count === 1
          ? "Hidden characters in 1 place. If it is in the text, it is marked in the view."
          : `Hidden characters in ${count} places. Those in the text are marked in the view.`,
    },
    externalImage: {
      // Spec: CON-12, INV-19.
      // Why: The question is one fixed sentence, so the hosts appear only on the placeholders.
      consent: "Is it OK to get images from other sites?",
      /** @param {string|undefined} alt @param {string} hosts */
      placeholder: (alt, hosts) =>
        `Image from another site${alt ? `: ${alt}` : ""} (${hosts}) - click to show`,
      placeholderTitle: "Click to show images from other sites (asks you first)",
    },
    diagram: {
      tooltip: "Ctrl+wheel: zoom | Double-click: reset | Drag: move", // Summary: The tooltip of Mermaid and PlantUML diagrams.
      copySvg: "Copy SVG", // Summary: The labels of the DiagramCopyController buttons.
      copyPng: "Copy PNG",
      copied: "Copied!",
      copyFailed: "Failed",
      loading: "Loading diagram...", // Spec: INV-81.
      loadFailed: "The diagram library could not be loaded.",
    },
    index: {
      empty: "This document has no headings.", // Summary: DocumentIndex shows this text when there is no heading.
      emptyCode: "Nothing to list in this file.", // Spec: INV-91.
    },
    // Summary: DocumentSearch shows the count beside the query, and a toast.
    search: {
      /** @param {number} current @param {number|string} total */
      count: (current, total) => (current > 0 ? `${current} / ${total}` : total),
      none: "No results",
      invalid: "Invalid pattern",
      stale: "Down: search again", // Spec: INV-80 (3).
      /** @param {number} count */
      replaced: (count) => `Replaced ${count}.`,
    },
    // Spec: INV-113 (4)(6)(7)(12). SpellPanel: the status line, the rows' buttons and the suggestions.
    spell: {
      loading: "Loading dictionary...",
      failed: "The dictionary could not be loaded.",
      none: "No spelling problems found.",
      /** @param {number} shown */
      more: (shown) => `Showing the first ${shown} words.`,
      noSuggestions: "No suggestions",
      editOnly: "Press Edit to replace words.",
      ignore: "Ignore",
      /** @param {number} times */
      count: (times) => `(${times})`, // Spec: INV-113 (4). ASCII only (AT-CFG-09).
    },
    markdown: {
      /** @param {string} message */
      parseError: (message) => `Couldn't read this Markdown: ${message}`, // Summary: The text shows when marked threw.
    },
    // Spec: FS-16, 5.10.
    // Why: The four steps are padded to the same length, so the lines end at the same column.
    startScreen:
      "Get started:\n\n" +
      "  1. Paste Markdown (Ctrl+V)  ->  Markdown Preview                     \n" +
      "  2. Drop a .md file          ->  Markdown Preview                     \n" +
      "  3. Drop a text/code file    ->  Code View  (known types: .py .js ...)\n" +
      "  4. Double-click a block     ->  Edit  (touch or pen: [Edit], tap)    ",
    // Summary: The texts of #fileInfo in the code view.
    fileInfo: {
      /** @param {number|string} count */
      lines: (count) => `${count} lines`,
      /** @param {number|string} kb */
      size: (kb) => `${kb} KB`,
      /** @param {string} when */
      updated: (when) => `Updated: ${when}`,
      // Spec: INV-89.
      /** @param {string} name @param {boolean|undefined} bom */
      encoding: (name, bom) => (bom ? `${name} BOM` : name),
      lineEndings: { "\r\n": "CRLF", "\n": "LF", "\r": "CR", keep: "Mixed (kept)" },
    },
    // Spec: SC-27, INV-89, INV-90.
    // Why: The fixed labels are in index.html, so they are not repeated here.
    codeEdit: {
      encodingNames: { "utf-8": "UTF-8", shift_jis: "Shift_JIS", "euc-jp": "EUC-JP", "utf-16le": "UTF-16LE", "utf-16be": "UTF-16BE" },
      /** @param {boolean} has */
      bom: (has) => (has ? "BOM: yes" : "BOM: no"),
      /** @param {{crlf: number, lf: number, cr: number}} counts */
      lineEndingCounts: (counts) => `CRLF ${counts.crlf}, LF ${counts.lf}, CR ${counts.cr}`,
      /** @param {string} name */
      saveQuestion: (name) => `This file is in ${name}. Save it in ${name} or in UTF-8?`,
      /** @param {string} name */
      saveOriginal: (name) => `${name} (original)`,
      // Why: A lone surrogate is one that no UTF encoding can write, and NE-31 asks for the others.
      /** @param {string} name @param {string|number} lines */
      unencodable: (name, lines) => `Not saved: ${name} can't write lines ${lines}. Change them.`,
      // Why: The owner ruled so (NE-31).
      /** @param {string} name @param {string|number} lines */
      unencodableAsk: (name, lines) => `${name} can't write some characters (lines ${lines}). Save in UTF-8?`,
      saveInUtf8: "Save in UTF-8",
      // Why: The owner ruled so (NE-32).
      slowEdit: "This file is 200 KB or larger. Showing and editing it may take time.",
      // Spec: INV-86 (2). Summary: edit mode shows a text over CONFIG.codeEdit.highlightMaxChars with no colors (kb: that limit / 1024).
      /** @param {number} kb */
      colorsOff: (kb) => `Colors are off while editing text over ${kb} KB.`,
      /** @param {string} ext */
      fileType: (ext) => `${ext} file`, // Why: The save dialog names the file type (NE-8), so the label is built from the extension.
      savedMarkdownUtf8: "Saved in UTF-8: .md files are always UTF-8.", // Why: The owner ruled so (NE-30).
      editorLabel: "Code editor", // Spec: INV-85.
      // Spec: INV-92.
      foldJsonOnly: "Folding works on JSON files.",
      foldInvalid: "This JSON can't be read, so it wasn't folded.",
      nothingToFold: "Nothing more to fold.",
      nothingToUnfold: "Nothing more to unfold.",
    },
    // Spec: INV-92.
    // Why: The owner ruled so (NE-13).
    // Summary: key is the fold modifier shown: Ctrl, or Option on Apple platforms.
    codeCommands: {
      title: "Commands",
      modifier: { apple: "Option", other: "Ctrl" },
      /** @param {string} key */
      fold: (key) => `Fold one level (${key}+Left)`,
      /** @param {string} key */
      unfold: (key) => `Unfold one level (${key}+Right)`,
    },
    copy: {
      failed: "Couldn't copy. Select the text and press Ctrl+C (Mac: Cmd+C).",
      blocked: "Your browser blocked copying. Select the text and press Ctrl+C (Mac: Cmd+C).",
    },
    // Summary: The texts of the AI prompt dialog (long press on [?]).
    prompt: {
      copied: "Copied!",
      body: PROMPT_BODY,
    },
    edit: {
      unsavedConfirm: "You have unsaved changes. Discard them?",
      // Spec: INV-111 (4): the save conflict modal (owner ruling JGQA F2 = a); its buttons are in index.html
      saveConflict: {
        changedTitle: "This file changed after you opened it",
        changedBody: "Another app or tab wrote this file after GRSMD read it. If you overwrite it, you lose those changes.",
        unreadableTitle: "GRSMD can't check this file",
        unreadableBody: "GRSMD can't read the file now, so it can't tell if another app changed it. If you overwrite it, you may lose changes.",
        /** @param {string} time */
        baselineTime: (time) => `File time when GRSMD read or saved it: ${time}`,
        /** @param {string} time */
        diskTime: (time) => `File time now: ${time}`,
        unknownTime: "unknown",
      },
      // Spec: INV-112: the file changed while the tab was away (owner ruling JGQA F6 = b)
      diskChanged: "This file changed on disk.",
      diskChangedReload: "Reload",
      /** @param {string} name */
      saved: (name) => `Saved: ${name}`,
      /** @param {string} name */
      downloadStarted: (name) => `Downloading: ${name}. It's still not saved.`,
      savingInProgress: "Still saving. Try again in a moment.",
      reloadFailed: "Couldn't reload the file.",
      reloadCanceled: "Reload stopped: the document changed.",
      saveFailed: "Couldn't save. Your changes are kept.",
      saveDenied: "Save not allowed. Your changes are kept.",
      saveNotFound: "Couldn't find the file. Use Save as.",
      saveActivationLost: "Save couldn't start. Press Save again.",
      // Spec: INV-108.
      // Why: The save dialog ended with AbortError (a cancel, or a save the browser did not write), so the toast offers a download.
      saveAborted: "Not saved.",
      saveAbortedDownload: "Download",
      editorRenderedFirst: "Updated from the top box. Try again.", // Spec: INV-45.
      blockSplitFailed: "You'll edit this document as one block.",
      emptyEditorConfirm:
        "The top box is empty.\nOK: make the document empty.\nCancel: put the document back in the top box.",
      plantumlPending: "PlantUML diagram (not sent)",
      plantumlRenderButton: "Render",
      hiddenLinkDefinition: "Hidden link address",
      hiddenHtml: "Hidden HTML",
      tableTab: "Markdown", // Summary: The label of a table block's tab (7.1).
      saveFileType: "Markdown",
      tableSourceTab: "Edit the table as Markdown",
      tableNotCellEditable: "Can't edit by cell. Opened as Markdown.",
      tableEditEnded: "No longer a table. Table editing ended.",
      noUrlInClipboard: "Couldn't find a copied link.", // Spec: INV-69.
      linkTargetChanged: "The text changed, so no link was added.", // Spec: INV-69.
      linkNotPastable: "You can't paste a link here.", // Spec: INV-69. Why: owner ruling F-R2.
      formatNotApplicable: "You can't use this format here.", // Spec: INV-71. Why: owner ruling Q-f.
      linkNotRemovable: "There's no link to remove here.", // Spec: INV-71. Why: as owner ruling Q-f.
      insertNotPossible: "Can't insert here. Try outside this block.", // Summary: The text shows when the block cannot take an insert.
      mathNotInsertable: "You can't insert math here.", // Spec: INV-52.
      gapInsert: "Insert a block here", // Spec: INV-73.
      /** @param {string} name */
      statusUnsaved: (name) => `${name} * unsaved`,
      /** @param {string} name */
      statusSaved: (name) => `${name} - saved`,
    },
    // Spec: INV-105.
    // Why: The owner ruled so (PL-19 to PL-21).
    // Why: With a path, the launcher opened the file, so [Save] puts its full path on the clipboard.
    // Why: In Download, the browser cannot write a chosen file (Firefox), so a save downloads it and asks where only when the browser is set to ask.
    saveButton: {
      /** @param {string} mod */
      title: (mod) => `Save (${mod}+S)`,
      /** @param {string} mod */
      titleWithPath: (mod) =>
        `Save (${mod}+S). The file's full path goes to the clipboard: in the save dialog, paste it as the file name with ${mod}+V.`,
      /** @param {string} mod */
      titleWithPathDownload: (mod) =>
        `Save (${mod}+S): downloads the file. Its full path goes to the clipboard: if the browser asks where to save, paste it as the file name with ${mod}+V.`,
    },
    // Spec: INV-74.
    // Why: owner ruling U1: the bar has icons only, so these are their tooltips and aria-labels.
    blockRange: {
      bar: "Selected blocks",
      delete: "Delete blocks (Delete)",
      /** @param {string} mod */
      cut: (mod) => `Cut blocks (${mod}+X)`,
      /** @param {string} mod */
      copy: (mod) => `Copy blocks (${mod}+C)`,
      copyFailed: "Couldn't copy the blocks.", // Summary: The toast shows when the clipboard refused the write.
      cutFailed: "Couldn't cut the blocks. Nothing was deleted.", // Summary: The toast shows that the cut deleted nothing.
    },
    // Spec: 5.15.3.
    // Summary: mod is the primary modifier shown ("Ctrl", or "Cmd" on Apple platforms).
    palette: {
      modifier: { apple: "Cmd", other: "Ctrl" }, // Spec: INV-14.
      root: "Edit palette",
      grip: "Move palette (double-click or long press: minimize / restore)", // Spec: INV-68.
      /** @param {string} mod */
      bold: (mod) => `Bold (${mod}+B)`,
      /** @param {string} mod */
      italic: (mod) => `Italic (${mod}+I)`,
      format: "Text format", // Summary: The label of the button and its popover.
      mermaid: "Insert Mermaid sample",
      /** @param {string} mod */
      save: (mod) => `Save (${mod}+S)`,
      /** @param {string} mod */
      saveAs: (mod) => `Save as (${mod}+Shift+S)`,
      insertTable: "Insert table",
      insertRow: "Insert row",
      rowDelete: "Delete row",
      insertColumn: "Insert column",
      columnDelete: "Delete column",
      tableOptions: "Align column", // Summary: The label of the button and its popover (R6).
      /** @param {string} mod */
      undo: (mod) => `Undo (${mod}+Z)`,
      /** @param {string} mod */
      redo: (mod) => `Redo (${mod}+Shift+Z)`, // Why: NE-2 gives the code editor's palette only.
      /** @param {string} mod */
      search: (mod) => `Find (${mod}+F)`, // Why: NE-2 gives the code editor's palette only.
      mermaidMenu: "Mermaid samples",
      flowchart: "Flowchart",
      sequence: "Sequence diagram",
      state: "State diagram",
      class: "Class diagram",
      colorRed: "Text color: Red",
      colorBlue: "Text color: Blue",
      colorGreen: "Text color: Green",
      colorNone: "Remove text color",
      linkPaste: "Paste copied link", // Why: Review R5 chose this label.
      linkRemove: "Remove link",
      alignLeft: "Align left",
      alignCenter: "Align center",
      alignRight: "Align right",
      alignNone: "Remove alignment", // Why: Review R6 decided this label, so it is fixed here.
      inlineMath: "Insert inline math: Euler's number (Napier's constant)", // Why: owner ruling 2026-10-25.
      mathBox: "Insert math boxes: Maxwell, Einstein, Schroedinger",
    },
  },
  // Summary: The smooth scroll physics parameters.
  scroll: {
    maxSpeed: 0.5,      // Summary: Pixels per millisecond.
    acceleration: 0.001, // Summary: Pixels per millisecond squared.
    friction: 0.5,       // Summary: The velocity multiplier per 60fps frame.
  },
  // Summary: The code view settings.
  codeView: {
    defaultTheme: "dark",
    keyHintDurationMs: 5000,
    toastDurationMs: 3000,
    reloadUnavailableMsg: "Reload works only in Chrome and Edge.",
    reloadNoFileMsg: "No file to reload. Drop a file first.",
    highlightWaitMs: 3000, // Spec: INV-81 (3).
    // Summary: The code view shall wait this long for highlight.js, then show the code plain.
  },
  // Spec: SC-27.
  codeEdit: {
    highlightPauseMs: 200, // Spec: INV-86.
    // Spec: INV-86, 5.19.12.
    // Why: A longer text is plain while editing; measured on 2026-10-29: the recolor when typing stops, measured back to back in WebKit, takes about 43 ms (JS) and 90 ms to the next frame at 48 KB, and at 96 KB it took 83 to 186 ms (JS), over 100 ms.
    highlightMaxChars: 48 * 1024,
    // Spec: INV-86 (b), 5.19.12.
    // Summary: BI-26: the lines an edit touched, up to this many characters in all, are colored in the key's own handler, and in longer lines the characters, line feeds too, go into their colored text (no highlight.js) and the pause colors them.
    typedColorMaxChars: 2 * 1024,
    // Spec: INV-86 (e).
    longLineChars: 256,
    lineChunkChars: 512, // Why: Chunks of this size give about 60 boxes in 30 KB, since one text node of 30 KB takes WebKit 885 ms a frame.
    chunkMarginXPx: 1500, // Why: Chunks this near the screen are already colored, so a scroll finds them colored.
    chunkMarginYPx: 200, // Why: A screen of 300-character lines then holds 924 ranges (measured), and more ranges slow WebKit, so the margin stays small.
    // Spec: INV-86 (e).
    // Why: charWidthStepPx is exact in 32-bit floats up to 1,048,576 px, so the sum loses nothing
    snapLineChars: 3000,
    charWidthStepPx: 1 / 16,
    // Spec: INV-86 (a), 5.19.12.
    // Why: WebKit takes time growing with the siblings to change one element (about 9 ms among 16,000), so the layer holds blocks, not one element a line.
    layerBlockLines: 64,
    // Spec: INV-86 (b).
    // Summary: A line inside one of these highlight.js scopes (open at its start) keeps that scope's color while typed, and inside any other span highlight.js colors it.
    textScopeClasses: ["hljs-comment", "hljs-string", "hljs-quote", "hljs-doctag", "hljs-regexp", "hljs-meta-string"],
    undoPauseMs: 1000, // Spec: INV-88.
    defaultIndent: "    ", // Spec: INV-87.
    sampleLines: 5, // Spec: INV-89.
    maxListedLines: 10, // Spec: INV-90.
    downloadMimeType: "application/octet-stream", // Spec: INV-90.
    slowEditBytes: 200 * 1024, // Why: The owner ruled so (NE-32).
  },
  // Spec: INV-113, INV-114. The spelling checker. Nothing is stored.
  spell: {
    maxListed: 500, // Spec: INV-113 (4). Kinds of suspect words in the window.
    maxSuggestions: 5, // Spec: INV-113 (6).
    squigglePauseMs: 500, // Spec: INV-114 (1). A typing pause before a block editor is checked.
  },
  // Spec: SC-22, SC-23, SC-24.
  edit: {
    paletteMarginPx: 16, // Spec: INV-32.
    paletteLongPressMs: 500, // Spec: INV-68.
    paletteDoubleTapMs: 500, // Spec: INV-68.
    // Why: A mouse uses the OS double-click time, so this is the maximum time between the presses of a touch / pen double tap on the grip.
    // Spec: INV-66.
    // Summary: Each text color holds a light and a dark hex value, and the light value is written in the source.
    textColors: {
      red: { light: "#CF222E", dark: "#F85149" },
      blue: { light: "#0550AE", dark: "#58A6FF" },
      green: { light: "#1A7F37", dark: "#3FB950" },
    },
    invisibleMarkMaxChars: 50000, // Spec: INV-70.
    invisibleMarkMaxMarks: 2000, // Spec: INV-70.
    caretLineMaxChars: 20000, // Spec: INV-84.
    linkSchemes: ["http:", "https:", "mailto:"], // Spec: INV-69, INV-72 (a).
    maxPastedUrlLength: 2048, // Spec: INV-69.
    defaultFileName: "untitled.md",
    // Spec: INV-79.
    // Why: The browser remembers its last folder by the save dialog's id, so the app stores nothing.
    savePickerId: "grsmd-markdown",
    saveAbortedToastMs: 10000, // Spec: INV-108.
    diskChangedToastMs: 10000, // Spec: INV-112 (6): the toast with [Reload] stays this long
    commitBudgetMs: 300, // Spec: INV-51.
    // Spec: INV-47.
    // Why: A longer body is not written into the visible #editor on every commit, undo or insert, because laying out 1 MB of textarea text takes ~0.5 s in Chrome.
    editorSyncMaxChars: 100000,
    diffMaxCells: 250000, // Spec: INV-42.
    titleUnsavedPrefix: "* ", // Spec: INV-50.
    undoMaxSteps: 30, // Spec: INV-48.
    gapHitPx: 6, // Spec: INV-73.
    blockRangeBarGapPx: 6, // Spec: INV-74.
    blockRangeBarMarginPx: 8, // Spec: INV-74.
    tableTemplate:
      "| Col1 | Col2 | Col3 |\n|---|---|---|\n|  |  |  |\n|  |  |  |\n|  |  |  |",
    tableLineBreak: "<br>", // Spec: INV-27.
    // Why: owner ruling 2026-10-25: the Text format gives inline math at the caret, and the three math boxes, each under its name, in one insert.
    inlineMathTemplate: String.raw`$e = \lim_{n \to \infty} \left(1 + \frac{1}{n}\right)^{n} = \sum_{k=0}^{\infty} \frac{1}{k!}$`,
    mathBoxesTemplate: [
      "Maxwell's Equations",
      "",
      "$$",
      String.raw`\begin{aligned}`,
      String.raw`\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\`,
      String.raw`\nabla \cdot \mathbf{B} &= 0 \\`,
      String.raw`\nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t} \\`,
      String.raw`\nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}`,
      String.raw`\end{aligned}`,
      "$$",
      "",
      "Einstein Field Equations and Christoffel Symbols",
      "",
      "$$",
      String.raw`\begin{aligned}`,
      String.raw`R_{\mu\nu} - \frac{1}{2} R \, g_{\mu\nu} + \Lambda g_{\mu\nu} &= \frac{8 \pi G}{c^{4}} T_{\mu\nu} \\`,
      String.raw`\Gamma^{\lambda}_{\mu\nu} &= \frac{1}{2} g^{\lambda\sigma} \left( \partial_{\mu} g_{\sigma\nu} + \partial_{\nu} g_{\sigma\mu} - \partial_{\sigma} g_{\mu\nu} \right)`,
      String.raw`\end{aligned}`,
      "$$",
      "",
      "Schroedinger Equation, Wavefunction Normalization, and Pauli Matrices",
      "",
      "$$",
      String.raw`\begin{aligned}`,
      String.raw`i\hbar \frac{\partial}{\partial t} \Psi(\mathbf{r}, t) &= \left[ -\frac{\hbar^{2}}{2m} \nabla^{2} + V(\mathbf{r}, t) \right] \Psi(\mathbf{r}, t) \\`,
      String.raw`\langle \Psi \mid \Psi \rangle &= \int \lvert \Psi \rvert^{2} \, d^{3}r = 1 \\`,
      String.raw`\sigma_x &= \begin{pmatrix} 0 & 1 \\ 1 & 0 \end{pmatrix}, \quad`,
      String.raw`\sigma_y = \begin{pmatrix} 0 & -i \\ i & 0 \end{pmatrix}, \quad`,
      String.raw`\sigma_z = \begin{pmatrix} 1 & 0 \\ 0 & -1 \end{pmatrix}`,
      String.raw`\end{aligned}`,
      "$$",
    ].join("\n"),
    mermaidSamples: {
      flowchart:
        "```mermaid\nflowchart TD\n    Start([Start]) -->|input| Check{Valid}\n    Check -->|yes| Process[Process_data]\n    Check -->|no| Error[Show_error]\n    Process -->|done| End([End])\n    Error -->|retry| Start\n```",
      sequence:
        "```mermaid\nsequenceDiagram\n    participant User\n    participant App\n    participant Server\n    User->>App: Click_button\n    App->>Server: Send_request\n    Server-->>App: Return_result\n    App-->>User: Show_result\n```",
      state:
        "```mermaid\nstateDiagram-v2\n    [*] --> Idle : start\n    Idle --> Running : run\n    Running --> Paused : pause\n    Paused --> Running : resume\n    Running --> Idle : stop\n    Idle --> [*] : exit\n```",
      class:
        "```mermaid\nclassDiagram\n    class Animal {\n        +String name\n        +move() void\n    }\n    class Dog {\n        +bark() void\n    }\n    class Owner {\n        +String name\n    }\n    Animal <|-- Dog : inherits\n    Owner \"1\" --> \"*\" Dog : owns\n```",
    },
  },
  keyHints: {
    markdown: "[I] Index; [F] Find; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down;",
    code:     "[I] Index; [F] Find; [P] Commands; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down; [Ctrl+Left][Ctrl+Right] Fold (JSON);",
    // Spec: INV-92.
    // Why: The owner ruled so (NE-23).
    // Why: On a Mac the fold keys are Option+Left / Right, so this Apple text names them.
    codeApple: "[I] Index; [F] Find; [P] Commands; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down; [Option+Left][Option+Right] Fold (JSON);",
  },
};

// Section: Constants

// Spec: INV-18, INV-102, 5.4.
// Summary: The list is generated from spec/data/file-types.json by tools/fileTypes.mjs.
export { FILE_TYPES };

/** Summary: Each file type by its match: an extension (lower case) or a whole file name. */
export const FILE_TYPE_BY_MATCH = new Map(FILE_TYPES.map((t) => [t.match, t]));

// Spec: FR-02, 5.3.
// Summary: A file type of no colors is not in the map.
export const EXT_TO_HLJS = Object.fromEntries(FILE_TYPES.filter((t) => t.hljs !== null).map((t) => [t.match, t.hljs]));

// Spec: CON-01.
// Summary: The receiver before the core uses it too (earlyInput.js).
export { FILE_SYSTEM_HANDLE_SUPPORTED } from "./earlyInput.js";
