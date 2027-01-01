// Spec: INV-150, 11-z, FS-47, 5.33.
import { afterEach, describe, expect, it, vi } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import { CONFIG } from "../js/config.ts";
import { createLauncherLink } from "../js/launcherLinkWiring.ts";
import { setToastContainer } from "../js/utils.ts";
import type { FileReference } from "../js/fileReference.ts";

const LINK = { port: 45812, key: "ab".repeat(32), proof: "cd".repeat(32) };

afterEach(() => vi.unstubAllGlobals());

/** Summary: The function shall make the link with a Markdown and a code document, as main.ts does, and a helper whose stream the test ends. */
function setUp(canWriteInPlace = true) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new ReadableStream<Uint8Array>({ start: (controller) => { stream = controller; stream.enqueue(new TextEncoder().encode(LINK.proof)); } })));
  vi.stubGlobal("fetch", fetcher);
  document.body.innerHTML = '<div id="toastContainer"></div>';
  setToastContainer(document.getElementById("toastContainer") as HTMLElement);
  const held: Record<"Markdown" | "code", FileReference | null> = { Markdown: null, code: null };
  const releaserOf = (kind: keyof typeof held) => (file: FileReference) => { if (held[kind] === file) held[kind] = null; };
  const showSaveTitle = vi.fn();
  const link = createLauncherLink({
    turn: new EventTurn(),
    fileAccess: { canWriteInPlace: () => canWriteInPlace },
    documents: { get location() { return { fileHandle: held.Markdown }; }, releaseFile: releaserOf("Markdown") },
    codeDocument: () => ({ fileHandle: held.code, releaseFile: releaserOf("code") }),
    showSaveTitle,
  });
  const toasts = () => Array.from(document.querySelectorAll("#toastContainer > *"), (toast) => toast.textContent);
  return { link, held, fetcher, showSaveTitle, toasts, endStream: () => stream.close() };
}

describe("createLauncherLink (INV-150, 5.33)", () => {
  it.each([
    ["Markdown", true, CONFIG.messages.edit.directSavingStoppedPick],
    ["code", false, CONFIG.messages.edit.directSavingStoppedDownload],
  ] as const)("AT-LLK-07 should open the link for the %s document, keep the file during a save, and release it with one message after a loss", async (kind, canWriteInPlace, message) => {
    const { link, held, fetcher, showSaveTitle, toasts, endStream } = setUp(canWriteInPlace);
    link.noteDocumentTaken();
    const file = link.openFile(LINK, "a.md");

    held[kind] = file;
    link.noteDocumentTaken();
    await Promise.resolve();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`http://127.0.0.1:${LINK.port}/link`]);
    link.noteSaveState("preparing");
    await Promise.resolve();
    endStream();
    await vi.waitFor(() => expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true));
    expect([held[kind], toasts()]).toEqual([file, []]);

    link.noteSaveState("idle");
    await vi.waitFor(() => expect(toasts()).toEqual([message]));
    expect(held).toEqual({ Markdown: null, code: null });
    expect(showSaveTitle).toHaveBeenCalledTimes(1);
  });

  it("AT-LLK-07a should close the link without a message when no document has the file any more", async () => {
    const { link, held, fetcher, showSaveTitle, toasts } = setUp();
    const file = link.openFile(LINK, "a.md");
    held.Markdown = file;
    link.noteDocumentTaken();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    held.Markdown = null;
    link.noteDocumentTaken();
    await vi.waitFor(() => expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true));
    expect(toasts()).toEqual([]);
    expect(showSaveTitle).not.toHaveBeenCalled();
  });

  it("AT-LLK-09 (INV-149) should give the folder and the copies of linked files only while the Markdown document has the launched file", async () => {
    const { link, held, fetcher } = setUp();
    const url = `file:///C:/temp/grsmd-launch-20270101T000000Z-${"0a".repeat(16)}.html`;
    vi.stubGlobal("location", { href: `${url}#a` });
    expect(link.folderNames()).toBeNull();
    await expect(link.requestCopy(["b.md"])).resolves.toBe("refused");
    const file = link.openFile({ ...LINK, folderNames: ["sub"] }, "a.md");
    expect(link.folderNames()).toBeNull();

    held.Markdown = file;
    expect(link.folderNames()).toEqual(["sub"]);
    fetcher.mockResolvedValueOnce(new Response(url) as never);
    await expect(link.requestCopy(["sub", "b.md"])).resolves.toEqual({ url });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["link", "open"].map((route) => `http://127.0.0.1:${LINK.port}/${route}`));

    held.Markdown = { kind: "file" };
    expect(link.folderNames()).toBeNull();
  });

  it.each([
    ["no document took the file", false],
    ["a document took the file", true],
  ])("AT-LLK-10 should close the link after the opening only when %s", async (_case, isTaken) => {
    const { link, held, fetcher, toasts } = setUp();
    link.noteOpeningEnded();
    const file = link.openFile(LINK, "a.md");
    if (isTaken) held.Markdown = file;
    link.noteOpeningEnded();
    await Promise.resolve();
    await Promise.resolve();
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(!isTaken);
    expect(toasts()).toEqual([]);
  });

  it("AT-LLK-08 should open the link before the launch settles and report an early loss when the document takes the file", async () => {
    const { link, held, fetcher, showSaveTitle, toasts, endStream } = setUp();
    const file = link.openFile(LINK, "a.md");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`http://127.0.0.1:${LINK.port}/link`]);

    endStream();
    await vi.waitFor(() => expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true));
    link.noteDocumentTaken();
    await Promise.resolve();
    expect(toasts()).toEqual([]);
    expect(showSaveTitle).not.toHaveBeenCalled();

    held.Markdown = file;
    link.noteDocumentTaken();
    await Promise.resolve();
    expect(held.Markdown).toBeNull();

    link.noteDocumentTaken();
    await Promise.resolve();
    expect(toasts()).toEqual([CONFIG.messages.edit.directSavingStoppedPick]);
    expect(showSaveTitle).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
