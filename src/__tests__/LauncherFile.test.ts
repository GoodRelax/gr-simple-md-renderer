import { File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import LauncherFile from "../js/classes/LauncherFile.ts";
import LocalFileAccess from "../js/classes/LocalFileAccess.ts";
import { readLaunchBlock } from "../js/earlyInput.ts";
import { linkedFilePath } from "../js/linkedFilePath.ts";

const LINK = { port: 45812, key: "ab".repeat(32), proof: "cd".repeat(32) };
const PROOF = new TextEncoder().encode(LINK.proof);
const COPY_NAME = `grsmd-launch-20270101T000000Z-${"0a".repeat(16)}.html`;
const PAGE = `file:///C:/Users/a%20b/Temp/grsmd-launcher/${COPY_NAME}`;
const ORIGIN = `http://127.0.0.1:${LINK.port}`;
const NAME = "private-notes.md";
const TIME = 1766500000123;
const TIME_HEADERS = { "X-Grsmd-Last-Modified": String(TIME) };
const ABC = new TextEncoder().encode("abc");
const ABC_BASE = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const EMPTY_BASE = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

beforeEach(() => {
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("crypto", webcrypto);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function requestAt(fetcher: ReturnType<typeof vi.fn<typeof fetch>>, path: string, method: string) {
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe(`${ORIGIN}/${path}`);
  expect(init).toMatchObject({ method, cache: "no-store", credentials: "omit", redirect: "error" });
  expect(new Headers(init?.headers).get("X-Grsmd-Key")).toBe(LINK.key);
  return init;
}

/** Summary: The function shall make the body of an open link that gives the parts and stays open. */
const openStream = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start: (controller) => parts.forEach((part) => controller.enqueue(part)) });

/** Summary: The function shall make a file whose link the launcher has answered, so the fetcher of the test gets the other requests alone. */
function provenFile(fetcher: typeof fetch, link: ConstructorParameters<typeof LauncherFile>[1] = LINK) {
  const answer: typeof fetch = async (input, init) => (String(input).endsWith("/link") ? new Response(openStream(PROOF)) : fetcher(input, init));
  const file = new LauncherFile(new EventTurn(), link, NAME, answer, PAGE);
  file.openLink();
  return file;
}

describe("LauncherFile (INV-150, 11-z)", () => {
  it("AT-LFL-01 should read the file name, bytes and timestamp", async () => {
    const bytes = Uint8Array.of(0, 255, 10);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: TIME_HEADERS }));
    const file = await provenFile(fetcher).getFile();
    expect([file.name, file.lastModified]).toEqual([NAME, TIME]);
    expect(await file.arrayBuffer()).toEqual(bytes.buffer);
    requestAt(fetcher, "read", "GET");
  });

  it("AT-LFL-02 should open one stream and report its end once", async () => {
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        controller.enqueue(PROOF);
      },
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    const listener = vi.fn();
    file.listen(listener);
    file.openLink();
    file.openLink();
    requestAt(fetcher, "link", "GET");
    await vi.waitFor(() => expect(body.locked).toBe(true));
    expect(listener).not.toHaveBeenCalled();
    streamController.close();
    await vi.waitFor(() => expect(listener.mock.calls).toEqual([["linkLost"]]));

    file.openLink();
    file.closeLink();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls).toEqual([["linkLost"]]);
  });

  it("AT-LFL-02a should abort an open stream silently and prevent reopening", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    const listener = vi.fn();
    file.listen(listener);

    file.openLink();
    const init = requestAt(fetcher, "link", "GET");
    await vi.waitFor(() => expect(body.locked).toBe(true));
    file.closeLink();
    expect(init?.signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(body.locked).toBe(false));
    file.openLink();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it("AT-LFL-02b should prevent a stream request when the link was closed before opening", () => {
    const fetcher = vi.fn<typeof fetch>();
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    const listener = vi.fn();
    file.listen(listener);
    file.closeLink();
    file.openLink();
    expect(fetcher).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    ["fetch rejects", () => Promise.reject(new TypeError("fetch failed"))],
    ["access is denied", () => Promise.resolve(new Response(null, { status: 403 }))],
    ["the body is missing", () => Promise.resolve(new Response(null))],
    ["reading the stream fails", () => Promise.resolve(new Response(new ReadableStream({
      start(controller) {
        controller.error(new Error("stream failed"));
      },
    })))],
  ] as const)("AT-LFL-02c should report link loss when %s", async (_case, respond) => {
    const fetcher = vi.fn<typeof fetch>(respond);
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    const listener = vi.fn();
    file.listen(listener);
    file.openLink();
    await vi.waitFor(() => expect(listener.mock.calls).toEqual([["linkLost"]]));
    file.openLink();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("AT-LFL-02d should suppress link loss when the pending connection is closed", async () => {
    let rejectLink!: (error: Error) => void;
    const fetcher = vi.fn<typeof fetch>(async () => new Promise<Response>((_resolve, reject) => {
      rejectLink = reject;
    }));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    const listener = vi.fn();
    file.listen(listener);
    file.openLink();
    const init = requestAt(fetcher, "link", "GET");
    file.closeLink();
    rejectLink(new DOMException("", "AbortError"));
    await vi.waitFor(() => expect(init?.signal?.aborted).toBe(true));
    expect(listener).not.toHaveBeenCalled();
  });

  it("AT-LFL-03 should report a missing file to both the caller and local file access", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 404 }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.getFile()).rejects.toMatchObject({ name: "NotFoundError" });
    expect(listener.mock.calls).toEqual([["fileGone"]]);
    await expect(new LocalFileAccess({}).openFile(file)).resolves.toBe("gone");
  });

  it("AT-LFL-03a should report an unreadable file without a link notification on read status 500", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 500 }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.getFile()).rejects.toMatchObject({ name: "Error" });
    await expect(new LocalFileAccess({}).openFile(file)).resolves.toBe("unreadable");
    expect(listener).not.toHaveBeenCalled();
  });

  it("AT-LFL-04 should post the bytes with the hash of the observed bytes and return the new time", async () => {
    const bytes = Uint8Array.of(0, 255, 10);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { headers: TIME_HEADERS }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.write(bytes, ABC)).resolves.toEqual({ lastModified: TIME });
    const init = requestAt(fetcher, "write", "POST");
    expect(new Headers(init?.headers).get("X-Grsmd-Base")).toBe(ABC_BASE);
    expect(init?.body).toEqual(bytes);
    expect(listener).not.toHaveBeenCalled();
  });

  it("AT-LFL-05 should notify before returning changed without retrying on write status 409", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 409 }));
    const file = provenFile(fetcher);
    const events: unknown[] = [];
    file.listen((failure) => events.push(failure));
    events.push(await file.write(Uint8Array.of(1), ABC));
    expect(events).toEqual(["fileChanged", "changed"]);
    expect(file.hasUnconfirmedWrite).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, "requestDenied"],
    [409, "requestUnanswered"],
    [502, "requestUnanswered"],
  ])("AT-LFL-06 should notify the listener before rejecting a read with status %i", async (status, failure) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    const file = provenFile(fetcher);
    const events: string[] = [];
    file.listen((reason) => events.push(reason));
    await expect(file.getFile().catch((error: unknown) => {
      events.push("rejected");
      throw error;
    })).rejects.toMatchObject({ name: "Error" });
    expect(events).toEqual([failure, "rejected"]);
  });

  it.each([
    [403, "requestDenied", "failed"],
    [404, "fileGone", "fileGone"],
    [500, "writeRejected", "writeUnanswered"],
    [201, "requestUnanswered", "writeUnanswered"],
  ])("AT-LFL-06a should notify before returning a write failure for status %i", async (status, notice, failure) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    const file = provenFile(fetcher);
    const events: unknown[] = [];
    file.listen((reason) => events.push(reason));
    events.push(await file.write(Uint8Array.of(1), ABC));
    expect(events).toEqual([notice, { failure }]);
    expect(file.hasUnconfirmedWrite).toBe(failure === "writeUnanswered");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("AT-LFL-06b should abort a read whose body stalls for 30 seconds", async () => {
    vi.useFakeTimers();
    const body = new ReadableStream();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers: TIME_HEADERS }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    const rejection = expect(file.getFile()).rejects.toMatchObject({ name: "Error" });
    await vi.advanceTimersByTimeAsync(0);
    const init = requestAt(fetcher, "read", "GET");
    await vi.advanceTimersByTimeAsync(29999);
    expect(listener).not.toHaveBeenCalled();
    expect(init?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2); // Why: An answer that waits already comes first, so the end of the time takes one more timer.
    await rejection;
    expect(listener.mock.calls).toEqual([["requestUnanswered"]]);
    expect(init?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AT-LFL-06c should abort an unanswered write at 30 seconds and return a failure", async () => {
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    const digest = await webcrypto.subtle.digest("SHA-256", ABC);
    vi.spyOn(webcrypto.subtle, "digest").mockResolvedValue(digest);
    vi.useFakeTimers();
    const answer = file.write(Uint8Array.of(1), ABC);
    await vi.advanceTimersByTimeAsync(0);
    const init = requestAt(fetcher, "write", "POST");
    await vi.advanceTimersByTimeAsync(29999);
    expect(listener).not.toHaveBeenCalled();
    expect(init?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2); // Why: An answer that waits already comes first, so the end of the time takes one more timer.
    await expect(answer).resolves.toEqual({ failure: "writeUnanswered" });
    expect(listener.mock.calls).toEqual([["requestUnanswered"]]);
    expect(init?.signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AT-LFL-06d should send no read and no write after the link broke or was closed, also not a write that waits for its digest", async () => {
    for (const end of ["broken", "closed"]) {
      let streamController!: ReadableStreamDefaultController<Uint8Array>;
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ start: (controller) => { streamController = controller; controller.enqueue(PROOF); } })));
      const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
      const listener = vi.fn();
      file.listen(listener);
      file.openLink();
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
      if (end === "broken") streamController.close();
      else file.closeLink();
      vi.spyOn(webcrypto.subtle, "digest").mockImplementationOnce(async () => {
        await vi.waitFor(() => expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true));
        return new ArrayBuffer(32);
      });
      const late = file.write(Uint8Array.of(2), ABC);
      await expect(late).resolves.toEqual({ failure: "failed" });
      const sent = fetcher.mock.calls.length;
      await expect(file.getFile()).rejects.toMatchObject({ name: "Error" });
      await expect(file.write(Uint8Array.of(3), ABC)).resolves.toEqual({ failure: "failed" });
      expect(fetcher).toHaveBeenCalledTimes(sent);
      expect(fetcher.mock.calls.filter(([, init]) => (init?.body as Uint8Array | undefined)?.[0] === 2), end).toEqual([]);
    }
  });

  it("AT-LFL-06e should let a write that is on its way end after the link broke", async () => {
    let answerWrite!: (response: Response) => void;
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ start: (controller) => { streamController = controller; controller.enqueue(PROOF); } })))
      .mockImplementationOnce(() => new Promise((resolve) => (answerWrite = resolve)));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    file.openLink();
    const written = file.write(Uint8Array.of(1), ABC);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    streamController.close();
    await vi.waitFor(() => expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true));
    expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(false);
    answerWrite(new Response(null, { headers: TIME_HEADERS }));
    await expect(written).resolves.toEqual({ lastModified: TIME });
  });

  it("AT-LFL-06f should take an answer that came while the page was busy past the time", async () => {
    vi.useFakeTimers();
    let answerRead!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise((resolve) => (answerRead = resolve)));
    const read = provenFile(fetcher).getFile();
    setTimeout(() => answerRead(new Response(ABC, { headers: TIME_HEADERS })), 30_000); // Why: This timer was started after the one of the request, so both are due and the time comes first.
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await read).size).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AT-LFL-07 should keep the connection and file details out of errors and console output", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const privateText = `${ORIGIN} ${LINK.key} ${NAME}`;
    const sourceError = Object.assign(new Error(privateText), { name: privateText });
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(sourceError);
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);

    await expect(file.getFile()).rejects.toMatchObject({ name: "Error", message: "The launched file could not be read." });
    expect(listener.mock.calls).toEqual([["requestUnanswered"]]);
    await expect(new LocalFileAccess({}).writeFile(file, "new", ABC)).resolves.toEqual({ failure: "writeUnanswered" });
    expect(listener.mock.calls).toEqual([["requestUnanswered"], ["requestUnanswered"]]);
    const output = logs.flatMap((log) => log.mock.calls).flat().join("\n");
    expect(output).toContain("write fail LauncherWriteFailed");
    for (const secret of [String(LINK.port), LINK.key, NAME]) expect(output).not.toContain(secret);
  });

  it("AT-LFL-07a should settle a failed write when nobody listens or the listener throws", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    const file = provenFile(fetcher);
    await expect(file.write(Uint8Array.of(1), ABC)).resolves.toEqual({ failure: "writeUnanswered" });
    file.listen(() => { throw new Error("listener failed"); });
    await expect(file.write(Uint8Array.of(1), ABC)).resolves.toEqual({ failure: "writeUnanswered" });
  });

  it("AT-LFL-08 should reject a write without observed bytes before sending a request", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const file = provenFile(fetcher);
    const events: unknown[] = [];
    file.listen((failure) => events.push(failure));
    events.push(await file.write(Uint8Array.of(1), null));
    expect(events).toEqual(["writeRejected", { failure: "failed" }]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("AT-LFL-08a should reject a write without sending when the digest fails", async () => {
    vi.spyOn(webcrypto.subtle, "digest").mockRejectedValue(new Error("digest failed"));
    const fetcher = vi.fn<typeof fetch>();
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.write(Uint8Array.of(1), ABC)).resolves.toEqual({ failure: "failed" });
    expect(listener.mock.calls).toEqual([["writeRejected"]]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("AT-LFL-09 should send an empty body and the hash of zero observed bytes", async () => {
    const empty = new Uint8Array();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { headers: TIME_HEADERS }));
    const file = provenFile(fetcher);
    await expect(file.write(empty, empty)).resolves.toEqual({ lastModified: TIME });
    const init = requestAt(fetcher, "write", "POST");
    expect(init?.body).toEqual(empty);
    expect(new Headers(init?.headers).get("X-Grsmd-Base")).toBe(EMPTY_BASE);
  });

  it("AT-LFL-09a should return an unknown time after a successful write without the time header", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.write(ABC, ABC)).resolves.toEqual({ lastModified: null });
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    ["a page next to this one", new Response(PAGE), { url: PAGE }],
    ["the same folder in other letters", new Response(PAGE.replace("a%20b", "A%20%62")), { url: PAGE.replace("a%20b", "A%20%62") }],
    ["a page of the web", new Response(PAGE.replace("file:///C:", "https://web.invalid")), "refused"],
    ["a page in another folder", new Response(PAGE.replace("a%20b", "c")), "refused"],
    ["a page below the folder", new Response(PAGE.replace(COPY_NAME, `sub/${COPY_NAME}`)), "refused"],
    ["another page in the folder", new Response(PAGE.replace(COPY_NAME, "other.html")), "refused"],
    ["more after the name", new Response(`${PAGE}#x`), "refused"],
    ["a broken address", new Response(PAGE.replace("%20", "%")), "refused"],
    ["nothing", new Response(""), "refused"],
    ["403", new Response(null, { status: 403 }), "refused"],
    ["404", new Response(null, { status: 404 }), "notFound"],
    ["500", new Response(null, { status: 500 }), "refused"],
  ])("AT-LFL-13 (INV-149) should ask for the page of a linked file, take only a page of the launcher, and tell the listener nothing (%s)", async (_case, answer, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(answer);
    const file = provenFile(fetcher, { ...LINK, folderNames: ["sub"] });
    const listener = vi.fn();
    file.listen(listener);
    expect(file.folderNames).toEqual(["sub"]);
    await expect(file.requestCopy(["sub", "\u8cc7\u6599.md"])).resolves.toEqual(expected);
    const init = requestAt(fetcher, "open", "POST");
    expect(new TextDecoder().decode(init?.body as Uint8Array<ArrayBuffer>)).toBe("sub/\u8cc7\u6599.md");
    expect(new Headers(init?.headers).get("X-Grsmd-Base")).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([
    ["one other byte", "."],
    ["the key", LINK.key],
    ["a wrong end", `${LINK.proof.slice(0, -1)}e`],
  ])("AT-LFL-16 (INV-150) should end the link and send no request when another program answers with %s", async (_case, text) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(openStream(new TextEncoder().encode(text))));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher, PAGE);
    const listener = vi.fn();
    file.listen(listener);
    file.openLink();
    const early = [file.getFile().catch(() => "failed"), file.write(ABC, ABC), file.requestCopy(["b.md"])];
    await expect(Promise.all(early)).resolves.toEqual(["failed", { failure: "failed" }, "refused"]);
    expect(listener.mock.calls).toContainEqual(["linkLost"]);
    await expect(file.write(ABC, ABC)).resolves.toEqual({ failure: "failed" });
    requestAt(fetcher, "link", "GET");
  });

  it("AT-LFL-16a should wait for complete proof and discard a write when proof arrives after 30 seconds", async () => {
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ start: (controller) => { streamController = controller; } })))
      .mockResolvedValue(new Response(null, { headers: TIME_HEADERS }));
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher, PAGE);
    file.openLink();
    const written = file.write(ABC, ABC);
    streamController.enqueue(PROOF.slice(0, 10));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(1);
    streamController.enqueue(PROOF.slice(10));
    await expect(written).resolves.toEqual({ lastModified: TIME });
    expect(fetcher).toHaveBeenCalledTimes(2);

    const digest = await webcrypto.subtle.digest("SHA-256", ABC);
    vi.spyOn(webcrypto.subtle, "digest").mockResolvedValue(digest);
    vi.useFakeTimers();
    let lateProof!: ReadableStreamDefaultController<Uint8Array>;
    const silentBody = new ReadableStream<Uint8Array>({ start: (controller) => { lateProof = controller; } });
    const silentFetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(silentBody)).mockResolvedValue(new Response(null, { headers: TIME_HEADERS }));
    const silent = new LauncherFile(new EventTurn(), LINK, NAME, silentFetcher, PAGE);
    const listener = vi.fn();
    silent.listen(listener);
    silent.openLink();
    const pending = silent.write(ABC, ABC);
    try {
      await vi.advanceTimersByTimeAsync(29_999);
      expect(listener).not.toHaveBeenCalled();
      expect(silent.hasUnconfirmedWrite).toBe(false);
      requestAt(silentFetcher, "link", "GET");
      await vi.advanceTimersByTimeAsync(2);
      await expect(pending).resolves.toEqual({ failure: "failed" });
      expect(listener.mock.calls).toEqual([["requestUnanswered"]]);
      expect(requestAt(silentFetcher, "link", "GET")?.signal?.aborted).toBe(false);
      lateProof.enqueue(PROOF);
      await vi.advanceTimersByTimeAsync(0);
      requestAt(silentFetcher, "link", "GET");
      expect(silent.hasUnconfirmedWrite).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      silent.closeLink();
    }
  });

  it.each(["docs", "\uFEFFdocs"])("AT-LFL-19 (INV-149 (7)) should preserve the name and request the correct sibling file in %j", async (folder) => {
    const block = document.createElement("script");
    const name = "\uFEFFa.md";
    block.dataset.name = Buffer.from(name).toString("base64");
    block.dataset.linkFolder = Buffer.from(folder).toString("base64");
    block.dataset.linkPort = String(LINK.port);
    block.dataset.linkKey = LINK.key;
    block.dataset.linkProof = LINK.proof;
    const launch = readLaunchBlock(block);
    expect(launch?.name).toBe(name);
    const link = launch?.launchLink;
    if (!link?.folderNames) throw new Error("The launch folder is missing");
    expect(link.folderNames).toEqual([folder]);
    const path = linkedFilePath({ folderNames: link.folderNames }, "b.md");
    if (!("names" in path)) throw new Error("The sibling link was refused");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(PAGE));
    const file = provenFile(fetcher, link);
    await expect(file.requestCopy(path.names)).resolves.toEqual({ url: PAGE });
    expect(requestAt(fetcher, "open", "POST")?.body).toEqual(new TextEncoder().encode(`${folder}/b.md`));
    file.closeLink();
  });

  it("AT-LFL-13a (INV-149) should send no request for a linked file after the link is over", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const file = new LauncherFile(new EventTurn(), LINK, NAME, fetcher);
    file.closeLink();
    expect(file.folderNames).toBeNull();
    await expect(file.requestCopy(["b.md"])).resolves.toBe("refused");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [`.grsmd-${"0a".repeat(16)}.new`, { failure: "writeUnanswered", keptIn: `.grsmd-${"0a".repeat(16)}.new` }],
    ["other.md", { failure: "writeUnanswered" }],
    [null, { failure: "writeUnanswered" }],
  ])("AT-LFL-15 should preserve only a valid recovery name for an uncertain write when the launcher gives %j", async (name, expected) => {
    const headers = new Headers(name === null ? {} : { "X-Grsmd-Kept-In": name });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 500, headers }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.write(ABC, ABC)).resolves.toEqual(expected);
    expect(listener.mock.calls).toEqual([["writeRejected"]]);
  });

  it("AT-LFL-09b should reject a successful read response without a valid timestamp", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(ABC, { headers: { "X-Grsmd-Last-Modified": "unknown" } }));
    const file = provenFile(fetcher);
    const listener = vi.fn();
    file.listen(listener);
    await expect(file.getFile()).rejects.toMatchObject({ name: "Error" });
    expect(listener.mock.calls).toEqual([["requestUnanswered"]]);
  });
});
