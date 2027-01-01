import { CONFIG } from "../config.ts";
import type { PicturePreparationFailure } from "../blockEditPorts.ts";
import { pngHeaderStatus, PNG_SIZE_HEADER_BYTES } from "../embeddedImages.ts";
import { imagePasteStateMachine } from "../imagePasteTransitions.ts";
import type { ImagePasteState } from "../imagePasteTransitions.ts";
import { selectCell } from "../stateTable.ts";
import { errorNameForLog } from "../textTransforms.ts";
import EventDispatcher from "./EventDispatcher.ts";
import type EventTurn from "./EventTurn.ts";

const messages = CONFIG.messages.picturePaste;

export type ClipboardPicture =
  | { kind: "png"; file: File }
  | { kind: "multiple" | "wrongFormat" | "unreadable" };

export type PicturePasteTarget = {
  sendPreparedPicture: (dataUrl: string) => void;
  sendPreparationFailure: (reason: PicturePreparationFailure) => void;
};

type PictureRequest = { number: number; file: File; target: PicturePasteTarget; cancellation: AbortController };
type PictureEvent =
  | { event: "imagePasted"; request: PictureRequest }
  | { event: "imagePrepared"; request: PictureRequest; dataUrl: string }
  | { event: "imagePreparationFailed"; request: PictureRequest; reason: PicturePreparationFailure; error: unknown }
  | { event: "pasteTargetLeft" };

/** Spec: INV-151 (1)-(2). */
export default class BrowserImagePaste {
  declare _turn: EventTurn;
  declare _showToast: (message: string) => void;
  declare _events: EventDispatcher<PictureEvent["event"], PictureEvent>;
  declare _currentImagePasteState: ImagePasteState;
  declare _request: PictureRequest | null;
  declare _requestNumber: number;

  /** @purity semi-pure-mutable */
  static readClipboardPicture(event: ClipboardEvent): ClipboardPicture | null {
    const data = event.clipboardData;
    if (!data || event.defaultPrevented) return null;
    // Why: An ordinary text paste can be large and needs no clipboard string copied into JavaScript here.
    const namesNoFile = data.types && !data.types.includes("Files");
    if (namesNoFile && !data.files?.length) return null;
    const items = Array.from(data.items ?? []).filter((item) => item.kind === "file" && item.type.startsWith("image/"));
    const files = Array.from(data.files ?? []).filter((file) => file.type.startsWith("image/"));
    const count = Math.max(items.length, files.length);
    if (count === 0 || data.getData("text/plain") !== "") return null;
    if (count > 1) return { kind: "multiple" };
    const file = items[0]?.getAsFile() ?? files[0] ?? null;
    if (!file) return { kind: "unreadable" };
    return file.type === "image/png" ? { kind: "png", file } : { kind: "wrongFormat" };
  }

  // Section: non-pure

  /** @purity non-pure */
  constructor(turn: EventTurn, showToast: (message: string) => void) {
    this._turn = turn;
    this._showToast = showToast;
    this._currentImagePasteState = "idle";
    this._request = null;
    this._requestNumber = 0;
    this._events = new EventDispatcher(turn, (event, input) => this._step(event, input));
  }

  /** @purity non-pure */
  pastePicture(event: ClipboardEvent, captureTarget: () => PicturePasteTarget | null): boolean {
    const picture = BrowserImagePaste.readClipboardPicture(event);
    if (!picture) return false;
    event.preventDefault();
    if (picture.kind !== "png") {
      this._showToast(messages[picture.kind]);
      return true;
    }
    if (picture.file.size > CONFIG.edit.picturePasteMaxBytes) {
      this._showToast(messages.tooLarge);
      return true;
    }
    const target = captureTarget();
    if (target === null) {
      this._showToast(messages.openBlock);
      return true;
    }
    const request = { number: ++this._requestNumber, file: picture.file, target, cancellation: new AbortController() };
    this._events.post("imagePasted", { event: "imagePasted", request });
    return true;
  }

  /** @purity non-pure */
  leaveTarget() {
    this._turn.run(() => this._events.post("pasteTargetLeft"));
  }

  /** @purity non-pure */
  _step(event: PictureEvent["event"], input: PictureEvent | null) {
    const request = this._request;
    const isCurrentRequest = input !== null && "request" in input && input.request === request;
    const next = selectCell(imagePasteStateMachine[event][this._currentImagePasteState], () => isCurrentRequest);
    if (!next) return;
    this._currentImagePasteState = next.to as ImagePasteState;
    if (next.to === "idle") this._request = null;
    switch (next.actions[0]) {
      case "preparePicture":
        if (input?.event !== "imagePasted") throw new Error("A picture paste has no request");
        this._request = input.request;
        this._preparePicture(input.request);
        return;
      case "tellBusy":
        this._showToast(messages.busy);
        return;
      case "sendPicture":
        if (input?.event !== "imagePrepared") throw new Error("A prepared picture has no data");
        input.request.target.sendPreparedPicture(input.dataUrl);
        return;
      case "sendReadFailure":
        if (input?.event !== "imagePreparationFailed") throw new Error("A picture read failed without a result");
        const requestNumber = input.request.number;
        if (input.reason === "unreadable") console.warn(`Preparing pasted picture ${requestNumber} failed:`, errorNameForLog(input.error));
        input.request.target.sendPreparationFailure(input.reason);
        return;
      case "cancelPreparation":
        request?.cancellation.abort();
        return;
      default:
        throw new Error(`Unknown picture paste action: ${next.actions[0]}`);
    }
  }

  /** @purity non-pure */
  _preparePicture(request: PictureRequest) {
    const requestNumber = request.number;
    const failed = (reason: PicturePreparationFailure, error: unknown) =>
      this._events.post("imagePreparationFailed", { event: "imagePreparationFailed", request, reason, error });
    /** @purity non-pure */
    const prepared = this._turn.entry((result: string | { kind: "tooLarge" }) => {
      if (typeof result !== "string") return failed(result.kind, null);
      this._events.post("imagePrepared", { event: "imagePrepared", request, dataUrl: result });
    });
    void this._readPng(request.file, request.cancellation.signal)
      .then(prepared, this._turn.entry((error: unknown) => failed("unreadable", error)))
      .catch((error: unknown) => console.error(`Handling the result of pasted picture ${requestNumber} failed:`, errorNameForLog(error)));
  }

  /** Spec: INV-151 (2). @purity non-pure */
  async _readPng(file: File, signal: AbortSignal): Promise<string | { kind: "tooLarge" }> {
    signal.throwIfAborted();
    const header = await this._readBlob(file.slice(0, PNG_SIZE_HEADER_BYTES), signal, "header");
    signal.throwIfAborted();
    if (typeof header === "string") throw new Error("PNG header read did not return bytes");
    const status = pngHeaderStatus(new Uint8Array(header), CONFIG.edit.picturePasteMaxPixels);
    if (status === "invalid") throw new Error("Invalid pasted PNG header");
    if (status === "tooLarge") return { kind: status };
    const dataUrl = await this._readBlob(file, signal, "dataUrl");
    signal.throwIfAborted();
    if (typeof dataUrl !== "string") throw new Error("PNG read did not return a data URL");
    await this._decodePicture(dataUrl, signal);
    signal.throwIfAborted();
    return dataUrl;
  }

  /** @purity non-pure */
  async _readBlob(blob: Blob, signal: AbortSignal, kind: "header" | "dataUrl"): Promise<string | ArrayBuffer> {
    signal.throwIfAborted();
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      /** @purity non-pure */
      return await new Promise<string | ArrayBuffer>((resolve, reject) => {
        /** @purity non-pure */
        reader.onload = () => {
          if (reader.result === null) reject(new Error(`PNG ${kind} read returned no result`));
          else resolve(reader.result);
        };
        reader.onerror = () => reject(reader.error ?? new Error(`PNG ${kind} read failed`));
        reader.onabort = () => reject(new Error(`PNG ${kind} read aborted`));
        if (kind === "header") reader.readAsArrayBuffer(blob);
        else reader.readAsDataURL(blob);
      });
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  /** @purity non-pure */
  async _decodePicture(dataUrl: string, signal: AbortSignal): Promise<void> {
    const image = new Image();
    const release = () => image.removeAttribute("src");
    signal.addEventListener("abort", release, { once: true });
    try {
      image.src = dataUrl;
      await image.decode();
    } finally {
      signal.removeEventListener("abort", release);
      release();
    }
  }
}
