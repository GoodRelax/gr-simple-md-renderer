// Spec: INV-149, 5.32.
// Summary: The framework shall pass one linked file through a private, short-lived channel between two tabs.

import { CONFIG } from "../config.ts";
import { deliveryOf } from "../domLinkedFiles.ts";
import type { Delivery, Received } from "../domLinkedFiles.ts";
import { linkedDeliveryStateMachine, linkedReceiptStateMachine, runLinkedTransition } from "../runLinkedTransitions.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { StateTable } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import EventTurn from "./EventTurn.ts";
import type FolderAccess from "./FolderAccess.ts";
import type { LinkedFile, SharedPlace } from "./FolderAccess.ts";

type OpenReceived = (file: File, place: SharedPlace | null, stopWaiting: () => void) => Promise<void>;

// Section: non-pure

/**
 * Spec: 11-u, 11-v, 11-p.
 * Why: A background tab can receive a message or finish a file read before its overdue timer runs.
 * @purity non-pure
 */
function exchange<Answer, Input>(
  turn: EventTurn,
  channel: BroadcastChannel,
  table: StateTable,
  initial: string,
  sendFailure: string,
  isGuardTrue: (guard: string, input: Input | null) => boolean,
  runAction: (action: string, input: Input | null) => void,
) {
  const timeoutMs = CONFIG.linkedDocuments.handoverTimeoutMs;
  const deadlineMs = performance.now() + timeoutMs;
  const owner = { currentLinkedState: initial };
  let settle!: (value: Answer) => void;
  /** @purity non-pure */
  const answer = new Promise<Answer>((resolve) => { settle = resolve; });
  /** @purity non-pure */
  const events = new EventDispatcher<string, Input>(turn, (event, input) =>
    runLinkedTransition(table, owner, event, (guard) => isGuardTrue(guard, input), (action) => runAction(action, input)));
  /** @purity non-pure */
  const post = turn.entry((event: string, input: Input | null = null) => {
    if (performance.now() >= deadlineMs) events.post("handoverTimerElapsed");
    else events.post(event, input);
  });
  const timer = new EventTimer(turn, () => post("handoverTimerElapsed"));
  turn.run(() => timer.start(timeoutMs));

  /** @purity non-pure */
  const sendMessage = (message: unknown, hasHandles = false): boolean => {
    try {
      channel.postMessage(message);
      return true;
    } catch (error) {
      console.error(`Linked ${sendFailure}`, errorNameForLog(error));
      post(hasHandles ? "handlesRefused" : "channelFailed");
      return false;
    }
  };

  /** @purity non-pure */
  const finish = (value: Answer) => {
    timer.stop();
    channel.onmessage = null;
    channel.onmessageerror = null;
    channel.close();
    settle(value);
  };
  return { answer, post, sendMessage, finish };
}

/**
 * Spec: INV-149.
 * Summary: The class shall open the original page with a random fragment and deliver the linked file once.
 */
export default class TabHandover {
  declare _original: string | null;
  declare _turn: EventTurn;
  _lastTabNumber = 0;

  /** Spec: INV-149, 11-u, 11-v. @purity non-pure */
  constructor(original: string | null, turn = new EventTurn()) {
    this._original = original;
    this._turn = turn;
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
    const tabNumber = ++this._lastTabNumber;
    let channel: BroadcastChannel | null = null;
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const name = `grsmd-link-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const address = new URL(this._original);
      address.hash = name;
      channel = new BroadcastChannel(name);
      if (window.open(address.href, "_blank")) return this._sendOnce(channel, tabNumber);
      channel.close();
      return null;
    } catch (error) {
      console.error(`Linked tab ${tabNumber} opening failed`, errorNameForLog(error));
      channel?.close();
      return null;
    }
  }

  /**
   * Spec: INV-149 (7).
   * Summary: The method shall open the page that the launcher made for a linked file, and return false when the browser blocked the tab.
   * @purity non-pure
   */
  openCopy(url: string): boolean {
    const tabNumber = ++this._lastTabNumber;
    try {
      return window.open(url, "_blank") !== null;
    } catch (error) {
      console.error(`Linked tab ${tabNumber} opening of the copy failed`, errorNameForLog(error));
      return false;
    }
  }

  /**
   * Spec: INV-149.
   * Why: A browser may reject the handles at the send or at the receiving end, so the channel stays alive until the acknowledgement.
   * @purity non-pure
   */
  _sendOnce(channel: BroadcastChannel, tabNumber: number) {
    type PendingDelivery = { delivery: Delivery; isCurrent: (() => boolean) | null };
    let pending: PendingDelivery | null = null;
    const { answer: delivered, post, sendMessage, finish } = exchange<boolean, PendingDelivery>(
      this._turn, channel, linkedDeliveryStateMachine, "waitingForReceiver", `channel send for tab ${tabNumber} failed`,
      (_guard, input) => (input ?? pending)?.isCurrent?.() !== false,
      /** @purity non-pure */
      (action, input): void => {
        switch (action) {
          case "keepDelivery": pending = input; return;
          case "sendWithHandles": sendMessage(pending!.delivery, true); return;
          case "sendFileOnly": {
            const { file, names } = pending!.delivery;
            sendMessage({ file, names });
            return;
          }
          case "sendCanceled": sendMessage("cancelled"); return;
          case "finishDelivered":
          case "finishUndelivered":
            pending = null;
            finish(action === "finishDelivered");
            return;
          default: throw new Error("Unknown linked delivery action");
        }
      },
    );
    /** @purity non-pure */
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === "ready") post("receiverReadied");
      if (data === "fileOnly") post("fileOnlyRequested");
      if (data === "received") post("receiptConfirmed");
    };
    return {
      delivered,
      /** Spec: INV-149. @purity non-pure */
      handOver: (folder: FileSystemDirectoryHandle, names: string[], { file, handle }: LinkedFile, isCurrent: (() => boolean) | null = null) => {
        const delivery = { file, names: [...names.slice(0, -1), file.name], folder, handle };
        post("deliveryRequested", { delivery, isCurrent });
        return delivered;
      },
      cancel: () => post("openingCanceled"),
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
      const received = await this._receiveOnce(channel, folders);
      if (!received) {
        if (canClose()) window.close();
        return;
      }
      // Why: The document can be open already, so a word that the file cannot be read would be wrong.
      await open(received.file, received.place, () => waiting.remove()).catch(/** @purity non-pure */ (error: unknown) => {
        console.error("Opening the linked document failed:", errorNameForLog(error));
      });
    } finally {
      waiting.remove();
    }
  }

  /** Spec: 11-v. @purity non-pure */
  _receiveOnce(channel: BroadcastChannel, folders: FolderAccess): Promise<Received | null> {
    type Message = Received | "cancelled";
    type Input = Message | "inconsistent";
    const held: Message[] = [];
    let candidate: Received | null = null;

    /** @purity pure */
    const isGuardTrue = (guard: string, input: Input | null) => {
      if (!input || typeof input === "string") return false;
      const hasPlace = input.place !== null;
      return guard === "hasPlace" || guard === "isPlaceUsable" ? hasPlace : !hasPlace;
    };

    const { answer, post, sendMessage, finish } = exchange<Received | null, Input>(
      this._turn, channel, linkedReceiptStateMachine, "waitingForDelivery", "receipt send failed", isGuardTrue,
      /** @purity non-pure */
      (action, input): void => {
        switch (action) {
          case "checkPlace": {
            const { file, place } = input as Received;
            folders.readUsablePlace(place!).then((checked) =>
              post("placeChecked", checked === "inconsistent" ? checked : { file, place: checked }),
            ).catch(/** @purity non-pure */ (error) => {
              console.error("Linked receipt check failed", errorNameForLog(error));
              post("channelFailed");
            });
            return;
          }
          case "holdMessage":
            if (input && input !== "inconsistent") held.push(input);
            return;
          case "takeHeldMessage":
            if (held.length) take(held.shift()!);
            return;
          case "requestFileOnly": sendMessage("fileOnly"); return;
          case "forgetPlace": candidate = { file: (input as Received).file, place: null }; return;
          case "confirmReceipt":
            candidate ??= input as Received;
            if (sendMessage("received")) post("receiptSent");
            return;
          case "finishReceived":
          case "finishUnreceived":
            held.length = 0;
            finish(action === "finishReceived" ? candidate : null);
            candidate = null;
            return;
          default: throw new Error("Unknown linked receipt action");
        }
      },
    );
    const take = (message: Message | null): void => post(message === "cancelled" ? "openingCanceled" : "deliveryArrived", message);
    channel.onmessage = ({ data }: MessageEvent<unknown>) => take(data === "cancelled" ? data : deliveryOf(data));
    channel.onmessageerror = () => post("messageUnreadable");
    sendMessage("ready");
    return answer;
  }
}
