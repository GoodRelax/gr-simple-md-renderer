import { FILE_TYPES } from "./fileTypes.ts";
import { UI_TEXTS } from "./uiTexts.ts";

export const CONFIG = {
  linkedDocuments: { handoverTimeoutMs: 10000 }, // Spec: INV-149.
  launcherLink: { requestTimeoutMs: 30000 }, // Spec: INV-150.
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
  // Spec: FS-14.
  print: {
    narrowestTextPx: 400, // Summary: No table that is narrower on the screen shall be measured for the paper (A5 with wide margins has about 400 px).
    // Spec: 5.24.7.
    // Summary: The table shall hold the width of the text on each paper that the palette offers, with margins of 10 mm (the least of the browsers' own).
    textWidthPx: { "A4 portrait": 718, "A4 landscape": 1046, "A3 portrait": 1046, "A3 landscape": 1511 } as Record<string, number>,
    usualPaper: "A4 portrait",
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
    imageSteps: 40, // Spec: INV-117.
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
    messages: UI_TEXTS.fileDrop.messages,
  },
  // Spec: CON-18, 5.2.1.
  // Summary: Every text the user sees from JS shall come from spec/data/ui-texts.json, through UI_TEXTS, with contractions written with the ASCII apostrophe (R13, R15).
  messages: UI_TEXTS.messages,
  // Spec: INV-55, INV-134.
  // Summary: The table shall hold the text for each scene in which a mistake of the program stops what the user asked for.
  // Why: Owner ruling JGQA FW3: each text names what failed, and says that the text is safe only where it surely stays.
  failureMessages: {
    paste: UI_TEXTS.messages.edit.pasteFailed,
    showDocument: UI_TEXTS.messages.edit.showFailed,
    startEdit: UI_TEXTS.messages.edit.startEditFailed,
    applyEdit: UI_TEXTS.messages.edit.applyFailed,
    makePdf: UI_TEXTS.messages.edit.pdfFailed,
  },
  scroll: {
    maxSpeed: 0.5,      // Summary: The value shall be in pixels per millisecond.
    acceleration: 0.001, // Summary: The value shall be in pixels per millisecond squared.
    friction: 0.5,       // Summary: The value shall multiply the velocity once per 60fps frame.
    reducedMotionStepPx: 40, // Spec: INV-119.
  },
  codeView: {
    ...UI_TEXTS.codeView,
    defaultTheme: "dark",
    keyHintDurationMs: 5000,
    toastDurationMs: 3000,
    highlightWaitMs: 3000, // Spec: INV-81 (3).
    // Spec: INV-127.
    backgroundColorChars: 20480, // Why: Up to this length the slowest language found takes about 2 s (measured 2026-12-20), and the limit is the one of a Markdown code block.
    colorWaitMs: 700, // Why: The text is to show within 1 s, and ordinary code of 200,000 characters has its colors in about 0.2 s (measured 2026-12-20).
    colorLimitMs: 10000, // Why: owner ruling JGQA KD1 = a.
    editingColorMaxMs: 1000, // Why: The editor colors the whole text on the page's own thread at each typing pause, so a slower text would stop the typing.
  },
  // Spec: INV-128.
  find: {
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
    // Spec: SC-44, INV-148.
    // Provisional: OPI-14.
    jsonColorMaxChars: 1048576,
    jsonLongLineChars: 2048,
    jsonPieceChars: 512,
    nearScreenPx: { vertical: 200, horizontal: 1500 },
    jsonMaxWidthChange: 0.025,
    isAlignmentCheckShown: true,
    hasJsonColorsAfterGiveUp: true,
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
    ...UI_TEXTS.edit,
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
    undoMaxSteps: 30, // Spec: INV-48.
    picturePasteMaxBytes: 2 * 1024 * 1024, // Spec: INV-151.
    picturePasteMaxPixels: 16_000_000, // Spec: INV-151.
    // Provisional: OPI-9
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
  keyHints: UI_TEXTS.keyHints,
};

// Section: Constants

// Spec: INV-18, INV-102, 5.4.
// Summary: tools/fileTypes.mjs shall generate the list from spec/data/file-types.json.
export { FILE_TYPES };

/**
 * Spec: 5.3, 5.4.
 * Summary: The map shall give each file type by its match: an extension (lower case) or a whole file name.
 * Why: A plain object would answer for a file named constructor or toString too, with a function that every object has.
 */
export const FILE_TYPE_BY_MATCH = new Map(FILE_TYPES.map((t) => [t.match, t]));
