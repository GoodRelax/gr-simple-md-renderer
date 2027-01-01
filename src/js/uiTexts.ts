// Generated. Do not edit.
// From spec/data/ui-texts.json by tools/uiTexts.mjs (spec 5.2.1, CON-18).
//
// The names and texts of the screen that the code shows. config.ts puts
// them into CONFIG, and the other code reads them there.

export const UI_TEXTS = {
  messages: {
    codeCommands: {
      title: "Commands", // TXT-9, INV-92
      modifier: {
        apple: "Option", // TXT-141, INV-92
        other: "Ctrl", // TXT-142, INV-92
      },
      fold: (key: string) => `Fold one level (${key}+Left)`, // TXT-143, INV-92
      unfold: (key: string) => `Unfold one level (${key}+Right)`, // TXT-144, INV-92
    },
    edit: {
      diskChangedReload: "Reload", // TXT-12, SC-07, INV-112
      unsavedConfirm: "You have unsaved changes. Discard them?", // TXT-149, FS-20
      saveConflict: {
        changedTitle: "This file changed after you opened it", // TXT-150, INV-111
        changedBody: "Another app or tab wrote this file after GRSMD read it. If you overwrite it, you lose those changes.", // TXT-151, INV-111
        unreadableTitle: "File check failed", // TXT-152, INV-111
        unreadableBody: "Reading the file failed. Another app may have changed it. If you overwrite it, you may lose changes.", // TXT-153, INV-111
        baselineTime: (time: string) => `File time when GRSMD read or saved it: ${time}`, // TXT-154, INV-111
        diskTime: (time: string) => `File time now: ${time}`, // TXT-155, INV-111
        unknownTime: "unknown", // TXT-156, INV-111, INV-89
      },
      diskChanged: "This file changed on disk.", // TXT-157, INV-112
      saved: (name: string) => `Saved: ${name}`, // TXT-158, SC-24
      downloadStarted: (name: string) => `Downloading: ${name}. It's still not saved.`, // TXT-159, SC-24
      savingInProgress: "Still saving. Try again in a moment.", // TXT-160, INV-54
      reloadFailed: "Reload failed.", // TXT-161, FS-04
      reloadCanceled: "Reload stopped: the document changed.", // TXT-162, FS-04
      saveFailed: "Save failed. Your changes are safe.", // TXT-163, FS-19
      saveDenied: "Save failed. Writing to this file was blocked. Your changes are safe.", // TXT-164, FS-19
      saveNotFound: "Save failed. The file is gone. Use Save as.", // TXT-165, FS-19
      saveActivationLost: "Starting the save failed. Press Save again.", // TXT-166, FS-19
      saveAborted: "Not saved.", // TXT-167, INV-108
      saveAbortedDownload: "Download", // TXT-168, INV-108
      editorRenderedFirst: "Updated from the top box. Try again.", // TXT-169, INV-45
      blockSplitFailed: "You'll edit this document as one block.", // TXT-170, 5.14.2
      drawFailed: "Displaying the change failed. Save the file.", // TXT-171, INV-121
      emptyEditorConfirm: "The top box is empty.\nOK: make the document empty.\nCancel: put the document back in the top box.", // TXT-172, INV-45
      plantumlPending: "PlantUML diagram (not sent)", // TXT-173, INV-03
      plantumlRenderButton: "Render", // TXT-174, INV-03
      hiddenLinkDefinition: "Hidden link address", // TXT-175, INV-41
      hiddenHtml: "Hidden HTML", // TXT-176, INV-41
      tableTab: "Markdown", // TXT-177, INV-62
      saveFileType: "Markdown", // TXT-178, SC-24
      tableSourceTab: "Edit the table as Markdown", // TXT-179, INV-62
      tableNotCellEditable: "Can't edit by cell. Opened as Markdown.", // TXT-180, INV-62
      tableEditEnded: "No longer a table. Table editing ended.", // TXT-181, INV-62
      noUrlInClipboard: "Pasting a link failed. Copy a link first.", // TXT-182, INV-69
      linkTargetChanged: "The text changed, so no link was added.", // TXT-183, INV-69
      linkNotPastable: "You can't paste a link here.", // TXT-184, INV-69
      formatNotApplicable: "You can't use this format here.", // TXT-185, INV-71
      linkNotRemovable: "There's no link to remove here.", // TXT-186, INV-71
      insertNotPossible: "Can't insert here. Try outside this block.", // TXT-187, INV-52
      mathNotInsertable: "You can't insert math here.", // TXT-188, INV-52
      gapInsert: "Insert a block here", // TXT-189, INV-73
      statusUnsaved: (name: string) => `${name} * unsaved`, // TXT-190, 5.15.1
      statusSaved: (name: string) => `${name} - saved`, // TXT-191, 5.15.1
      statusNoFile: (name: string) => `${name} - not saved`, // TXT-252, 5.15.1, INV-50
      pasteFailed: "Opening the pasted text failed.", // TXT-253, INV-55
      showFailed: "Displaying the document failed. Your text is safe.", // TXT-254, INV-55
      startEditFailed: "Starting editing failed.", // TXT-255, INV-55
      applyFailed: "Applying your edit failed. Your text is safe.", // TXT-248, INV-134
      pdfFailed: "PDF creation failed.", // TXT-256, INV-116
      lossyWrite: "Reading some characters of this file failed. Saving replaces them for good. Save anyway?", // TXT-251, INV-89
      directSavingStoppedPick: "Direct saving stopped. Your changes are safe. Save will ask where to save.", // TXT-292, INV-150, FS-47
      directSavingStoppedDownload: "Direct saving stopped. Your changes are safe. Save will download the file.", // TXT-293, INV-150, FS-47
      saveKeptIn: (name: string) => `Save failed. Your document is now in ${name}, in the same folder.`, // TXT-294, INV-150, FS-47
    },
    plantuml: {
      consent: "Is it OK to send your PlantUML diagram data to the official PlantUML server (www.plantuml.com)?", // TXT-73, CON-04, INV-02
      canceled: "PlantUML diagram (not sent)", // TXT-74, INV-02
      encodingFailed: "Preparing this PlantUML diagram failed.", // TXT-75, FS-02
      timeout: (seconds: number) => `The PlantUML request timed out after ${seconds} seconds.`, // TXT-76, FS-02
      serverError: "Getting the diagram from the PlantUML server failed.", // TXT-77, FS-02
      diagramAlt: "PlantUML Diagram", // TXT-78, FS-02
    },
    hiddenChars: {
      found: (count: number) => (count === 1 ? "Hidden characters in 1 place. If it is in the text, it is marked in the view." : `Hidden characters in ${count} places. Those in the text are marked in the view.`), // TXT-79, INV-101
    },
    externalImage: {
      consent: "Is it OK to get images from other sites?", // TXT-80, CON-12, INV-19
      placeholder: (alt: string, hosts: string) => (alt ? `Image from another site: ${alt} (${hosts}) - click to show` : `Image from another site (${hosts}) - click to show`), // TXT-81, INV-19
      placeholderTitle: "Click to show images from other sites (asks you first)", // TXT-82, INV-19
    },
    otherFolderImage: {
      consent: "Is it OK to show images from other folders?", // TXT-258, CON-12, INV-143
      placeholder: (alt: string, folders: string) => (alt ? `Image from another folder: ${alt} (${folders}) - click to show` : `Image from another folder (${folders}) - click to show`), // TXT-259, INV-143
      placeholderTitle: "Click to show images from other folders (asks you first)", // TXT-260, INV-143
    },
    print: {
      pageBreak: "Page break", // TXT-261, INV-107
    },
    diagram: {
      tooltip: "Ctrl+wheel: zoom | Double-click: reset | Drag: move", // TXT-83, FS-09
      copySvg: "Copy SVG", // TXT-84, FS-09
      copyPng: "Copy PNG", // TXT-85, FS-09
      copied: "Copied!", // TXT-86, FS-09
      copyFailed: "Copy failed", // TXT-87, FS-09
      loading: "Loading diagram...", // TXT-88, INV-81, INV-132
      loadFailed: "Loading the diagram library failed.", // TXT-89, INV-81
      drawFailed: "Drawing this diagram failed.", // TXT-90, 5.28
    },
    index: {
      empty: "This document has no headings.", // TXT-91, INV-77
      emptyCode: "Nothing to list in this file.", // TXT-92, INV-91
      previousHeading: "Previous heading", // TXT-272, INV-144
      nextHeading: "Next heading", // TXT-273, INV-144
      previousTitle: "Previous heading (PgUp)", // TXT-274, INV-144
      nextTitle: "Next heading (PgDn)", // TXT-275, INV-144
      top: "(Top)", // TXT-278, INV-144
      topOfDocument: "Top of document", // TXT-304, INV-144
      bottomOfDocument: "Bottom of document", // TXT-305, INV-144
    },
    find: {
      count: (current: number, total: number | string) => (current > 0 ? `${current} / ${total}` : `${total}`), // TXT-93, INV-80
      none: "No results", // TXT-94, INV-80
      invalid: "Invalid pattern", // TXT-95, INV-80
      stale: "Down: search again", // TXT-96, INV-80
      tooSlow: "Stopped: too slow", // TXT-97, INV-128
      unavailable: "Regex not available", // TXT-98, INV-128
      replaceStopped: "The pattern is too slow. Nothing was replaced.", // TXT-99, INV-128
      replaced: (count: number) => `Replaced ${count}.`, // TXT-100, INV-80
    },
    spell: {
      loading: "Loading dictionary...", // TXT-101, INV-113
      failed: "Loading the dictionary failed.", // TXT-102, INV-113
      none: "No spelling problems found.", // TXT-103, INV-113
      more: (shown: number) => `Showing the first ${shown} words.`, // TXT-104, INV-113
      noSuggestions: "No suggestions", // TXT-105, INV-113
      editOnly: "Press Edit to replace words.", // TXT-106, INV-113
      ignore: "Ignore", // TXT-107, INV-113
      count: (times: number) => `(${times})`, // TXT-108, INV-113
    },
    markdown: {
      parseError: (message: string) => `Reading this Markdown failed: ${message}`, // TXT-109, FS-01
    },
    startScreen: "Get started:\n\n  1. Paste Markdown (Ctrl+V)  ->  Markdown Preview                     \n  2. Drop a .md file          ->  Markdown Preview                     \n  3. Drop a text/code file    ->  Code View  (known types: .py .js ...)\n  4. Double-click a block     ->  Edit  (touch or pen: [Edit], tap)    ", // TXT-110, FS-16, 5.10
    fileInfo: {
      lines: (count: number | string) => `${count} lines`, // TXT-111, SC-06
      size: (kb: number | string) => `${kb} KB`, // TXT-112, SC-06
      updated: (when: string) => `Updated: ${when}`, // TXT-113, SC-06
      encoding: (name: string, bom: boolean) => (bom ? `${name} BOM` : `${name}`), // TXT-114, INV-89
      lineEndings: {
        "\r\n": "CRLF", // TXT-115, INV-89
        "\n": "LF", // TXT-116, INV-89
        "\r": "CR", // TXT-117, INV-89
        keep: "Mixed (kept)", // TXT-118, INV-89
      },
    },
    codeEdit: {
      encodingNames: {
        "utf-8": "UTF-8", // TXT-119, INV-89, INV-90
        shift_jis: "Shift_JIS", // TXT-120, INV-89, INV-90
        "euc-jp": "EUC-JP", // TXT-121, INV-89, INV-90
        "windows-1252": "Windows-1252", // TXT-257, INV-89, INV-90
        "utf-16le": "UTF-16LE", // TXT-122, INV-89, INV-90
        "utf-16be": "UTF-16BE", // TXT-123, INV-89, INV-90
      },
      bom: (has: boolean) => (has ? "BOM: yes" : "BOM: no"), // TXT-124, INV-89
      lineEndingCounts: (counts: { crlf: number; lf: number; cr: number }) => `CRLF ${counts.crlf}, LF ${counts.lf}, CR ${counts.cr}`, // TXT-125, INV-89
      saveQuestion: (name: string) => `This file is in ${name}. Save it in ${name} or in UTF-8?`, // TXT-126, INV-90
      saveOriginal: (name: string) => `${name} (original)`, // TXT-127, INV-90
      unencodable: (name: string, lines: string | number) => `Not saved: ${name} can't write lines ${lines}. Change them.`, // TXT-128, INV-90
      unencodableAsk: (name: string, lines: string | number) => `${name} can't write some characters (lines ${lines}). Save in UTF-8?`, // TXT-129, INV-90
      saveInUtf8: "Save in UTF-8", // TXT-130, INV-90
      slowEdit: "This file is 200 KB or larger. Showing and editing it may take time.", // TXT-131, INV-85
      colorsOff: (kb: number) => `Colors are off while editing text over ${kb} KB.`, // TXT-132, INV-86
      colorsOffLongLine: "Colors are off while editing text with a very long line.", // TXT-133, INV-130
      jsonColorsOff: (limit: string) => `Colors are off while editing JSON over ${limit}.`, // TXT-265, INV-148
      checkingAlignment: "Checking text alignment...", // TXT-266, INV-148
      fileType: (ext: string) => `${ext} file`, // TXT-134, INV-90
      savedMarkdownUtf8: "Saved in UTF-8: .md files are always UTF-8.", // TXT-135, INV-89, INV-90
      editorLabel: "Code editor", // TXT-136, INV-85
      foldJsonOnly: "Folding works on JSON files.", // TXT-137, INV-92
      foldInvalid: "Folding failed. This JSON has an error.", // TXT-138, INV-92
      nothingToFold: "Nothing more to fold.", // TXT-139, INV-92
      nothingToUnfold: "Nothing more to unfold.", // TXT-140, INV-92
    },
    copy: {
      failed: "Copy failed. Select the text and press Ctrl+C (Mac: Cmd+C).", // TXT-145, FS-11
      blocked: "Your browser blocked copying. Select the text and press Ctrl+C (Mac: Cmd+C).", // TXT-146, FS-11
    },
    prompt: {
      copied: "Copied!", // TXT-147, FS-11
      body: "\n## Output Format\n\n- Output the entire content **as a single Markdown code block** so it can be copied in one go.\n- **Enclose the entire Markdown with six backticks ` `````` ` at the beginning and end.** Specify its language as markdown.\n- **Write the six backticks only as the first line and the last line of the answer. Never write them inside.**\n- Write nothing before or after this code block.\n- **Never output speculation or fabrications.** When you cannot confirm a fact, write `Needs checking:` and what is missing.\n- This method is called **MCBSMD** (Multiple Code Blocks in a Single Markdown)\n\n### Code and Diagram Block Rules\n\n- Use Mermaid for every diagram that Mermaid can draw. Use PlantUML only for a diagram type that Mermaid does not have.\n- Any diagrams or software code inside the Markdown must each be enclosed in their own code blocks using triple backticks ` ``` `.\n- Each code block must specify a language or file type (e.g., ` ```python ` or ` ```mermaid `).\n- Put a title before each code or diagram block. The title names what the block shows.\n  (e.g., `**System Architecture:**`, `**Login Flow:**`)\n- Always follow the structure below for every code or diagram block:\n\n  > **title:**\n  >\n  > ```language\n  > (code or diagram content here without truncation or abbreviation)\n  > ```\n  >\n  > Write the explanation for the code block here, immediately after the block, following a blank line.\n\n- Do not write explanations inside the code blocks.\n- In diagram labels and node text, use only letters, digits, and underscores (`_`), without spaces. When the document is not in English, use the letters of its language. Do not put these symbols into that text: `\\`, `/`, `|`, `<`, `>`, `{`, `}`. The only exceptions are the line breaks `<br/>` (Mermaid) and `\\n` (PlantUML).\n- Output all diagram content without omission. Never use `...` or any shorthand.\n\n### Diagram Label and Notation Rules\n\n- All arrows and relationship lines in diagrams MUST have labels. Follow these notation rules:\n  1. Mermaid `flowchart` and `graph`: place the label inside the arrow using pipes (e.g., `A -->|Label| B`)\n  2. Other Mermaid diagrams / All PlantUML: place the label after the arrow using a colon (e.g., `A --> B : Label`)\n- For line breaks in labels or node text:\n  1. Mermaid: use `<br/>` inside a quoted string (e.g., `A -->|\"Line1<br/>Line2\"| B`, `A[\"Line1<br/>Line2\"]`)\n  2. PlantUML: use `\\n` (e.g., `A -> B : Line1\\nLine2`)\n\n### Math Rules\n\n- Write all mathematical formulas in LaTeX that KaTeX supports.\n  1. Inline math: always use single dollar signs. Place a space before the opening `$`\n     and a space after the closing `$`\n     (e.g., `The function is $y = x + 1$ here.`)\n  2. Block equations: always place `$$` on its own line, above and below the formula.\n     Put one empty line before the first `$$` line and one empty line after the last `$$` line.\n     Example:\n     > The formula is:\n     >\n     > $$\n     > E = mc^2\n     > $$\n     >\n     > Here $E$ is the energy.\n", // TXT-148, FS-11
    },
    save: {
      fullPathLinks: (count: number, path: string) => (count === 1 ? `This file has 1 link with a full path (for example ${path}). A full path can contain your user name or user ID.` : `This file has ${count} links with a full path (for example ${path}). A full path can contain your user name or user ID.`), // TXT-262, INV-147
    },
    saveButton: {
      title: (mod: string) => `Save (${mod}+S)`, // TXT-192, INV-105
      titleWithPath: (mod: string) => `Save (${mod}+S). The file's full path goes to the clipboard: in the save dialog, paste it as the file name with ${mod}+V.`, // TXT-193, INV-105
      titleWithPathDownload: (mod: string) => `Save (${mod}+S): downloads the file. Its full path goes to the clipboard: if the browser asks where to save, paste it as the file name with ${mod}+V.`, // TXT-194, INV-105
    },
    link: {
      notOpened: (name: string) => (name ? `GRSMD can't open ${name} from a link. Open ${name} in GRSMD directly.` : "GRSMD can't open this link. Open the file in GRSMD directly."), // TXT-195, INV-124
    },
    blockRange: {
      bar: "Selected blocks", // TXT-196, INV-74
      delete: "Delete blocks (Delete)", // TXT-197, INV-74
      cut: (mod: string) => `Cut blocks (${mod}+X)`, // TXT-198, INV-74
      copy: (mod: string) => `Copy blocks (${mod}+C)`, // TXT-199, INV-74
      copyFailed: "Copying the blocks failed.", // TXT-200, INV-74
      cutFailed: "Cutting the blocks failed. Your blocks are safe.", // TXT-201, INV-74
    },
    palette: {
      modifier: {
        apple: "Cmd", // TXT-202, INV-14
        other: "Ctrl", // TXT-203, INV-14
      },
      root: "Edit palette", // TXT-204, 5.15.3
      grip: "Move palette (double-click or long press: minimize / restore)", // TXT-205, INV-68
      bold: (mod: string) => `Bold (${mod}+B)`, // TXT-206, 5.15.3
      italic: (mod: string) => `Italic (${mod}+I)`, // TXT-207, 5.15.3
      format: "Text format", // TXT-208, 5.15.3
      mermaid: "Insert Mermaid sample", // TXT-209, 5.15.3
      save: (mod: string) => `Save (${mod}+S)`, // TXT-210, 5.15.3
      saveAs: (mod: string, secondKey: string | null) => (secondKey ? `Save as (${mod}+Shift+S or ${secondKey})` : `Save as (${mod}+Shift+S)`), // TXT-211, INV-58
      insertTable: "Insert table", // TXT-212, 5.15.3
      insertRow: "Insert row", // TXT-213, 5.15.3
      rowDelete: "Delete row", // TXT-214, 5.15.3
      insertColumn: "Insert column", // TXT-215, 5.15.3
      columnDelete: "Delete column", // TXT-216, 5.15.3
      tableOptions: "Align column", // TXT-217, 5.15.3
      table: "Table", // TXT-263, INV-145, 5.15.3
      deleteBlock: (mod: string) => `Delete block (${mod}+D)`, // TXT-264, INV-146, 5.15.3
      undo: (mod: string) => `Undo (${mod}+Z)`, // TXT-218, 5.15.3
      redo: (mod: string) => `Redo (${mod}+Shift+Z)`, // TXT-219, 5.15.3
      find: (mod: string) => `Find (${mod}+F)`, // TXT-220, 5.15.3
      mermaidMenu: "Mermaid samples", // TXT-221, 5.15.3
      flowchart: "Flowchart", // TXT-222, 5.15.3
      sequence: "Sequence diagram", // TXT-223, 5.15.3
      state: "State diagram", // TXT-224, 5.15.3
      class: "Class diagram", // TXT-225, 5.15.3
      colorRed: "Text color: Red", // TXT-226, 5.15.3
      colorBlue: "Text color: Blue", // TXT-227, 5.15.3
      colorGreen: "Text color: Green", // TXT-228, 5.15.3
      colorNone: "Remove text color", // TXT-229, 5.15.3
      linkPaste: "Paste copied link", // TXT-230, INV-69
      linkRemove: "Remove link", // TXT-231, INV-69
      alignLeft: "Align left", // TXT-232, 5.15.3
      alignCenter: "Align center", // TXT-233, 5.15.3
      alignRight: "Align right", // TXT-234, 5.15.3
      alignNone: "Remove alignment", // TXT-235, 5.15.3
      inlineMath: "Insert inline math: Euler's number (Napier's constant)", // TXT-237, 5.15.3
      mathBox: "Insert math boxes: Maxwell, Einstein, Schroedinger", // TXT-239, 5.15.3
      saveAsMenu: "Save as", // TXT-240, INV-116
      markdownFile: ".md", // TXT-241, INV-116
      pdfFile: ".pdf", // TXT-242, INV-116
      paperMenu: "PDF paper", // TXT-243, INV-116
      a4Portrait: "A4 portrait", // TXT-244, INV-116
      a4Landscape: "A4 landscape", // TXT-245, INV-116
      a3Portrait: "A3 portrait", // TXT-246, INV-116
      a3Landscape: "A3 landscape", // TXT-247, INV-116
    },
    math: {
      tooLarge: "This formula has too many parts to draw. Split it into smaller formulas.", // TXT-249, INV-138
      tooDeep: "This formula is nested too deeply to draw. Split it into smaller formulas.", // TXT-250, INV-138
    },
    linkedDocuments: {
      opening: "Opening...", // TXT-280, INV-149, 5.32
      outsideFolder: (name: string) => `${name} is outside the folder you chose. Choose a higher folder and open it?`, // TXT-281, INV-149, 5.32
      wrongFolder: "This folder doesn't contain the file you opened. Choose its folder and try again.", // TXT-282, INV-149, 5.32
      noFolderAccess: "Folder access couldn't be shared. Choose a folder when you open the next link.", // TXT-283, INV-149, 5.32
      rootPath: (name: string) => `Use a relative path such as ./${name}.`, // TXT-284, INV-149, 5.32
      copyFailed: "GRSMD couldn't copy the folder path. Choose the document's folder manually.", // TXT-285, INV-149, 5.32
      unsupportedType: "GRSMD can only open .md and .markdown files from links.", // TXT-286, INV-149, 5.32
      notFound: (name: string) => `GRSMD can't find ${name}.`, // TXT-287, INV-149, 5.32
      noFolderSelected: "No folder was selected.", // TXT-288, INV-149, 5.32
      cannotRead: (name: string) => `GRSMD can't read ${name}.`, // TXT-289, INV-149, 5.32
      noNewTab: "GRSMD couldn't open a new tab. Allow pop-ups and try again.", // TXT-290, INV-149, 5.32
      noOriginal: "GRSMD can't find the original GRSMD.html.", // TXT-291, INV-149, 5.32
    },
    picturePaste: {
      openBlock: "Open a Markdown block to paste a picture.", // TXT-295, INV-151
      wrongFormat: "Please paste a PNG picture.", // TXT-296, INV-151
      multiple: "Paste one picture at a time.", // TXT-297, INV-151
      busy: "A picture is being added.", // TXT-298, INV-151
      tooLarge: "This picture is too large. Try a smaller one.", // TXT-299, INV-151
      fileTooLarge: "This picture would make the file larger than 5 MB.", // TXT-300, INV-151
      targetChanged: "The text changed. Please paste the picture again.", // TXT-301, INV-151
      invalidPlace: "You can't add a picture here.", // TXT-302, INV-151
      unreadable: "Could not read the picture.", // TXT-303, INV-151
    },
  },
  fileDrop: {
    messages: {
      tooLarge: "This file is too big. The limit is 5 MB.", // TXT-59, INV-11
      readError: "Reading the file failed.", // TXT-60, INV-11
      binaryFile: "GRSMD can only open text files.", // TXT-61, INV-18
      notAllowed: "GRSMD can't open this type of file. It opens only known text file types.", // TXT-62, INV-18
    },
  },
  codeView: {
    reloadUnavailableMsg: "Reload needs access to the file.", // TXT-63, SC-07
    reloadNoFileMsg: "No file to reload. Drop a file first.", // TXT-64, FS-04
    colorTooSlowMsg: "Colors are off: coloring this file takes too long.", // TXT-65, INV-127
    colorUnavailableMsg: "Colors are off: this browser can't color large files.", // TXT-66, INV-127
    editingColorsOffMsg: "Colors are off while editing: coloring this file takes too long.", // TXT-67, INV-127
  },
  edit: {
    defaultFileName: "untitled.md", // TXT-68, SC-24
    titleUnsavedPrefix: "* ", // TXT-69, INV-50
  },
  keyHints: {
    markdown: "[I] Index; [F] Find; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down;", // TXT-70, 5.11
    code: "[I] Index; [F] Find; [P] Commands; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down; [Ctrl+Left][Ctrl+Right] Fold (JSON);", // TXT-71, 5.11, INV-92
    codeApple: "[I] Index; [F] Find; [P] Commands; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down; [Option+Left][Option+Right] Fold (JSON);", // TXT-72, 5.11, INV-92
  },
};
