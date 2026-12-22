import { FILE_TYPES } from "./fileTypes.ts";

// Summary: The prompt that [?] (long press) offers to copy shall hold the MCBSMD output rules, given to an AI chat as is.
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
    // Summary: The renderer shall detect the language of a block without one from its first highlightDetectChars characters, and leave a block longer than highlightMaxChars plain.
    highlightDetectChars: 3072,
    highlightMaxChars: 20480,
    waitingDiagramHeightPx: 400, // Spec: INV-132 (2).
  },
  // Spec: INV-122, INV-123, 5.13.1.
  nesting: {
    maxLevels: 200,
    // Why: marked reads an inner quote a second time when a line without its mark goes on it; at about 14 ns a character (Node, 2026-12-20) this many take about 0.2 s, and a mail of eight quote levels with 200 lines each needs 8.6 million.
    maxRereadChars: 10_000_000,
    maxRereadTimes: 16, // Summary: The value shall be how many times the length of the block's longest second reading is allowed on top, for a very long quote.
    // Why: Quotes of ten levels that fall line by line need about 240 times their longest second reading and of twelve about 790 (2026-12-20), and each level doubles it; so eleven levels stay as marked reads them, and many short quotes cannot add up.
    maxShortRereadTimes: 500,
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
  // Spec: INV-58.
  // Why: Edge takes Ctrl+Shift+S for its own screenshot, so the key never reaches the page there (owner ruling, 2026-12-21).
  // Summary: This shall be the one definition of the second key of Save as outside Apple platforms: the app listens for it, the tooltip shows its label, and a test holds the help and README to the same label.
  secondSaveAsKey: { key: "s", ctrlKey: true, altKey: true, shiftKey: false, label: "Ctrl+Alt+S" },
  // Spec: INV-11, INV-18, 5.4.
  fileDrop: {
    maxBytes: 5 * 1024 * 1024,
    messages: {
      tooLarge: "This file is too big. The limit is 5 MB.",
      readError: "Couldn't read this file.",
      binaryFile: "GRSMD can only open text files.", // Summary: The alert shall show when the decoded text holds U+0000 (INV-18).
      notAllowed: "GRSMD can't open this type of file. It opens only known text file types.", // Summary: The alert shall show when the file is not in FILE_TYPES (INV-18).
    },
  },
  // Summary: The object shall hold every text the user sees from JS, with contractions written with the ASCII apostrophe in toasts and confirms (R13, R15).
  messages: {
    plantuml: {
      // Spec: CON-04, INV-02.
      // Summary: window.confirm shall ask with the text before anything is sent.
      consent:
        "Is it OK to send your PlantUML diagram data to the official PlantUML server (www.plantuml.com)?",
      canceled: "PlantUML diagram (not sent)",
      encodingFailed: "Couldn't prepare this PlantUML diagram.",
      timeout: (seconds: number) => `The PlantUML server didn't answer in ${seconds} seconds.`,
      serverError: "Couldn't get the diagram from the PlantUML server.",
      diagramAlt: "PlantUML Diagram",
    },
    hiddenChars: {
      // Spec: INV-101.
      // Summary: The toast shall show at open and on Reload, once, when there is at least one run.
      // Why: Some places get no mark (diagram and math sources, link targets, HTML comments), so the text says only those in the text are marked (review L1).
      found: (count: number) =>
        count === 1
          ? "Hidden characters in 1 place. If it is in the text, it is marked in the view."
          : `Hidden characters in ${count} places. Those in the text are marked in the view.`,
    },
    externalImage: {
      // Spec: CON-12, INV-19.
      // Why: The question is one fixed sentence, so the hosts appear only on the placeholders.
      consent: "Is it OK to get images from other sites?",
      placeholder: (alt: string | undefined, hosts: string) =>
        `Image from another site${alt ? `: ${alt}` : ""} (${hosts}) - click to show`,
      placeholderTitle: "Click to show images from other sites (asks you first)",
    },
    diagram: {
      tooltip: "Ctrl+wheel: zoom | Double-click: reset | Drag: move",
      copySvg: "Copy SVG",
      copyPng: "Copy PNG",
      copied: "Copied!",
      copyFailed: "Failed",
      loading: "Loading diagram...", // Spec: INV-81.
      loadFailed: "The diagram library could not be loaded.",
      drawFailed: "This diagram could not be drawn.", // Spec: 5.28 (6).
    },
    index: {
      empty: "This document has no headings.",
      emptyCode: "Nothing to list in this file.", // Spec: INV-91.
    },
    // Summary: DocumentSearch shall show the count beside the query, and a toast.
    search: {
      count: (current: number, total: number | string) => (current > 0 ? `${current} / ${total}` : total),
      none: "No results",
      invalid: "Invalid pattern",
      stale: "Down: search again", // Spec: INV-80 (3).
      // Spec: INV-128.
      tooSlow: "Stopped: too slow",
      unavailable: "Regex not available",
      replaceStopped: "The pattern is too slow. Nothing was replaced.",
      replaced: (count: number) => `Replaced ${count}.`,
    },
    // Spec: INV-113 (4)(6)(7)(12).
    spell: {
      loading: "Loading dictionary...",
      failed: "The dictionary could not be loaded.",
      none: "No spelling problems found.",
      more: (shown: number) => `Showing the first ${shown} words.`,
      noSuggestions: "No suggestions",
      editOnly: "Press Edit to replace words.",
      ignore: "Ignore",
      count: (times: number) => `(${times})`, // Spec: INV-113 (4).
    },
    markdown: {
      parseError: (message: string) => `Couldn't read this Markdown: ${message}`, // Summary: The text shall show when marked threw.
    },
    // Spec: FS-16, 5.10.
    // Why: The text is centered, so the four steps are padded to the same length to keep their left edges aligned.
    startScreen:
      "Get started:\n\n" +
      "  1. Paste Markdown (Ctrl+V)  ->  Markdown Preview                     \n" +
      "  2. Drop a .md file          ->  Markdown Preview                     \n" +
      "  3. Drop a text/code file    ->  Code View  (known types: .py .js ...)\n" +
      "  4. Double-click a block     ->  Edit  (touch or pen: [Edit], tap)    ",
    fileInfo: {
      lines: (count: number | string) => `${count} lines`,
      size: (kb: number | string) => `${kb} KB`,
      updated: (when: string) => `Updated: ${when}`,
      // Spec: INV-89.
      encoding: (name: string, bom: boolean | undefined) => (bom ? `${name} BOM` : name),
      lineEndings: { "\r\n": "CRLF", "\n": "LF", "\r": "CR", keep: "Mixed (kept)" },
    },
    // Spec: SC-27, INV-89, INV-90.
    // Why: The fixed labels are in index.html, so they are not repeated here.
    codeEdit: {
      encodingNames: { "utf-8": "UTF-8", shift_jis: "Shift_JIS", "euc-jp": "EUC-JP", "utf-16le": "UTF-16LE", "utf-16be": "UTF-16BE" },
      bom: (has: boolean) => (has ? "BOM: yes" : "BOM: no"),
      lineEndingCounts: (counts: { crlf: number; lf: number; cr: number }) => `CRLF ${counts.crlf}, LF ${counts.lf}, CR ${counts.cr}`,
      saveQuestion: (name: string) => `This file is in ${name}. Save it in ${name} or in UTF-8?`,
      saveOriginal: (name: string) => `${name} (original)`,
      // Why: Only a lone surrogate gets this alert, because no UTF encoding can write it, and for other characters unencodableAsk offers UTF-8 (NE-31).
      unencodable: (name: string, lines: string | number) => `Not saved: ${name} can't write lines ${lines}. Change them.`,
      // Why: owner ruling NE-31: offer UTF-8 when the chosen encoding cannot write some characters.
      unencodableAsk: (name: string, lines: string | number) => `${name} can't write some characters (lines ${lines}). Save in UTF-8?`,
      saveInUtf8: "Save in UTF-8",
      // Why: owner ruling NE-32: a toast when edit mode starts on a file of CONFIG.codeEdit.slowEditBytes or more.
      slowEdit: "This file is 200 KB or larger. Showing and editing it may take time.",
      // Spec: INV-86 (2).
      // Summary: kb shall be CONFIG.codeEdit.highlightMaxChars / 1024.
      colorsOff: (kb: number) => `Colors are off while editing text over ${kb} KB.`,
      // Spec: INV-130 (5).
      colorsOffLongLine: "Colors are off while editing text with a very long line.",
      fileType: (ext: string) => `${ext} file`, // Why: The save dialog names the file type (NE-8), so the label is built from the extension.
      savedMarkdownUtf8: "Saved in UTF-8: .md files are always UTF-8.", // Why: The owner ruled so (NE-30).
      editorLabel: "Code editor", // Spec: INV-85.
      // Spec: INV-92.
      foldJsonOnly: "Folding works on JSON files.",
      foldInvalid: "This JSON can't be read, so it wasn't folded.",
      nothingToFold: "Nothing more to fold.",
      nothingToUnfold: "Nothing more to unfold.",
    },
    // Spec: INV-92.
    // Why: owner ruling NE-13: the code view has a command palette.
    // Summary: key shall be the fold modifier shown: Ctrl, or Option on Apple platforms.
    codeCommands: {
      title: "Commands",
      modifier: { apple: "Option", other: "Ctrl" },
      fold: (key: string) => `Fold one level (${key}+Left)`,
      unfold: (key: string) => `Unfold one level (${key}+Right)`,
    },
    copy: {
      failed: "Couldn't copy. Select the text and press Ctrl+C (Mac: Cmd+C).",
      blocked: "Your browser blocked copying. Select the text and press Ctrl+C (Mac: Cmd+C).",
    },
    // Summary: The AI prompt dialog (long press on [?]) shall show these texts.
    prompt: {
      copied: "Copied!",
      body: PROMPT_BODY,
    },
    edit: {
      unsavedConfirm: "You have unsaved changes. Discard them?",
      // Spec: INV-111 (4).
      // Why: owner ruling JGQA F2 = a.
      // Summary: index.html shall hold the labels of the modal's buttons.
      saveConflict: {
        changedTitle: "This file changed after you opened it",
        changedBody: "Another app or tab wrote this file after GRSMD read it. If you overwrite it, you lose those changes.",
        unreadableTitle: "GRSMD can't check this file",
        unreadableBody: "GRSMD can't read the file now, so it can't tell if another app changed it. If you overwrite it, you may lose changes.",
        baselineTime: (time: string) => `File time when GRSMD read or saved it: ${time}`,
        diskTime: (time: string) => `File time now: ${time}`,
        unknownTime: "unknown",
      },
      // Spec: INV-112.
      // Why: owner ruling JGQA F6 = b.
      diskChanged: "This file changed on disk.",
      diskChangedReload: "Reload",
      saved: (name: string) => `Saved: ${name}`,
      downloadStarted: (name: string) => `Downloading: ${name}. It's still not saved.`,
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
      drawFailed: "Couldn't show the change. Save the file.", // Spec: INV-121 (2).
      emptyEditorConfirm:
        "The top box is empty.\nOK: make the document empty.\nCancel: put the document back in the top box.",
      plantumlPending: "PlantUML diagram (not sent)",
      plantumlRenderButton: "Render",
      hiddenLinkDefinition: "Hidden link address",
      hiddenHtml: "Hidden HTML",
      tableTab: "Markdown",
      saveFileType: "Markdown",
      tableSourceTab: "Edit the table as Markdown",
      tableNotCellEditable: "Can't edit by cell. Opened as Markdown.",
      tableEditEnded: "No longer a table. Table editing ended.",
      noUrlInClipboard: "Couldn't find a copied link.", // Spec: INV-69.
      linkTargetChanged: "The text changed, so no link was added.", // Spec: INV-69.
      // Spec: INV-69.
      // Why: owner ruling F-R2.
      linkNotPastable: "You can't paste a link here.",
      // Spec: INV-71.
      // Why: owner ruling Q-f: in a huge block these buttons are on without checking, so the press tells why nothing changed.
      formatNotApplicable: "You can't use this format here.",
      linkNotRemovable: "There's no link to remove here.",
      insertNotPossible: "Can't insert here. Try outside this block.",
      mathNotInsertable: "You can't insert math here.", // Spec: INV-52.
      gapInsert: "Insert a block here", // Spec: INV-73.
      statusUnsaved: (name: string) => `${name} * unsaved`,
      statusSaved: (name: string) => `${name} - saved`,
    },
    // Spec: INV-105.
    // Why: The owner ruled so (PL-19 to PL-21).
    // Summary: The button shall show titleWithPath for a file the launcher opened, whose full path [Save] puts on the clipboard.
    // Why: titleWithPathDownload is for a browser that cannot write a chosen file (Firefox), where a save downloads it and asks where only when the browser is set to ask.
    saveButton: {
      title: (mod: string) => `Save (${mod}+S)`,
      titleWithPath: (mod: string) =>
        `Save (${mod}+S). The file's full path goes to the clipboard: in the save dialog, paste it as the file name with ${mod}+V.`,
      titleWithPathDownload: (mod: string) =>
        `Save (${mod}+S): downloads the file. Its full path goes to the clipboard: if the browser asks where to save, paste it as the file name with ${mod}+V.`,
    },
    // Spec: INV-124 (2).
    link: {
      notOpened: (name: string) => (name ? `GRSMD can't open ${name} from a link. Open ${name} in GRSMD directly.` : "GRSMD can't open this link. Open the file in GRSMD directly."),
    },
    // Spec: INV-74.
    // Why: coordinator ruling U1: the bar has icons only, so these are their tooltips and aria-labels.
    blockRange: {
      bar: "Selected blocks",
      delete: "Delete blocks (Delete)",
      cut: (mod: string) => `Cut blocks (${mod}+X)`,
      copy: (mod: string) => `Copy blocks (${mod}+C)`,
      copyFailed: "Couldn't copy the blocks.", // Summary: The toast shall show when the clipboard refused the write.
      cutFailed: "Couldn't cut the blocks. Nothing was deleted.", // Summary: The toast shall show when the clipboard refused the write, so the cut deleted nothing.
    },
    // Spec: 5.15.3.
    // Summary: mod shall be the primary modifier shown ("Ctrl", or "Cmd" on Apple platforms).
    palette: {
      modifier: { apple: "Cmd", other: "Ctrl" }, // Spec: INV-14.
      root: "Edit palette",
      grip: "Move palette (double-click or long press: minimize / restore)", // Spec: INV-68.
      bold: (mod: string) => `Bold (${mod}+B)`,
      italic: (mod: string) => `Italic (${mod}+I)`,
      format: "Text format", // Summary: The button and its popover shall share this label.
      mermaid: "Insert Mermaid sample",
      save: (mod: string) => `Save (${mod}+S)`,
      saveAs: (mod: string, secondKey: string | null) => `Save as (${mod}+Shift+S${secondKey ? ` or ${secondKey}` : ""})`,
      insertTable: "Insert table",
      insertRow: "Insert row",
      rowDelete: "Delete row",
      insertColumn: "Insert column",
      columnDelete: "Delete column",
      tableOptions: "Align column", // Summary: The button and its popover shall share this label (owner ruling R6).
      undo: (mod: string) => `Undo (${mod}+Z)`,
      redo: (mod: string) => `Redo (${mod}+Shift+Z)`, // Why: owner ruling NE-2: only the code editing palette shows it.
      search: (mod: string) => `Find (${mod}+F)`, // Why: owner ruling NE-2: only the code editing palette shows it.
      mermaidMenu: "Mermaid samples",
      flowchart: "Flowchart",
      sequence: "Sequence diagram",
      state: "State diagram",
      class: "Class diagram",
      colorRed: "Text color: Red",
      colorBlue: "Text color: Blue",
      colorGreen: "Text color: Green",
      colorNone: "Remove text color",
      linkPaste: "Paste copied link", // Why: owner ruling R5.
      linkRemove: "Remove link",
      alignLeft: "Align left",
      alignCenter: "Align center",
      alignRight: "Align right",
      alignNone: "Remove alignment", // Why: owner ruling R6.
      inlineMath: "Insert inline math: Euler's number (Napier's constant)", // Why: owner ruling 2026-10-25.
      mathBox: "Insert math boxes: Maxwell, Einstein, Schroedinger",
    },
  },
  scroll: {
    maxSpeed: 0.5,      // Summary: The value shall be in pixels per millisecond.
    acceleration: 0.001, // Summary: The value shall be in pixels per millisecond squared.
    friction: 0.5,       // Summary: The value shall multiply the velocity once per 60fps frame.
    reducedMotionStepPx: 40, // Spec: INV-119.
  },
  codeView: {
    defaultTheme: "dark",
    keyHintDurationMs: 5000,
    toastDurationMs: 3000,
    reloadUnavailableMsg: "Reload works only in Chrome and Edge.",
    reloadNoFileMsg: "No file to reload. Drop a file first.",
    highlightWaitMs: 3000, // Spec: INV-81 (3).
    // Spec: INV-127.
    backgroundColorChars: 20480, // Why: Up to this length the slowest language found takes about 2 s (measured 2026-12-20), and the limit is the one of a Markdown code block.
    colorWaitMs: 700, // Why: The text is to show within 1 s, and ordinary code of 200,000 characters has its colors in about 0.2 s (measured 2026-12-20).
    colorLimitMs: 10000, // Why: owner ruling JGQA KD1 = a.
    editingColorMaxMs: 1000, // Why: The editor colors the whole text on the page's own thread at each typing pause, so a slower text would stop the typing.
    colorTooSlowMsg: "Colors are off: coloring this file takes too long.",
    colorUnavailableMsg: "Colors are off: this browser can't color large files.",
    editingColorsOffMsg: "Colors are off while editing: coloring this file takes too long.",
  },
  // Spec: INV-128.
  search: {
    regexLimitMs: 2000, // Why: owner ruling JGQA KD6 = a.
  },
  // Spec: 11-j.
  background: {
    startLimitMs: 5000, // Why: A worker starts in well under 1 s, so one silent for this long was refused without an error.
  },
  // Spec: SC-27.
  codeEdit: {
    highlightPauseMs: 200, // Spec: INV-86.
    // Spec: INV-86, 5.19.12.
    // Why: A longer text is plain while editing; measured on 2026-10-29: the recolor when typing stops, measured back to back in WebKit, takes about 43 ms (JS) and 90 ms to the next frame at 48 KB, and at 96 KB it took 83 to 186 ms (JS), over 100 ms.
    highlightMaxChars: 48 * 1024,
    // Spec: INV-86 (b), 5.19.12.
    // Why: owner ruling BI-26: typed characters never show without a color.
    // Summary: The key's own handler shall color the lines an edit touched again only up to this many characters in all.
    typedColorMaxChars: 2 * 1024,
    // Spec: INV-86 (e).
    longLineChars: 256,
    lineChunkChars: 512, // Why: One text node of 30 KB takes WebKit 885 ms a frame, so a long line is split, and this size gives about 60 boxes in 30 KB.
    chunkMarginXPx: 1500, // Why: Chunks this near the screen are already colored, so a scroll finds them colored.
    chunkMarginYPx: 200, // Why: A screen of 300-character lines then holds 924 ranges (measured), and more ranges slow WebKit, so the margin stays small.
    // Spec: INV-86 (e).
    // Why: charWidthStepPx is exact in 32-bit floats up to 1,048,576 px, so the sum loses nothing
    snapLineChars: 3000,
    charWidthStepPx: 1 / 16,
    // Spec: INV-130, 5.19.12.
    // Summary: The colors shall go when a character shown stands off the caret by more than this share of a half-width character.
    // Why: A smaller gap is hardly seen, and colors that go while editing disturb more.
    standOffLimitChars: 0.5,
    // Summary: The colors shall come back at this share of the limit or less.
    // Why: A key at the limit does not turn them on and off; the gap is read in whole px, so a share near 1 would leave no px between the two limits.
    standOffReturnShare: 0.5,
    standOffPlaces: 4, // Why: Each place lays out the line up to it once more, and 4 find every gap measured (spec 5.19.12).
    // Spec: INV-86 (a), 5.19.12.
    // Why: WebKit takes time growing with the siblings to change one element (about 9 ms among 16,000), so the layer holds blocks, not one element a line.
    layerBlockLines: 64,
    // Spec: INV-86 (b).
    // Summary: A line inside one of these highlight.js scopes (open at its start) shall keep that scope's color while typed, and inside any other span highlight.js colors it.
    textScopeClasses: ["hljs-comment", "hljs-string", "hljs-quote", "hljs-doctag", "hljs-regexp", "hljs-meta-string"],
    undoPauseMs: 1000, // Spec: INV-88.
    defaultIndent: "    ", // Spec: INV-87.
    sampleLines: 5, // Spec: INV-89.
    maxListedLines: 10, // Spec: INV-90.
    downloadMimeType: "application/octet-stream", // Spec: INV-90.
    slowEditBytes: 200 * 1024, // Why: The owner ruled so (NE-32).
  },
  // Spec: INV-113, INV-114.
  spell: {
    maxListed: 500, // Spec: INV-113 (4).
    maxSuggestions: 5, // Spec: INV-113 (6).
    squigglePauseMs: 500, // Spec: INV-114 (1).
  },
  // Spec: SC-22, SC-23, SC-24.
  edit: {
    paletteMarginPx: 16, // Spec: INV-32.
    paletteLongPressMs: 500, // Spec: INV-68.
    // Spec: INV-68.
    // Summary: The value shall be the longest time between the presses of a touch / pen double tap on the grip (a mouse uses the OS double-click time).
    paletteDoubleTapMs: 500,
    // Spec: INV-66.
    // Summary: Each text color shall hold a light and a dark hex value, and the light value is written in the source.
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
    diskChangedToastMs: 10000, // Spec: INV-112 (6).
    // Spec: INV-51.
    // Summary: Only the performance tests shall read this target.
    commitBudgetMs: 300,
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
// Summary: tools/fileTypes.mjs shall generate the list from spec/data/file-types.json.
export { FILE_TYPES };

/** Summary: The map shall give each file type by its match: an extension (lower case) or a whole file name. */
export const FILE_TYPE_BY_MATCH = new Map(FILE_TYPES.map((t) => [t.match, t]));

// Spec: 5.3.
// Summary: The map shall leave out a file type of no colors.
export const EXT_TO_HLJS = Object.fromEntries(FILE_TYPES.filter((t) => t.hljs !== null).map((t) => [t.match, t.hljs]));

// Spec: CON-01.
// Summary: The receiver before the core shall use it too (earlyInput.ts).
export { FILE_SYSTEM_HANDLE_SUPPORTED } from "./earlyInput.ts";
