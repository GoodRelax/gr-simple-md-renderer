// Spec: 11-t, 11-u, 11-v.

import { cell, choice, row, selectCell, UNEXPECTED } from "./stateTable.ts";
import type { StateTable, TableEntry } from "./stateTable.ts";

type Cells = (TableEntry | null)[];

const end = cell("ended", []);
const cancel = cell("ended", ["cancelTab"]);
const blocked = cell("ended", ["tellNoNewTab"]);
const unanswered = cell("ended", ["tellNoAnswer"]);
const refused = cell("ended", ["tellNoFolderSelected"]);
const wrong = cell("ended", ["tellWrongFolder", "cancelTab"]);
const unreadable = cell("ended", ["tellCannotRead"]);
const failed = cell("ended", ["tellCannotRead", "cancelTab"]);
const unsafe = cell("ended", ["tellPathProblem", "cancelTab"]);
const choose = cell("choosingFolder", ["chooseFolder"]);
const inside = ["openTab", "readTarget"];
const outside = ["cancelTab", "askHigher"];

/** @purity semi-pure-immutable */
const located = (keep: string) => choice(
  cell("readingTarget", [keep, ...inside], "isInside"), cell("askingHigherFolder", [keep, ...outside], "isOutside"),
  cell("ended", [keep, ...unsafe.actions]));

/** @purity pure */
const opening = (...cells: Cells) => row([
  "starting", "checkingKeptFolder", "choosingFolder", "locatingSource", "askingHigherFolder",
  "choosingHigherFolder", "locatingKeptFolder", "readingTarget", "deliveringFile", "askingLauncher", "ended"], cells);

const byFolder = [
  cell("readingTarget", inside, "hasBaseOfSource&&isInside"),
  cell("askingHigherFolder", outside, "hasBaseOfSource&&isOutside"),
  cell("ended", [...unsafe.actions], "hasBaseOfSource&&isUnsafe"),
  cell("checkingKeptFolder", ["matchSource"], "hasBaseOfOther"),
  choose,
];
const outsideLauncher = byFolder.map(({ to, actions, guard }) =>
  guard ? cell(to, [...actions], `isOutsideLauncherFolder&&${guard}`) : choose);
const withoutLauncher = choice(cell("ended", ["tellNotOpened"], "hasNoFolderChoice"), ...byFolder);

export const linkedOpeningStateMachine = Object.freeze({
  linkFollowed: opening(choice(cell("askingLauncher", ["askLauncher"], "isInLauncherFolder"), ...outsideLauncher)),
  copyMade: opening(null, null, null, null, null, null, null, null, null, cell("ended", ["openCopy"])),
  copyRefused: opening(null, null, null, null, null, null, null, null, null, withoutLauncher),
  sourceLocated: opening(null, located("keepCheckedBase"), null, located("keepChosenBase"), null, null, choice(
    cell("readingTarget", ["readTarget"], "isInside"),
    cell("ended", [...failed.actions], "isOutside"),
    unsafe,
  )),
  sourceMissing: opening(null, choose, null, wrong, null, null, wrong),
  higherAccepted: opening(null, null, null, null, cell("choosingHigherFolder", ["chooseFolder"])),
  higherDeclined: opening(null, null, null, null, end),
  folderChosen: opening(null, null, cell("locatingSource", ["openTab", "matchSource"]), null, null,
    cell("locatingKeptFolder", ["openTab", "resolveKeptFolder"])),
  folderDeclined: opening(null, null, refused, null, null, refused),
  tabBlocked: opening(null, null, null, blocked, null, null, blocked, blocked),
  targetRead: opening(null, null, null, null, null, null, null, cell("deliveringFile", ["keepHigherBase", "sendFile"])),
  targetMissing: opening(null, null, null, null, null, null, null, cell("ended", ["tellNotFound", "cancelTab"]), null,
    cell("ended", ["tellNotFound"])),
  accessFailed: opening(null, choose, unreadable, failed, null, unreadable, failed,
    cell("ended", ["forgetBase", "tellCannotRead", "cancelTab"]), null, withoutLauncher),
  deliveryEnded: opening(null, null, null, unanswered, null, null, unanswered, unanswered,
    choice(cell("ended", [], "isDelivered"), unanswered)),
  folderPathCopied: opening(null, null, cell("choosingFolder", ["pickFolder"]), null, null, cell("choosingHigherFolder", ["pickFolder"])),
  folderPathNotCopied: opening(null, null, cell("choosingFolder", ["tellCopyFailed", "pickFolder"]), null, null,
    cell("choosingHigherFolder", ["tellCopyFailed", "pickFolder"])),
  stepFailed: opening(failed, failed, failed, failed, failed, failed, failed, failed, failed, failed),
  sourceDocumentReplaced: opening(end, end, end, cancel, end, end, cancel, cancel, cancel, end),
});

const undelivered = cell("ended", ["finishUndelivered"]);
const delivered = cell("ended", ["finishDelivered"]);
const canceled = cell("ended", ["sendCanceled", "finishUndelivered"]);
const waiting = cell("canceledBeforeReady", []);
const retry = cell("sentFileOnly", ["sendFileOnly"]);

/** @purity pure */
const delivery = (...cells: Cells) => row([
  "waitingForReceiver", "receiverReady", "filePrepared", "canceledBeforeReady", "sentWithHandles", "sentFileOnly", "ended"], cells);

const stopDelivery = delivery(undelivered, undelivered, undelivered, undelivered, undelivered, undelivered);

export const linkedDeliveryStateMachine = Object.freeze({
  receiverReadied: delivery(cell("receiverReady", []), null,
    choice(cell("sentWithHandles", ["sendWithHandles"], "isSourceCurrent"), canceled), canceled),
  deliveryRequested: delivery(cell("filePrepared", ["keepDelivery"]),
    choice(cell("sentWithHandles", ["keepDelivery", "sendWithHandles"], "isSourceCurrent"), canceled)),
  openingCanceled: delivery(waiting, canceled, waiting),
  handlesRefused: delivery(UNEXPECTED, UNEXPECTED, UNEXPECTED, UNEXPECTED, retry),
  fileOnlyRequested: delivery(null, null, null, null, choice(cell("sentFileOnly", ["sendFileOnly"], "isSourceCurrent"), canceled)),
  receiptConfirmed: delivery(null, null, null, null, delivered, delivered),
  handoverTimerElapsed: stopDelivery,
  channelFailed: stopDelivery,
});

const unreceived = cell("ended", ["finishUnreceived"]);
const hold = cell("checkingPlace", ["holdMessage"]);
const holdAfterRetry = cell("checkingPlaceAfterRetry", ["holdMessage"]);
const fileOnly = cell("confirmingReceipt", ["confirmReceipt"], "hasFileOnly");
const usable = cell("confirmingReceipt", ["confirmReceipt"], "isPlaceUsable");
const lost = cell("confirmingReceipt", ["forgetPlace", "confirmReceipt"], "isPlaceUnreadable");

/** @purity pure */
const receipt = (...cells: Cells) => row([
  "waitingForDelivery", "waitingForFileOnly", "checkingPlace", "checkingPlaceAfterRetry", "confirmingReceipt", "ended"], cells);

const stopReceipt = receipt(unreceived, unreceived, unreceived, unreceived, unreceived);

export const linkedReceiptStateMachine = Object.freeze({
  deliveryArrived: receipt(
    choice(cell("checkingPlace", ["checkPlace"], "hasPlace"), fileOnly),
    choice(cell("checkingPlaceAfterRetry", ["checkPlace"], "hasPlace"), fileOnly), hold, holdAfterRetry),
  placeChecked: receipt(null, null,
    choice(usable, lost, cell("waitingForDelivery", ["takeHeldMessage"])),
    choice(usable, lost, cell("waitingForFileOnly", ["takeHeldMessage"]))),
  messageUnreadable: receipt(cell("waitingForFileOnly", ["requestFileOnly"]), null,
    cell("checkingPlaceAfterRetry", ["requestFileOnly"])),
  openingCanceled: receipt(unreceived, unreceived, hold, holdAfterRetry),
  receiptSent: receipt(UNEXPECTED, UNEXPECTED, UNEXPECTED, UNEXPECTED, cell("ended", ["finishReceived"])),
  handoverTimerElapsed: stopReceipt,
  channelFailed: stopReceipt,
});

// Section: non-pure

/** Spec: 11-t, 11-u, 11-v. @purity non-pure */
export function runLinkedTransition(
  table: StateTable,
  owner: { currentLinkedState: string },
  event: string,
  isGuardTrue: (guard: string) => boolean,
  runAction: (action: string) => void | false,
) {
  const currentLinkedState = owner.currentLinkedState;
  const entry = table[event][currentLinkedState];
  const next = selectCell(entry, isGuardTrue);
  if (!next) {
    if (entry === UNEXPECTED) console.error(`Unexpected linked event ${event} in ${currentLinkedState}`);
    return;
  }
  owner.currentLinkedState = next.to;
  for (const action of next.actions) {
    if (runAction(action) === false) break;
  }
}
