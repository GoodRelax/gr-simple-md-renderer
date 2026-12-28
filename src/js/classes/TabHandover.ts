// Spec: INV-149, 5.32.
// Summary: The framework shall pass one linked file through a private, short-lived channel between two tabs.

import { CONFIG } from "../config.ts";
import { isLinkedDocumentPath } from "../linkedFilePath.ts";
import type FolderAccess from "./FolderAccess.ts";
import type { LinkedFile, SharedPlace } from "./FolderAccess.ts";

type Delivery = { file: File; names: string[]; folder?: FileSystemDirectoryHandle; handle?: FileSystemFileHandle };
type Received = { file: File; place: SharedPlace | null };
type OpenReceived = (file: File, place: SharedPlace | null, stopWaiting: () => void) => Promise<void>;

/**
 * Spec: INV-149.
 * Summary: The function shall accept a file with its relative names and either both handles or neither.
 * @purity semi-pure-immutable
 */
function deliveryOf(value: unknown): Received | null {
  if (!value || typeof value !== "object") return null;
  const { file, names, folder, handle } = value as Partial<Delivery>;
  if (!(file instanceof File) || !isLinkedDocumentPath(names)) return null;
  if (names.at(-1) !== file.name) return null;
  const keys = Object.keys(value);
  if (keys.length === 2) return { file, place: null };
  if (keys.length !== 4 || folder?.kind !== "directory") return null;
  if (handle?.kind !== "file" || handle.name !== file.name) return null;
  const hasMethods = typeof folder.resolve === "function" && typeof folder.getFileHandle === "function" && typeof handle.getFile === "function";
  if (!hasMethods) return null;
  return { file, place: { folder, handle, names } };
}

/**
 * Spec: INV-149.
 * Summary: The function shall close a channel on the first accepted answer, an error, or the deadline, including when a background timer ran late.
 * @purity non-pure
 */
function exchange<Answer>(
  channel: BroadcastChannel,
  accept: (value: unknown) => Answer | null | Promise<Answer | null>,
  acknowledge?: (answer: Answer) => void,
) {
  const timeout = CONFIG.linkedDocuments.handoverTimeoutMs;
  const until = performance.now() + timeout;
  let stop!: () => void;
  /** @purity non-pure */
  const answer = new Promise<Answer | null>((resolve) => {
    let ended = false;
    let retried = false;
    let pending: Promise<void> | null = null;
    /** @purity non-pure */
    const finish = (value: Answer | null) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      channel.onmessage = null;
      channel.onmessageerror = null;
      channel.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeout);
    stop = () => finish(null);
    /** @purity non-pure */
    const take = (value: Answer | null) => {
      if (ended) return;
      if (performance.now() >= until) return finish(null);
      if (value === null) return;
      acknowledge?.(value);
      finish(value);
    };
    /** @purity non-pure */
    const check = (data: unknown) => {
      if (ended) return;
      if (performance.now() >= until) return finish(null);
      try {
        const value = accept(data);
        if (value instanceof Promise) return value.then(take).catch(stop);
        take(value);
      } catch {
        stop();
      }
    };
    /** @purity non-pure */
    channel.onmessage = (event: MessageEvent<unknown>) => {
      pending = pending ? pending.then(() => check(event.data)) : (check(event.data) ?? null);
    };
    if (!acknowledge) return;
    /** @purity non-pure */
    channel.onmessageerror = () => {
      if (ended || retried) return;
      if (performance.now() >= until) return finish(null);
      retried = true;
      try {
        channel.postMessage("fileOnly");
      } catch {
        finish(null);
      }
    };
    try {
      channel.postMessage("ready");
    } catch {
      finish(null);
    }
  });
  return { answer, stop };
}

/**
 * Spec: INV-149.
 * Summary: The class shall open the original page with a random fragment and deliver the linked file once.
 */
export default class TabHandover {
  declare _original: string | null;

  /**
   * Spec: INV-149.
   * @purity non-pure
   */
  constructor(original: string | null) {
    this._original = original;
  }

  /**
   * Spec: INV-149.
   * @purity semi-pure-immutable
   */
  get hasOriginal(): boolean {
    return this._original !== null;
  }

  /**
   * Spec: INV-149.
   * Why: Only this kind of opening needs the return value of window.open to detect a blocked tab.
   * @purity non-pure
   */
  openLinkedTab() {
    if (!this._original) return null;
    let channel: BroadcastChannel | null = null;
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const name = `grsmd-link-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const address = new URL(this._original);
      address.hash = name;
      channel = new BroadcastChannel(name);
      if (window.open(address.href, "_blank")) return this._sendOnce(channel);
      channel.close();
      return null;
    } catch {
      channel?.close();
      return null;
    }
  }

  /**
   * Spec: INV-149.
   * Why: A browser may reject the handles at the send or at the receiving end, so the channel stays alive until the acknowledgement.
   * @purity non-pure
   */
  _sendOnce(channel: BroadcastChannel) {
    type PendingDelivery = { delivery: Delivery; isCurrent: (() => boolean) | null };
    let stage: "waiting" | "ready" | "sent" | "plain" = "waiting";
    let plain: Pick<Delivery, "file" | "names"> | null = null;
    let canRetry: (() => boolean) | null = null;
    let finished = false;
    let submit!: (pending: PendingDelivery | null) => void;
    /** @purity non-pure */
    const prepared = new Promise<PendingDelivery | null>((resolve) => { submit = resolve; });
    /** Spec: INV-149. @purity non-pure */
    const post = (pending: PendingDelivery | null) => {
      if (finished) return;
      try {
        if (!pending || pending.isCurrent?.() === false) {
          channel.postMessage("cancelled");
          stop();
          return;
        }
        const { delivery, isCurrent } = pending;
        canRetry = isCurrent;
        const { file, names } = delivery;
        plain = { file, names };
        stage = "sent";
        try {
          channel.postMessage(delivery);
        } catch {
          stage = "plain";
          channel.postMessage(plain);
        }
      } catch {
        stop();
      }
    };
    /** @purity non-pure */
    const accept = (message: unknown): boolean | null => {
      if (message === "ready" && stage === "waiting") {
        stage = "ready";
        void prepared.then(post);
        return null;
      }
      if (message === "fileOnly" && stage === "sent") {
        if (canRetry?.() === false) {
          post(null);
          return null;
        }
        stage = "plain";
        channel.postMessage(plain);
        return null;
      }
      const sent = stage === "sent" || stage === "plain";
      return message === "received" && sent ? true : null;
    };
    const { answer, stop } = exchange(channel, accept);
    /** @purity non-pure */
    const delivered = answer.then((value) => {
      finished = true;
      plain = null;
      return value === true;
    });
    return {
      /** Spec: INV-149. @purity non-pure */
      handOver: (folder: FileSystemDirectoryHandle, names: string[], { file, handle }: LinkedFile, isCurrent: (() => boolean) | null = null) => {
        const delivery = { file, names: [...names.slice(0, -1), file.name], folder, handle };
        submit({ delivery, isCurrent });
        return delivered;
      },
      cancel: () => submit(null),
    };
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall acknowledge one valid delivery before opening it with the same checks as a drop.
   * Why: The opening tab must be free to close while the user is answering the encoding dialog.
   * @purity non-pure
   */
  async receive(
    channel: BroadcastChannel,
    folders: FolderAccess,
    toasts: HTMLElement | null,
    open: OpenReceived,
    canClose: () => boolean,
  ): Promise<void> {
    const waiting = document.createElement("div");
    waiting.className = "toast";
    waiting.textContent = CONFIG.messages.linkedDocuments.opening;
    toasts?.appendChild(waiting);
    try {
      /** @purity non-pure */
      const accept = async (message: unknown): Promise<Received | "cancelled" | null> => {
        if (message === "cancelled") return message;
        const received = deliveryOf(message);
        if (!received?.place) return received;
        const place = await folders.readablePlace(received.place);
        return place === "inconsistent" ? null : { file: received.file, place };
      };
      /** @purity non-pure */
      const acknowledge = (received: Received | "cancelled") => {
        if (received !== "cancelled") channel.postMessage("received");
      };
      const { answer } = exchange(channel, accept, acknowledge);
      const received = await answer;
      if (!received || received === "cancelled") {
        if (canClose()) window.close();
        return;
      }
      await open(received.file, received.place, () => waiting.remove());
    } finally {
      waiting.remove();
    }
  }
}
