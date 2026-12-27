import { describe, it, expect } from "vitest";
import * as configModule from "../js/config.ts";
import { CONFIG, EXT_TO_HLJS, FILE_TYPES } from "../js/config.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED } from "../js/earlyInput.ts";
import { UI_TEXTS } from "../js/uiTexts.ts";

describe("AT-CFG-11 INV-11, INV-18, CON-08: CONFIG file drop settings", () => {
  it("should have no unused unsupportedType key in CONFIG.fileDrop.messages", () => {
    expect(CONFIG.fileDrop.messages).not.toHaveProperty("unsupportedType");
  });

  it("should have CONFIG.fileDrop.messages.tooLarge", () => {
    expect(typeof CONFIG.fileDrop.messages.tooLarge).toBe("string");
    expect(CONFIG.fileDrop.messages.tooLarge.length).toBeGreaterThan(0);
  });

  it("should have CONFIG.fileDrop.messages.readError", () => {
    expect(typeof CONFIG.fileDrop.messages.readError).toBe("string");
    expect(CONFIG.fileDrop.messages.readError.length).toBeGreaterThan(0);
  });

  it("should have CONFIG.fileDrop.messages.binaryFile", () => {
    expect(typeof CONFIG.fileDrop.messages.binaryFile).toBe("string");
    expect(CONFIG.fileDrop.messages.binaryFile.length).toBeGreaterThan(0);
  });

  it("should hold 5 MB in CONFIG.fileDrop.maxBytes", () => {
    expect(CONFIG.fileDrop.maxBytes).toBe(5 * 1024 * 1024);
  });
});

// Spec: AT-STA-15.
// Why: Every text the user sees from JS is in CONFIG, so that the plain English review reaches it (owner rulings R1-R15).
describe("CONFIG UI texts in plain English", () => {
  const M = CONFIG.messages;
  const E = M.edit;

  it("AT-CFG-09a should hold the toast texts (T02-T20)", () => {
    expect(E.downloadStarted("a.md")).toBe("Downloading: a.md. It's still not saved.");
    expect(E.savingInProgress).toBe("Still saving. Try again in a moment.");
    expect(E.reloadFailed).toBe("Reload failed.");
    expect(E.reloadCanceled).toBe("Reload stopped: the document changed.");
    expect(E.saveFailed).toBe("Save failed. Your changes are safe.");
    expect(CONFIG.failureMessages).toEqual({
      paste: "Opening the pasted text failed.",
      showDocument: "Displaying the document failed. Your text is safe.",
      startEdit: "Starting editing failed.",
      applyEdit: "Applying your edit failed. Your text is safe.",
      makePdf: "PDF creation failed.",
    });
    expect(E.saveDenied).toBe("Save failed. Writing to this file was blocked. Your changes are safe.");
    expect(E.saveNotFound).toBe("Save failed. The file is gone. Use Save as.");
    expect(E.saveActivationLost).toBe("Starting the save failed. Press Save again.");
    expect(E.editorRenderedFirst).toBe("Updated from the top box. Try again.");
    expect(E.blockSplitFailed).toBe("You'll edit this document as one block.");
    expect(E.drawFailed).toBe("Displaying the change failed. Save the file.");
    expect(E.tableNotCellEditable).toBe("Can't edit by cell. Opened as Markdown.");
    expect(E.tableEditEnded).toBe("No longer a table. Table editing ended.");
    expect(E.noUrlInClipboard).toBe("Pasting a link failed. Copy a link first.");
    expect(E.linkTargetChanged).toBe("The text changed, so no link was added.");
    expect(E.linkNotPastable).toBe("You can't paste a link here.");
    expect(E.formatNotApplicable).toBe("You can't use this format here.");
    expect(E.linkNotRemovable).toBe("There's no link to remove here.");
    expect(E.insertNotPossible).toBe("Can't insert here. Try outside this block.");
    expect(CONFIG.codeView.reloadUnavailableMsg).toBe("Reload works only in Chrome and Edge.");
    expect(CONFIG.codeView.reloadNoFileMsg).toBe("No file to reload. Drop a file first.");
  });

  it("AT-CFG-09b should keep the toasts of editing, saving and reloading short, 40 characters or less without the file name (R11), save those of a failure, which the owner worded (JGQA FW3)", () => {
    const toasts = [
      E.saved(""), E.downloadStarted(""), E.savingInProgress, E.reloadCanceled, E.editorRenderedFirst,
      E.blockSplitFailed, E.tableNotCellEditable, E.tableEditEnded,
      E.linkTargetChanged, E.linkNotPastable, E.formatNotApplicable, E.linkNotRemovable,
      CONFIG.codeView.reloadUnavailableMsg, CONFIG.codeView.reloadNoFileMsg,
    ];
    for (const t of toasts) expect(t.length, t).toBeLessThanOrEqual(40);
  });

  it("AT-CFG-17 should begin each text of a failure with what failed, and never say what could not be done (JGQA FW3)", () => {
    const { copyFailed, cutFailed } = M.blockRange;
    const failures = [
      E.reloadFailed, E.saveFailed, E.saveDenied, E.saveNotFound, E.saveActivationLost, E.drawFailed, E.noUrlInClipboard, E.lossyWrite,
      E.saveConflict.unreadableTitle, E.saveConflict.unreadableBody, copyFailed, cutFailed, ...Object.values(CONFIG.failureMessages),
      CONFIG.fileDrop.messages.readError, M.copy.failed, M.codeEdit.foldInvalid, M.diagram.copyFailed, M.diagram.loadFailed, M.diagram.drawFailed,
      M.spell.failed, M.markdown.parseError("boom"), M.plantuml.encodingFailed, M.plantuml.serverError,
    ];
    for (const text of failures) {
      expect(text).toMatch(/^[A-Z][\w ]* failed(?:\.|: boom|$)/);
      expect(text).not.toMatch(/n't\b|\bcould not\b|\bcannot\b/);
    }
    const safe = (text: string) => failures.filter((each) => each.includes(text));
    expect(safe("safe")).toEqual([E.saveFailed, E.saveDenied, cutFailed, CONFIG.failureMessages.showDocument, CONFIG.failureMessages.applyEdit]);
  });

  it("AT-CFG-09c should hold the confirm and alert texts (A01-A10)", () => {
    expect(CONFIG.fileDrop.messages.tooLarge).toBe("This file is too big. The limit is 5 MB.");
    expect(CONFIG.fileDrop.messages.readError).toBe("Reading the file failed.");
    expect(CONFIG.fileDrop.messages.binaryFile).toBe("GRSMD can only open text files.");
    expect(CONFIG.fileDrop.messages.notAllowed).toBe("GRSMD can't open this type of file. It opens only known text file types."); // Spec: AT-FT-04, INV-18.
    expect(M.copy.failed).toBe("Copy failed. Select the text and press Ctrl+C (Mac: Cmd+C).");
    expect(M.copy.blocked).toBe("Your browser blocked copying. Select the text and press Ctrl+C (Mac: Cmd+C).");
    expect(E.emptyEditorConfirm).toBe("The top box is empty.\nOK: make the document empty.\nCancel: put the document back in the top box.");
    expect(E.unsavedConfirm).toBe("You have unsaved changes. Discard them?"); // Why: R9 leaves this text unchanged.
    expect(M.plantuml.consent).toBe("Is it OK to send your PlantUML diagram data to the official PlantUML server (www.plantuml.com)?");
    expect(M.externalImage.consent).toBe("Is it OK to get images from other sites?");
  });

  it("AT-CFG-09d should have no maxHostsInDialog, as the image dialog lists no hosts (R14)", () => {
    expect(CONFIG).not.toHaveProperty("externalImage");
  });

  it("AT-CFG-09e should hold the texts in diagrams and the preview (L01-L10)", () => {
    expect(M.plantuml.canceled).toBe("PlantUML diagram (not sent)");
    expect(M.plantuml.encodingFailed).toBe("Preparing this PlantUML diagram failed.");
    expect(M.plantuml.timeout(5)).toBe("The PlantUML request timed out after 5 seconds.");
    expect(M.plantuml.serverError).toBe("Getting the diagram from the PlantUML server failed.");
    expect(M.externalImage.placeholder("Logo", "a.example")).toBe("Image from another site: Logo (a.example) - click to show");
    expect(M.externalImage.placeholder("", "a.example")).toBe("Image from another site (a.example) - click to show");
    expect(M.externalImage.placeholderTitle).toBe("Click to show images from other sites (asks you first)");
    expect(E.hiddenLinkDefinition).toBe("Hidden link address");
    expect(E.hiddenHtml).toBe("Hidden HTML");
    expect(M.markdown.parseError("boom")).toBe("Reading this Markdown failed: boom");
    expect(M.diagram.tooltip).toBe("Ctrl+wheel: zoom | Double-click: reset | Drag: move");
  });

  it("AT-CFG-10 should show in the initial state four steps of one length, the 4th saying how to start editing (FS-16, INV-57, AQ4)", () => {
    const lines = M.startScreen.split("\n");
    expect(lines.slice(0, 2)).toEqual(["Get started:", ""]);
    const steps = lines.slice(2);
    expect(steps).toHaveLength(4);
    steps.forEach((line, i) => expect(line.startsWith(`  ${i + 1}. `), line).toBe(true));
    for (const line of steps) expect(line.length, line).toBe(71);
    expect(steps[3].trimEnd()).toBe("  4. Double-click a block     ->  Edit  (touch or pen: [Edit], tap)"); // Why: A pen is as touch (owner ruling AQ13).
    // Spec: INV-18.
    // Why: Only the file types of the table open, so the step does not say "any text file".
    expect(steps[2]).toBe("  3. Drop a text/code file    ->  Code View  (known types: .py .js ...)");
  });

  it("AT-CFG-09f should hold the palette names (P01-P03, R5, R6)", () => {
    expect(M.palette.linkPaste).toBe("Paste copied link");
    expect(M.palette.tableOptions).toBe("Align column");
    expect(M.palette.alignNone).toBe("Remove alignment");
  });

  it("AT-CFG-09g should keep every UI text ASCII (contractions use the ASCII apostrophe)", () => {
    const texts: string[] = [];
    const collect = (v: unknown) => {
      if (typeof v === "string") texts.push(v);
      else if (typeof v === "function") texts.push(String(v("X", "Y")));
      else if (v && typeof v === "object") Object.values(v).forEach(collect);
    };
    collect(UI_TEXTS);
    collect(CONFIG.messages);
    collect(CONFIG.fileDrop.messages);
    expect(texts.length).toBeGreaterThan(50);
    for (const t of texts) expect(/^[\x00-\x7f]*$/.test(t), t).toBe(true);
  });
});

describe("AT-CFG-12 INV-18, spec 5.3: EXT_TO_HLJS", () => {
  it("should map .py to python", () => {
    expect(EXT_TO_HLJS.get(".py")).toBe("python");
  });

  it("should map .js to javascript", () => {
    expect(EXT_TO_HLJS.get(".js")).toBe("javascript");
  });

  it("should map .md to markdown", () => {
    expect(EXT_TO_HLJS.get(".md")).toBe("markdown");
  });

  it("should map Dockerfile to dockerfile", () => {
    expect(EXT_TO_HLJS.get("Dockerfile")).toBe("dockerfile");
  });

  it("should map Makefile to makefile", () => {
    expect(EXT_TO_HLJS.get("Makefile")).toBe("makefile");
  });

  it("should map .txt to plaintext", () => {
    expect(EXT_TO_HLJS.get(".txt")).toBe("plaintext");
  });

  it("should not contain unknown extensions", () => {
    expect(EXT_TO_HLJS.get(".xyz")).toBeUndefined();
    expect(EXT_TO_HLJS.get(".banana")).toBeUndefined();
  });
});

describe("AT-CFG-13 INV-18, INV-102 (D29, owner rulings AQ1, AQ9): the file types come from FILE_TYPES; no black list", () => {
  it("AT-FT-04a INV-102 should have no BINARY_EXTENSIONS any more (D29)", () => {
    expect(configModule).not.toHaveProperty("BINARY_EXTENSIONS");
  });

  it("AT-FT-04b INV-102 should make EXT_TO_HLJS from FILE_TYPES and have no unused markdownExtensions and editorColors any more (RVF-48)", () => {
    expect(CONFIG.fileDrop).not.toHaveProperty("markdownExtensions");
    expect(CONFIG).not.toHaveProperty("editorColors");
    const colored = FILE_TYPES.filter((t) => t.hljs !== null);
    expect([...EXT_TO_HLJS.keys()]).toEqual(colored.map((t) => t.match));
    for (const t of colored) expect(EXT_TO_HLJS.get(t.match), t.match).toBe(t.hljs);
  });

  it("AT-FT-04c INV-102 should color .vue and .svelte as XML and .env and .properties as INI, and give the other AQ9 additions no colors", () => {
    expect([EXT_TO_HLJS.get(".vue"), EXT_TO_HLJS.get(".svelte"), EXT_TO_HLJS.get(".env"), EXT_TO_HLJS.get(".properties")]).toEqual(["xml", "xml", "ini", "ini"]);
    const byMatch = new Map(FILE_TYPES.map((t) => [t.match, t]));
    for (const m of [".mmd", ".puml", ".plantuml", ".bat", ".cmd", ".rst", ".adoc", ".jsonl", ".gitignore", ".gitattributes", ".editorconfig", "LICENSE"]) {
      expect(byMatch.get(m), m).toMatchObject({ open: "code", hljs: null });
      expect(EXT_TO_HLJS.has(m), m).toBe(false);
    }
  });
});

describe("AT-CFG-14 INV-15: FILE_SYSTEM_HANDLE_SUPPORTED", () => {
  it("should give FILE_SYSTEM_HANDLE_SUPPORTED a boolean", () => {
    expect(typeof FILE_SYSTEM_HANDLE_SUPPORTED).toBe("boolean");
  });
});

describe("AT-CFG-09 the palette's modifier key names come from CONFIG (strict review L2)", () => {
  it("should name the modifier keys Cmd for Apple and Ctrl for others", () => {
    expect(CONFIG.messages.palette.modifier).toEqual({ apple: "Cmd", other: "Ctrl" });
  });
});

describe("AT-CFG-16 INV-111 (4), INV-112: the save conflict modal and the disk change toast (owner rulings JGQA F2 = a, F6 = b)", () => {
  it("AT-CFG-16 should hold the texts as ruled, in plain ASCII, and the toast time", () => {
    const C = CONFIG.messages.edit.saveConflict;
    expect(C.changedTitle).toBe("This file changed after you opened it");
    expect(C.changedBody).toBe("Another app or tab wrote this file after GRSMD read it. If you overwrite it, you lose those changes.");
    expect(C.unreadableTitle).toBe("File check failed");
    expect(C.unreadableBody).toBe("Reading the file failed. Another app may have changed it. If you overwrite it, you may lose changes.");
    expect(C.baselineTime("2026-11-13 14:05:00")).toBe("File time when GRSMD read or saved it: 2026-11-13 14:05:00");
    expect(C.diskTime("unknown")).toBe("File time now: unknown");
    expect(C.unknownTime).toBe("unknown");
    expect(CONFIG.messages.edit.diskChanged).toBe("This file changed on disk.");
    expect(CONFIG.messages.edit.diskChangedReload).toBe("Reload");
    expect(CONFIG.edit.diskChangedToastMs).toBe(10000);
    expect(CONFIG.messages.edit).not.toHaveProperty("externalChangeConfirm");
    expect(CONFIG.messages.edit).not.toHaveProperty("overwriteUnknownConfirm");
  });
});
