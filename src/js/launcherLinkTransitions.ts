import { cell, choice, row } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";
import type { LauncherLinkFailure } from "./launcherLink.ts";

const LAUNCHER_LINK_STATES = ["waiting", "lostBeforeTaken", "linked", "saving", "lostInSave", "ended"] as const;
export type LauncherLinkState = (typeof LAUNCHER_LINK_STATES)[number];

type LauncherLinkTrigger = "documentSettled" | "openingEnded" | "saveStarted" | LauncherLinkFailure;
type LinkCell = TableEntry | null;

/** @purity semi-pure-immutable */
const linkRow = (...cells: [LinkCell, LinkCell, LinkCell, LinkCell, LinkCell, LinkCell]) => row([...LAUNCHER_LINK_STATES], cells);

const ended = cell("ended", []);
const linked = cell("linked", [], "holdsFile");
const closed = cell("ended", ["closeLink"]);
const released = cell("ended", ["releaseFile", "tellLost"]);
const releasedIfHeld = cell("ended", ["releaseFile", "tellLost"], "holdsFile");
const waitingLog = cell("waiting", ["logUnexpected"]);
const linkedLog = cell("linked", ["logUnexpected"]);
const savingLog = cell("saving", ["logUnexpected"]);
const lostInSaveLog = cell("lostInSave", ["logUnexpected"]);
const closedInSave = cell("lostInSave", ["closeLink"]);
const unavailable = linkRow(waitingLog, null, cell("ended", ["closeLink", "releaseFile", "tellLost"]), closedInSave, null, null);

/**
 * Spec: 11-z.
 * Why: Link loss during a save defers release until the document can take the write as its baseline.
 */
export const launcherLinkStateMachine = Object.freeze({
  documentSettled: linkRow(
    choice(linked),
    choice(releasedIfHeld),
    choice(linked, closed),
    choice(linked, closed),
    choice(releasedIfHeld, ended),
    null,
  ),
  openingEnded: linkRow(choice(linked, closed), choice(releasedIfHeld, ended), null, null, null, null),
  saveStarted: linkRow(null, null, cell("saving", []), savingLog, lostInSaveLog, null),
  linkLost: linkRow(cell("lostBeforeTaken", []), null, released, cell("lostInSave", []), null, null),
  requestUnanswered: unavailable,
  requestDenied: unavailable,
  writeRejected: linkRow(waitingLog, null, linkedLog, closedInSave, null, null),
  fileChanged: linkRow(waitingLog, null, linkedLog, null, null, null),
  fileGone: linkRow(waitingLog, null, null, null, null, null),
} satisfies Record<LauncherLinkTrigger, Readonly<Record<string, LinkCell>>>);
