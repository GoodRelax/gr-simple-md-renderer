import { CONFIG } from "../config.ts";
import { isCopyBeside } from "../linkedFilePath.ts";
import type { LaunchedFile, LauncherAddress, LauncherLinkFailure, LinkedCopy } from "../launcherLink.ts";
import type { WriteFailure } from "../savingPorts.ts";
import EventTimer from "./EventTimer.ts";
import type EventTurn from "./EventTurn.ts";

type FileRequest = "read" | "write";
type BoundedRequest = FileRequest | "open";
type FileAnswer = { readonly status: number; readonly lastModified: number | null; readonly bytes: ArrayBuffer | null; readonly keptIn: string | null };
type WriteAnswer = { lastModified: number | null } | WriteFailure | "changed";

const LINK_KEY_HEADER = "X-Grsmd-Key";
const BASE_HEADER = "X-Grsmd-Base";
const LAST_MODIFIED_HEADER = "X-Grsmd-Last-Modified";
const KEPT_IN_HEADER = "X-Grsmd-Kept-In";
const KEPT_NAME = /^\.grsmd-[0-9a-f]{32}\.new$/;

const failureByRequestStatus: Record<FileRequest, Readonly<Partial<Record<number, LauncherLinkFailure | null>>>> = {
  read: { 403: "requestDenied", 404: "fileGone", 500: null },
  write: { 403: "requestDenied", 404: "fileGone", 409: "fileChanged", 500: "writeRejected" },
};

/** @purity pure */
const lastModifiedOf = (value: string | null) => {
  const lastModifiedMs = value !== null && /^-?\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(lastModifiedMs) ? lastModifiedMs : null;
};

/** Spec: INV-150, 11-z. */
export default class LauncherFile implements LaunchedFile {
  readonly kind = "file";
  readonly isLaunched = true;
  readonly name: string;
  readonly folderNames: readonly string[] | null;

  readonly #turn: EventTurn;
  readonly #origin: string;
  readonly #key: string;
  readonly #proof: string;
  readonly #fetcher: typeof fetch;
  readonly #pageUrl: string;
  readonly #isProven: Promise<boolean>;
  #settleProof!: (isProven: boolean) => void;
  #answered = "";
  #linkController: AbortController | null = null;
  #listener: ((failure: LauncherLinkFailure) => void) | null = null;
  readonly #unconfirmedWrites = new Set<symbol>();

  /**
   * Spec: INV-22, INV-150 (4), 5.33.
   * @purity semi-pure-mutable
   */
  get hasUnconfirmedWrite(): boolean {
    return this.#unconfirmedWrites.size !== 0;
  }

  // Section: non-pure

  /** @purity non-pure */
  constructor(turn: EventTurn, link: LauncherAddress, name: string, fetcher: typeof fetch = (...args) => fetch(...args), pageUrl = location.href.split(/[?#]/)[0]) {
    this.#turn = turn;
    this.#origin = `http://127.0.0.1:${link.port}`;
    this.#key = link.key;
    this.#proof = link.proof;
    this.#fetcher = fetcher;
    this.#pageUrl = pageUrl;
    this.#isProven = new Promise((resolve) => (this.#settleProof = resolve));
    this.name = name;
    this.folderNames = link.folderNames ?? null;
  }

  /** @purity non-pure */
  listen(listener: (failure: LauncherLinkFailure) => void): void {
    this.#listener = listener;
  }

  /**
   * Why: A page follows one link (11-z), so a link that was opened or closed before stays as it is.
   * @purity non-pure
   */
  openLink(): void {
    if (this.#linkController !== null) return;
    this.#linkController = new AbortController();
    void this.#watchLink(this.#linkController);
  }

  /** @purity non-pure */
  closeLink(): void {
    this.#linkController ??= new AbortController();
    this.#linkController.abort();
    this.#settleProof(false);
  }

  /** @purity non-pure */
  async getFile(): Promise<File> {
    const answer = await this.#requestFile("read", { method: "GET" });
    const hasReadFile = answer?.status === 200 && answer.bytes !== null && answer.lastModified !== null;
    if (hasReadFile) {
      return new File([answer.bytes], this.name, { lastModified: answer.lastModified });
    }

    const failure = failureByRequestStatus.read[answer?.status ?? 0];
    if (failure !== null) this.#tellFailure(failure ?? "requestUnanswered");
    if (failure === "fileGone") throw new DOMException("", "NotFoundError");
    throw new Error("The launched file could not be read.");
  }

  /** @purity non-pure */
  async write(bytes: Uint8Array, seenBytes: Uint8Array | null): Promise<WriteAnswer> {
    if (seenBytes === null) {
      this.#tellFailure("writeRejected");
      return { failure: "failed" };
    }

    let body: Uint8Array<ArrayBuffer>;
    let base: string;
    try {
      body = new Uint8Array(bytes);
      const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(seenBytes));
      base = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch {
      this.#tellFailure("writeRejected");
      return { failure: "failed" };
    }

    const write = Symbol();
    const answer = await this.#requestFile("write", { method: "POST", headers: { [BASE_HEADER]: base }, body }, () => void this.#unconfirmedWrites.add(write));
    // Why: A 500 can follow replacement even when the helper cannot verify the displaced file.
    if (answer && [200, 403, 404, 409].includes(answer.status)) this.#unconfirmedWrites.delete(write);
    if (answer?.status === 200) return { lastModified: answer.lastModified };

    const failure = failureByRequestStatus.write[answer?.status ?? 0] ?? "requestUnanswered";
    this.#tellFailure(failure);
    if (failure === "fileChanged") return "changed";
    if (failure === "fileGone") return { failure };
    return { failure: this.#unconfirmedWrites.has(write) ? "writeUnanswered" : "failed", ...(answer?.keptIn ? { keptIn: answer.keptIn } : {}) };
  }

  /**
   * Spec: INV-149 (7).
   * Why: No answer tells the listener anything, because the link and the saving of this file go on without the linked one.
   * @purity non-pure
   */
  async requestCopy(names: readonly string[]): Promise<LinkedCopy> {
    const answer = await this.#requestFile("open", { method: "POST", body: new TextEncoder().encode(names.join("/")) });
    if (answer?.status === 404) return "notFound";
    if (answer?.status !== 200 || answer.bytes === null) return "refused";
    const url = new TextDecoder().decode(answer.bytes);
    return isCopyBeside(url, this.#pageUrl) ? { url } : "refused"; // Why: The launcher puts each page that it makes next to this one.
  }

  /** @purity non-pure */
  async #watchLink(controller: AbortController): Promise<void> {
    const { signal } = controller;
    try {
      const answer = await this.#request("link", signal, { method: "GET" });
      if (answer.status === 200 && answer.body !== null) {
        await answer.body.pipeTo(new WritableStream({ write: (bytes) => this.#checkProof(bytes) }), { signal });
      }
    } catch {
      // Why: A stream that fails is a lost link, as a stream that ends.
    }
    this.#settleProof(false);
    if (signal.aborted) return; // Why: The page closed the link itself.
    controller.abort();
    this.#tellFailure("linkLost");
  }

  /**
   * Why: The launcher can have ended before the page began, and another program can have its port. The throw ends the link before the page asks for or sends any content.
   * @purity non-pure
   */
  #checkProof(bytes: Uint8Array): void {
    if (this.#answered === this.#proof) return;
    this.#answered += new TextDecoder("latin1").decode(bytes.subarray(0, this.#proof.length - this.#answered.length));
    if (!this.#proof.startsWith(this.#answered)) throw new Error("Another program answered.");
    if (this.#answered === this.#proof) this.#settleProof(true);
  }

  /** @purity non-pure */
  #tellFailure(failure: LauncherLinkFailure): void {
    try {
      void Promise.resolve(this.#listener?.(failure)).catch(() => null);
    } catch {
      // Why: A listener failure cannot change the result of the file operation.
    }
  }

  /**
   * Summary: The method shall return the answer, or null when no whole answer comes in time or the link is over.
   * Why: The helper can still answer for some seconds after the link broke, but the page tells the user that direct saving stopped, so nothing more may go out.
   * Why: The time runs until the last byte, because a read can stall after the response headers arrive.
   * @purity non-pure
   */
  async #requestFile(path: BoundedRequest, options: RequestInit, noteSent?: () => void): Promise<FileAnswer | null> {
    if (this.#linkController?.signal.aborted) return null;
    const controller = new AbortController();
    let endWait!: () => void;
    const timeout = new Promise<null>((resolve) => (endWait = () => resolve(null)));
    const timer = new EventTimer(this.#turn, () => this.#turn.add(endWait), { yieldsToMessages: true });
    this.#turn.run(() => timer.start(CONFIG.launcherLink.requestTimeoutMs));
    try {
      return await Promise.race([this.#readAnswer(path, controller.signal, options, noteSent), timeout]);
    } catch {
      return null;
    } finally {
      this.#turn.run(() => timer.stop());
      controller.abort();
    }
  }

  /** @purity non-pure */
  async #readAnswer(path: BoundedRequest, signal: AbortSignal, options: RequestInit, noteSent?: () => void): Promise<FileAnswer | null> {
    const canSend = await this.#isProven && !this.#linkController?.signal.aborted && !signal.aborted;
    if (!canSend) return null;
    const pending = this.#request(path, signal, options);
    noteSent?.();
    const response = await pending;
    const lastModified = lastModifiedOf(response.headers.get(LAST_MODIFIED_HEADER));
    const bytes = path !== "write" && response.status === 200 ? await response.arrayBuffer() : null;
    const name = response.headers.get(KEPT_IN_HEADER) ?? "";
    return { status: response.status, lastModified, bytes, keptIn: KEPT_NAME.test(name) ? name : null };
  }

  /** @purity non-pure */
  #request(path: BoundedRequest | "link", signal: AbortSignal, options: RequestInit): Promise<Response> {
    const headers = new Headers(options.headers);
    headers.set(LINK_KEY_HEADER, this.#key);
    const fetcher = this.#fetcher;
    return fetcher(`${this.#origin}/${path}`, {
      ...options,
      headers,
      signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
  }
}
