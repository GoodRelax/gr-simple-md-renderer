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
    expect(E.reloadFailed).toBe("Couldn't reload the file.");
    expect(E.reloadCanceled).toBe("Reload stopped: the document changed.");
    expect(E.saveFailed).toBe("Couldn't save. Your changes are kept.");
    expect(E.actionFailed).toBe("Couldn't do that. Your text is kept.");
    expect(Object.keys(CONFIG.failureMessages)).toEqual(["paste", "showDocument", "startEdit", "applyEdit", "makePdf"]);
    expect(E.saveDenied).toBe("Save not allowed. Your changes are kept.");
    expect(E.saveNotFound).toBe("Couldn't find the file. Use Save as.");
    expect(E.saveActivationLost).toBe("Save couldn't start. Press Save again.");
    expect(E.editorRenderedFirst).toBe("Updated from the top box. Try again.");
    expect(E.blockSplitFailed).toBe("You'll edit this document as one block.");
    expect(E.drawFailed).toBe("Couldn't show the change. Save the file.");
    expect(E.tableNotCellEditable).toBe("Can't edit by cell. Opened as Markdown.");
    expect(E.tableEditEnded).toBe("No longer a table. Table editing ended.");
    expect(E.noUrlInClipboard).toBe("Couldn't find a copied link.");
    expect(E.linkTargetChanged).toBe("The text changed, so no link was added.");
    expect(E.linkNotPastable).toBe("You can't paste a link here.");
    expect(E.formatNotApplicable).toBe("You can't use this format here.");
    expect(E.linkNotRemovable).toBe("There's no link to remove here.");
    expect(E.insertNotPossible).toBe("Can't insert here. Try outside this block.");
    expect(CONFIG.codeView.reloadUnavailableMsg).toBe("Reload works only in Chrome and Edge.");
    expect(CONFIG.codeView.reloadNoFileMsg).toBe("No file to reload. Drop a file first.");
  });

  it("AT-CFG-09b should keep the toasts of editing, saving and reloading (T02 to T20, and Saved) short: 40 characters or less without the file name (R11)", () => {
    const toasts = [
      E.saved(""), E.downloadStarted(""), E.savingInProgress, E.reloadFailed, E.reloadCanceled,
      E.saveFailed, E.saveDenied, E.saveNotFound, E.saveActivationLost, E.editorRenderedFirst,
      E.blockSplitFailed, E.drawFailed, E.tableNotCellEditable, E.tableEditEnded, E.noUrlInClipboard,
      E.linkTargetChanged, E.linkNotPastable, E.formatNotApplicable, E.linkNotRemovable, ...Object.values(CONFIG.failureMessages),
      CONFIG.codeView.reloadUnavailableMsg, CONFIG.codeView.reloadNoFileMsg,
    ];
    for (const t of toasts) expect(t.length, t).toBeLessThanOrEqual(40);
  });

  it("AT-CFG-09c should hold the confirm and alert texts (A01-A10)", () => {
    expect(CONFIG.fileDrop.messages.tooLarge).toBe("This file is too big. The limit is 5 MB.");
    expect(CONFIG.fileDrop.messages.readError).toBe("Couldn't read this file.");
    expect(CONFIG.fileDrop.messages.binaryFile).toBe("GRSMD can only open text files.");
    expect(CONFIG.fileDrop.messages.notAllowed).toBe("GRSMD can't open this type of file. It opens only known text file types."); // Spec: AT-FT-04, INV-18.
    expect(M.copy.failed).toBe("Couldn't copy. Select the text and press Ctrl+C (Mac: Cmd+C).");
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
    expect(M.plantuml.encodingFailed).toBe("Couldn't prepare this PlantUML diagram.");
    expect(M.plantuml.timeout(5)).toBe("The PlantUML server didn't answer in 5 seconds.");
    expect(M.plantuml.serverError).toBe("Couldn't get the diagram from the PlantUML server.");
    expect(M.externalImage.placeholder("Logo", "a.example")).toBe("Image from another site: Logo (a.example) - click to show");
    expect(M.externalImage.placeholder("", "a.example")).toBe("Image from another site (a.example) - click to show");
    expect(M.externalImage.placeholderTitle).toBe("Click to show images from other sites (asks you first)");
    expect(E.hiddenLinkDefinition).toBe("Hidden link address");
    expect(E.hiddenHtml).toBe("Hidden HTML");
    expect(M.markdown.parseError("boom")).toBe("Couldn't read this Markdown: boom");
    expect(M.diagram.tooltip).toBe("Ctrl+wheel: zoom | Double-click: reset | Drag: move");
  });

  it("AT-CFG-10 should show on the start screen four steps of one length, the 4th saying how to start editing (FS-16, INV-57, AQ4)", () => {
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
    expect(EXT_TO_HLJS[".py"]).toBe("python");
  });

  it("should map .js to javascript", () => {
    expect(EXT_TO_HLJS[".js"]).toBe("javascript");
  });

  it("should map .md to markdown", () => {
    expect(EXT_TO_HLJS[".md"]).toBe("markdown");
  });

  it("should map Dockerfile to dockerfile", () => {
    expect(EXT_TO_HLJS["Dockerfile"]).toBe("dockerfile");
  });

  it("should map Makefile to makefile", () => {
    expect(EXT_TO_HLJS["Makefile"]).toBe("makefile");
  });

  it("should map .txt to plaintext", () => {
    expect(EXT_TO_HLJS[".txt"]).toBe("plaintext");
  });

  it("should not contain unknown extensions", () => {
    expect(EXT_TO_HLJS[".xyz"]).toBeUndefined();
    expect(EXT_TO_HLJS[".banana"]).toBeUndefined();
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
    expect(Object.keys(EXT_TO_HLJS)).toEqual(colored.map((t) => t.match));
    for (const t of colored) expect(EXT_TO_HLJS[t.match], t.match).toBe(t.hljs);
  });

  it("AT-FT-04c INV-102 should color .vue and .svelte as XML and .env and .properties as INI, and give the other AQ9 additions no colors", () => {
    expect([EXT_TO_HLJS[".vue"], EXT_TO_HLJS[".svelte"], EXT_TO_HLJS[".env"], EXT_TO_HLJS[".properties"]]).toEqual(["xml", "xml", "ini", "ini"]);
    const byMatch = new Map(FILE_TYPES.map((t) => [t.match, t]));
    for (const m of [".mmd", ".puml", ".plantuml", ".bat", ".cmd", ".rst", ".adoc", ".jsonl", ".gitignore", ".gitattributes", ".editorconfig", "LICENSE"]) {
      expect(byMatch.get(m), m).toMatchObject({ open: "code", hljs: null });
      expect(EXT_TO_HLJS, m).not.toHaveProperty(m);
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
    expect(C.unreadableTitle).toBe("GRSMD can't check this file");
    expect(C.unreadableBody).toBe("GRSMD can't read the file now, so it can't tell if another app changed it. If you overwrite it, you may lose changes.");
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
