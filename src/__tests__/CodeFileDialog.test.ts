import { describe, it, expect, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import { CONFIG } from "../js/config.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { decodeFileBytes, encodeText } from "../js/textEncoding.ts";

// Spec: INV-89, INV-90.
// Why: The modals are the real ones of src/index.html, so their ids are tested too.

const here = dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = readExpandedIndexHtml(resolve(here, "../.."));

const A = "\u3042"; // Why: This is the hiragana a.

function realModal(id: string) {
  const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
  const modal = document.importNode(doc.getElementById(id) as HTMLElement, true);
  document.body.appendChild(modal);
  return modal;
}

function setup() {
  const openModal = realModal("codeOpenModal");
  const saveModal = realModal("codeSaveModal");
  const dialog = new CodeFileDialog(openModal, saveModal, CONFIG.messages.codeEdit, CONFIG.codeEdit.sampleLines);
  const o = (id: string) => openModal.querySelector(`#${id}`);
  const s = (id: string) => saveModal.querySelector(`#${id}`);
  return { dialog, openModal, saveModal, o, s };
}

const isOpen = (modal: Node) => (modal as HTMLElement).style.display === "block";
const shown = (el: HTMLElement) => !el.hidden;

function ask(dialog: CodeFileDialog, bytes: Uint8Array<ArrayBuffer>, fileName = "a.txt") {
  return dialog.askOpen({ fileName, bytes, decoded: decodeFileBytes(bytes) });
}

const sjis = (text: string) => encodeText(text, "shift_jis", false).bytes;
const utf8 = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  document.body.innerHTML = "";
});

describe("CodeFileDialog: open (INV-89)", () => {
  it("AT-CFD-01 should show the guessed encoding (choosable), the BOM, the first 5 lines and the counts of a Shift_JIS file, and answer it at Open", async () => {
    const t = setup();
    const lines = ["l1" + A, "l2", "l3", "l4", "l5", "l6"].join("\r\n") + "\r\n";
    const asked = ask(t.dialog, sjis(lines) as Uint8Array<ArrayBuffer>, "old.txt");
    expect(isOpen(t.openModal)).toBe(true);
    expect((t.o("codeOpenFileName") as Element).textContent).toBe("old.txt");
    expect(shown(t.o("codeOpenEncodingBox") as HTMLElement)).toBe(true);
    const select = t.o("codeOpenEncoding") as HTMLSelectElement;
    expect([...select.options].map((x) => [x.value, x.textContent])).toEqual([
      ["utf-8", "UTF-8"],
      ["shift_jis", "Shift_JIS"],
      ["euc-jp", "EUC-JP"],
      ["utf-16le", "UTF-16LE"],
      ["utf-16be", "UTF-16BE"],
    ]);
    expect(select.value).toBe("shift_jis");
    expect((t.o("codeOpenBom") as Element).textContent).toBe("BOM: no");
    expect((t.o("codeOpenPreview") as Element).textContent).toBe(`l1${A}\nl2\nl3\nl4\nl5`);
    expect((t.o("codeOpenLineCounts") as Element).textContent).toBe("CRLF 6, LF 0, CR 0");
    expect(shown(t.o("codeOpenMixedNote") as HTMLElement)).toBe(false);
    expect(["codeOpenCrlfBtn", "codeOpenLfBtn", "codeOpenKeepBtn", "codeOpenBtn"].map((id) => shown(t.o(id) as HTMLElement))).toEqual([false, false, false, true]);
    expect(document.activeElement).toBe(t.o("codeOpenBtn"));
    (t.o("codeOpenBtn") as HTMLElement).click();
    await expect(asked).resolves.toEqual({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    expect(isOpen(t.openModal)).toBe(false);
  });

  it.each([
    ["codeOpenCrlfBtn", "\r\n"],
    ["codeOpenLfBtn", "\n"],
    ["codeOpenKeepBtn", "keep"],
  ])("AT-CFD-02 should show no encoding part and three buttons for mixed line endings in valid UTF-8, where %s answers %j", async (id, mode) => {
    const t = setup();
    const asked = ask(t.dialog, utf8("a\r\nb\nc\rd\r\n"));
    expect(shown(t.o("codeOpenEncodingBox") as HTMLElement)).toBe(false);
    expect((t.o("codeOpenLineCounts") as Element).textContent).toBe("CRLF 2, LF 1, CR 1");
    expect(shown(t.o("codeOpenMixedNote") as HTMLElement)).toBe(true);
    expect(["codeOpenCrlfBtn", "codeOpenLfBtn", "codeOpenKeepBtn", "codeOpenBtn"].map((x) => shown(t.o(x) as HTMLElement))).toEqual([true, true, true, false]);
    expect(document.activeElement).toBe(t.o("codeOpenKeepBtn"));
    (t.o(id) as HTMLElement).click();
    await expect(asked).resolves.toEqual({ encoding: "utf-8", lineEndingMode: mode });
  });

  it("AT-CFD-03 should decode the preview, the BOM and the counts again for another encoding that is chosen, and answer that encoding", async () => {
    const t = setup();
    // Why: The bytes are UTF-16LE with a BOM: "a\r\nb\n", which has mixed endings once read as UTF-16LE.
    const bytes = Uint8Array.from([0xff, 0xfe, 0x61, 0, 0x0d, 0, 0x0a, 0, 0x62, 0, 0x0a, 0]);
    const asked = ask(t.dialog, bytes);
    expect((t.o("codeOpenEncoding") as HTMLInputElement).value).toBe("utf-16le");
    expect((t.o("codeOpenBom") as Element).textContent).toBe("BOM: yes");
    expect((t.o("codeOpenPreview") as Element).textContent).toBe("a\nb\n");
    expect((t.o("codeOpenLineCounts") as Element).textContent).toBe("CRLF 1, LF 1, CR 0");
    const select = t.o("codeOpenEncoding") as HTMLInputElement;
    select.value = "utf-16be";
    select.dispatchEvent(new Event("change"));
    expect((t.o("codeOpenBom") as Element).textContent).toBe("BOM: no");
    expect((t.o("codeOpenPreview") as Element).textContent).toBe("\uFFFE\u6100\u0D00\u0A00\u6200\u0A00");
    expect((t.o("codeOpenLineCounts") as Element).textContent).toBe("CRLF 0, LF 0, CR 0");
    expect(shown(t.o("codeOpenBtn") as HTMLElement)).toBe(true);
    (t.o("codeOpenBtn") as HTMLElement).click();
    await expect(asked).resolves.toEqual({ encoding: "utf-16be", lineEndingMode: "\n" });
  });

  it.each([
    ["Cancel", (t: ReturnType<typeof setup>) => (t.o("codeOpenCancelBtn") as HTMLElement).click()],
    ["Esc", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
    ["a click outside", (t: ReturnType<typeof setup>) => t.openModal.dispatchEvent(new MouseEvent("click", { bubbles: true }))],
  ])("AT-CFD-04 should close and answer null at %s", async (_name, close) => {
    const t = setup();
    const asked = ask(t.dialog, sjis(`${A}\n`) as Uint8Array<ArrayBuffer>);
    close(t);
    await expect(asked).resolves.toBeNull();
    expect(isOpen(t.openModal)).toBe(false);
  });

  it("AT-CFD-05 (INV-19) should show the file's name and lines as text, never as HTML", async () => {
    const t = setup();
    const evil = '<img src="x" id="evil">';
    const asked = ask(t.dialog, sjis(`${evil}${A}\n`) as Uint8Array<ArrayBuffer>, '<b id="evilName">n</b>.txt');
    expect((t.o("codeOpenPreview") as Element).textContent).toBe(`${evil}${A}\n`);
    expect((t.o("codeOpenFileName") as Element).textContent).toBe('<b id="evilName">n</b>.txt');
    expect(document.getElementById("evil")).toBeNull();
    expect(document.getElementById("evilName")).toBeNull();
    (t.o("codeOpenCancelBtn") as HTMLElement).click();
    await asked;
  });
});

describe("CodeFileDialog: save encoding (INV-90, NE-24)", () => {
  it.each([
    ["codeSaveOriginalBtn", "original"],
    ["codeSaveUtf8Btn", "utf-8"],
    ["codeSaveCancelBtn", null],
  ])("AT-CFD-06 should name the encoding in the question, where %s answers %j", async (id, answer) => {
    const t = setup();
    const asked = t.dialog.askSaveEncoding("shift_jis");
    expect(isOpen(t.saveModal)).toBe(true);
    expect((t.s("codeSaveQuestion") as Element).textContent).toBe("This file is in Shift_JIS. Save it in Shift_JIS or in UTF-8?");
    expect((t.s("codeSaveOriginalBtn") as Element).textContent).toBe("Shift_JIS (original)");
    expect(document.activeElement).toBe(t.s("codeSaveOriginalBtn"));
    (t.s(id) as HTMLElement).click();
    await expect(asked).resolves.toBe(answer);
    expect(isOpen(t.saveModal)).toBe(false);
  });

  it("AT-CFD-07 should answer null at Esc, and ask again at the next question", async () => {
    const t = setup();
    const first = t.dialog.askSaveEncoding("euc-jp");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(first).resolves.toBeNull();
    const second = t.dialog.askSaveEncoding("euc-jp");
    expect((t.s("codeSaveOriginalBtn") as Element).textContent).toBe("EUC-JP (original)");
    (t.s("codeSaveUtf8Btn") as HTMLElement).click();
    await expect(second).resolves.toBe("utf-8");
  });

  it("AT-CFD-08 (INV-90 (3)) should show the encoding and the lines with only [Save in UTF-8] and [Cancel] in askSaveUtf8, answer true, and false at Cancel and Esc, and show the two buttons of the encoding question again (NE-31)", async () => {
    const t = setup();
    const yes = t.dialog.askSaveUtf8("shift_jis", "2, 4");
    expect(isOpen(t.saveModal)).toBe(true);
    expect((t.s("codeSaveQuestion") as Element).textContent).toBe("Shift_JIS can't write some characters (lines 2, 4). Save in UTF-8?");
    expect([shown(t.s("codeSaveOriginalBtn") as HTMLElement), (t.s("codeSaveUtf8Btn") as Element).textContent, shown(t.s("codeSaveCancelBtn") as HTMLElement)]).toEqual([false, "Save in UTF-8", true]);
    expect(document.activeElement).toBe(t.s("codeSaveUtf8Btn"));
    (t.s("codeSaveUtf8Btn") as HTMLElement).click();
    await expect(yes).resolves.toBe(true);
    const cancel = t.dialog.askSaveUtf8("euc-jp", "1");
    (t.s("codeSaveCancelBtn") as HTMLElement).click();
    await expect(cancel).resolves.toBe(false);
    const esc = t.dialog.askSaveUtf8("euc-jp", "1");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(esc).resolves.toBe(false);
    const again = t.dialog.askSaveEncoding("shift_jis");
    expect([shown(t.s("codeSaveOriginalBtn") as HTMLElement), (t.s("codeSaveOriginalBtn") as Element).textContent, (t.s("codeSaveUtf8Btn") as Element).textContent]).toEqual([true, "Shift_JIS (original)", "UTF-8"]);
    (t.s("codeSaveCancelBtn") as HTMLElement).click();
    await expect(again).resolves.toBeNull();
  });
});
