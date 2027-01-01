// Spec: 11-x, INV-80, INV-128.
// Summary: The class shall run the replacements of Find, from the press to the match after the one replaced.

import { CONFIG } from "../config.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { findReplaceStateMachine } from "../findReplaceTransitions.ts";
import type { FindReplaceInput, FindReplaceState } from "../findReplaceTransitions.ts";
import { inputOf, selectCell, UNEXPECTED } from "../stateTable.ts";
import { isSameSearch, joinReplacedParts, MAX_MATCHES, replaceAll, replaceInParts, replaceOne } from "../textSearch.ts";
import type { FindConditions, ReplaceResult, ReplaceTask, SearchPart, TextMatch } from "../textSearch.ts";
import type BackgroundTask from "./BackgroundTask.ts";
import type EventTurn from "./EventTurn.ts";

export type FinishSelection = (start: number, end: number) => void;
/** Summary: The type shall be where a replacement writes: an open code editor (known by its identity), or the document. */
export type ReplaceTarget = { editor: object | null; documentId: number | null };
type ReplacePress = ReplaceTarget & { conditions: FindConditions; template: string; isAll: boolean };
type ReplaceWrite = { original: string; revision?: number | null; offset: number; after: number; replaced: ReplaceResult };
/** Summary: The type shall be the match to go to after a replacement: the first at or after a place, with what follows its selection. */
type NextMatch = { after: number; finish: FinishSelection | null };

/**
 * Spec: 11-x.
 * Why: Each event has its own input, so the type check finds an event that is sent without what its actions read.
 */
export type ReplaceEvent =
  | { event: "replacePressed"; incoming: ReplacePress }
  | { event: "editsCommitted"; press: ReplacePress; current: number; write: ReplaceWrite | null }
  | { event: "matchesFound"; press: ReplacePress; next: NextMatch | null; revision: number | null }
  | { event: "replacementComputed"; press: ReplacePress; write: ReplaceWrite }
  | { event: "replacedTextDrawn"; press: ReplacePress; next: NextMatch }
  | { event: "commitRefused" | "searchStopped" | "computingStopped" | "documentReplaced"; press: ReplacePress }
  | { event: "stepPressed"; steps: number }
  | { event: "stepRequested"; steps: number; isSearchStale: boolean }
  | { event: "findChanged" | "stepFailed"; press: ReplacePress | null };

/** Summary: The port shall be the search that the replacements work on. */
export interface SearchToReplace {
  canReplace(): boolean;
  isShown(): boolean;
  isSearched(): boolean;
  isSearchCurrent(): boolean;
  isTypingElsewhere(): boolean;
  readConditions(): FindConditions;
  readTemplate(): string;
  readTarget(): ReplaceTarget;
  readText(): string;
  readRevision?(): number | null;
  /** Summary: The method shall give the last search: its text, its matches, its pattern (null for none) and the match gone to, or -1. */
  readSearch(): { text: string; parts?: readonly SearchPart[] | null; matches: readonly TextMatch[]; pattern: RegExp | null; hasProblem: boolean; current: number };
  setCurrent(index: number): void;
  search(next: () => void, stopped: () => void): Promise<void>;
  cancelPending(): void;
  leaveStale(): void;
  refresh(): void;
  showCount(): void;
  move(steps: number, finish?: FinishSelection | null): void;
  queueStep(steps: number): void;
  navigate(steps: number, isSearchStale: boolean): void;
  offsetsToHold(offset: number): number[];
  replaceText(text: string, offset: number, newOffset?: number): Promise<void>;
}

type ReplaceHost = {
  turn: EventTurn;
  beforeReplace: (then: () => void, failed?: () => void) => boolean;
  toast: (message: string) => void;
  selectionForOperation?: () => FinishSelection | null;
};

/** @purity pure */
const writeOf = (input: ReplaceEvent): ReplaceWrite => {
  const { write } = inputOf(input, "editsCommitted", "replacementComputed");
  if (!write) throw new Error("No replaced text to write");
  return write;
};

export default class FindReplacement {
  declare _search: SearchToReplace;
  declare _host: ReplaceHost;
  declare _messages: typeof CONFIG.messages.find;
  declare _regexTask: Pick<BackgroundTask, "run" | "cancel">;
  declare _currentFindReplaceState: FindReplaceState;
  declare _press: ReplacePress | null;

  // Section: semi-pure-mutable: internals

  /** Spec: 11-x, INV-55, INV-128 (3). @purity semi-pure-mutable */
  _hasSameTarget(pressed: ReplacePress): boolean {
    const { editor, documentId } = this._search.readTarget();
    return pressed.editor === editor && pressed.documentId === documentId;
  }

  /** Spec: 11-x, INV-80 (5), INV-128 (3). @purity semi-pure-mutable */
  _isPlaceCurrent(pressed: ReplacePress, { original, revision }: ReplaceWrite): boolean {
    // Why: Only a regular expression leaves the user time to type elsewhere before the text is written.
    const isTypingAfterPress = pressed.conditions.isRegex && this._search.isTypingElsewhere();
    const canWriteHere = this._hasSameTarget(pressed) && this._search.canReplace() && !isTypingAfterPress;
    const isSameRevision = (this._search.readRevision?.() ?? null) === (revision ?? null);
    return canWriteHere && isSameRevision && this._search.readText() === original;
  }

  /** Spec: 11-x. @purity semi-pure-mutable */
  _isGuardTrue(guard: string, input: ReplaceEvent): boolean {
    if (guard === "canReplace") return this._search.canReplace();
    if (guard === "isSearchStale") return inputOf(input, "stepRequested").isSearchStale;
    const pressed = this._readPress();
    switch (guard) {
      case "isPlainPress":
        return !pressed.conditions.isRegex;
      case "hasMatchToReplace": {
        const { matches, current } = this._search.readSearch();
        return matches.length > 0 && (pressed.isAll || current >= 0);
      }
      case "hasOnlyNextMatch": {
        const { matches, current } = this._search.readSearch();
        return matches.length > 0 && !pressed.isAll && current < 0;
      }
      case "isPlaceCurrent":
        return this._isPlaceCurrent(pressed, writeOf(input));
      case "isPlaceChanged":
        return !this._isPlaceCurrent(pressed, writeOf(input));
      case "isPlaceCurrent&&isCommitDue": {
        const isCommitDue = pressed.editor === null && pressed.conditions.isRegex;
        return isCommitDue && this._isPlaceCurrent(pressed, writeOf(input));
      }
      case "isMoveDue": {
        const isSearchKept = pressed.editor === this._search.readTarget().editor && isSameSearch(pressed.conditions, this._search.readConditions());
        return !pressed.isAll && this._search.isShown() && isSearchKept;
      }
      default:
        throw new Error(`Unknown Find guard: ${guard}`);
    }
  }

  /**
   * Spec: INV-46 (20).
   * Why: Past the last match counted, it is not known how far the replacements move a place, and a place inside a match goes with it.
   * @purity semi-pure-mutable
   */
  _offsetToHold(match: TextMatch): number {
    const { matches } = this._search.readSearch();
    const last = matches.length < MAX_MATCHES ? Infinity : matches[MAX_MATCHES - 1].index;
    /** @purity pure */
    const isInside = (at: number) => matches.some((m) => m.index < at && at < m.index + m[0].length);
    return this._search.offsetsToHold(match.index).find((at) => at <= last && !isInside(at)) ?? match.index;
  }

  /** @purity semi-pure-mutable */
  _readPress(): ReplacePress {
    if (this._press === null) throw new Error("No replacement is running");
    return this._press;
  }

  // Section: non-pure

  /**
   * @param regexTask - the one of the search, so a new search stops the replacement of the last one
   * @purity non-pure
   */
  constructor(search: SearchToReplace, host: ReplaceHost, messages: typeof CONFIG.messages.find, regexTask: Pick<BackgroundTask, "run" | "cancel">) {
    this._search = search;
    this._host = host;
    this._messages = messages;
    this._regexTask = regexTask;
    this._currentFindReplaceState = "idle";
    this._press = null;
  }

  /** Spec: 11-x, INV-80 (5). @purity non-pure */
  start(isAll: boolean) {
    const search = this._search;
    const incoming = { conditions: search.readConditions(), template: search.readTemplate(), isAll, ...search.readTarget() };
    this.post({ event: "replacePressed", incoming });
  }

  /**
   * Spec: INV-55, INV-128 (3).
   * Why: Identical text can preserve matches even when a press has lost the target it was meant to edit.
   * @purity non-pure
   * @returns true when the replacement under way lost its target, and the search is brought up to date after its end
   */
  endLost(): boolean {
    if (!this._press || this._hasSameTarget(this._press)) return false;
    this._postDocumentReplaced(this._press);
    return true;
  }

  /** Spec: 11-x, 3.3. @purity non-pure */
  post(input: ReplaceEvent, then?: () => void): void {
    const { turn } = this._host;
    /** @purity non-pure */
    turn.run(() => {
      turn.add(() => turn.transit(() => this._advance(input)), undefined, /** @purity non-pure */ (error) => {
        // Why: The queue gives no error here when a step inside this one told it already.
        const given = "press" in input ? input.press : "incoming" in input ? input.incoming : null;
        if (error !== undefined) this._stepFailed(error, this._press ?? given);
        return true;
      });
      if (then) turn.add(then);
    });
  }

  // Section: non-pure: internals

  /** Spec: 11-x, CON-03. @purity non-pure */
  _stepFailed(error: unknown, press: ReplacePress | null) {
    const documentId = press?.documentId ?? 0;
    console.error(`Find replacement of document ${documentId} failed:`, errorNameForLog(error));
    this.post({ event: "stepFailed", press });
  }

  /** Spec: 11-x. @purity non-pure */
  _postDocumentReplaced(press: ReplacePress) {
    this.post({ event: "documentReplaced", press }, /** @purity non-pure */ () => {
      if (press.editor !== this._search.readTarget().editor && press.conditions.isRegex) this._search.leaveStale();
      else this._search.refresh();
    });
  }

  /** Spec: 11-x. @purity non-pure */
  _advance(input: ReplaceEvent) {
    const { event } = input;
    const press = "press" in input ? input.press : null;
    if (press && press !== this._press) return;
    const isTargetCheckDue = event !== "documentReplaced" && event !== "stepFailed";
    const hasTargetChanged = press && isTargetCheckDue && !this._hasSameTarget(press);
    if (hasTargetChanged) return this._postDocumentReplaced(press);
    const currentFindReplaceState = this._currentFindReplaceState;
    const entry = findReplaceStateMachine[event satisfies FindReplaceInput][currentFindReplaceState];
    const next = selectCell(entry, (guard) => this._isGuardTrue(guard, input));
    if (!next) {
      if (entry === UNEXPECTED) console.error(`Unexpected replacement event ${event} in ${currentFindReplaceState}`);
      return;
    }
    this._currentFindReplaceState = next.to as FindReplaceState;
    if (next.to === "idle") this._press = null;
    for (const action of next.actions) this._runAction(action, input);
  }

  /** Spec: 11-x. @purity non-pure */
  _runAction(action: string, input: ReplaceEvent) {
    const search = this._search;
    switch (action) {
      case "takePress":
        this._press = inputOf(input, "replacePressed").incoming;
        return search.cancelPending();
      case "commitOpenEdits": return this._commitOpenEdits(input);
      case "leaveStaleIfUnsearched":
        if (inputOf(input, "commitRefused").press.conditions.query !== "" && !search.isSearched()) search.leaveStale();
        return;
      case "findMatches": return this._findMatches(input);
      case "computeReplacement": return this._computeReplacement(inputOf(input, "matchesFound"));
      case "writeText": return this._writeText(inputOf(input, "editsCommitted", "replacementComputed").press, writeOf(input));
      case "queueStep": return search.queueStep(inputOf(input, "stepPressed").steps);
      case "navigateMatches": {
        const { steps, isSearchStale } = inputOf(input, "stepRequested");
        return search.navigate(steps, isSearchStale);
      }
      case "goToFirstMatch": return search.move(1);
      case "goToNextMatch": return this._goToNextMatch(inputOf(input, "matchesFound").next);
      case "dropWork": {
        this._regexTask.cancel();
        const { matches, pattern } = search.readSearch();
        if (matches.length === 0 && pattern) search.leaveStale();
        else search.showCount();
        return;
      }
      case "leaveStale": return search.leaveStale();
      case "tellReplaceStopped": return this._host.toast(this._messages.replaceStopped);
      case "showCount": return search.showCount();
      default:
        throw new Error(`Unknown Find action: ${action}`);
    }
  }

  /** Spec: 11-x. @purity non-pure */
  _commitOpenEdits(input: ReplaceEvent) {
    const press = this._readPress();
    const write = input.event === "replacementComputed" ? input.write : null;
    const current = this._search.isSearched() ? this._search.readSearch().current : -1;
    const committed = () => this.post({ event: "editsCommitted", press, current, write });
    const refused = () => this.post({ event: "commitRefused", press });
    if (press.editor) committed();
    else if (!this._host.beforeReplace(committed, refused)) refused();
  }

  /** Spec: 11-x, INV-80 (5). @purity non-pure */
  _findMatches(input: ReplaceEvent) {
    const given = inputOf(input, "editsCommitted", "replacedTextDrawn");
    const { press } = given;
    const next = given.event === "replacedTextDrawn" ? given.next : null;
    // Why: A commit confined to the picture definitions can leave the searchable text identical.
    const revision = given.event === "editsCommitted" ? this._search.readRevision?.() ?? null : null;
    const stopped = () => this.post({ event: "searchStopped", press });
    /** @purity non-pure */
    const found = () => {
      const { matches, hasProblem } = this._search.readSearch();
      if (hasProblem) return stopped();
      if (given.event === "editsCommitted") this._search.setCurrent(Math.min(given.current, matches.length - 1));
      this.post({ event: "matchesFound", press, next, revision });
    };
    if (this._search.isSearched() && this._search.isSearchCurrent()) return found();
    this._search.search(found, stopped).catch(this._host.turn.entry((error) => this._stepFailed(error, press)));
  }

  /** Spec: 11-x, INV-46 (20), INV-128 (3). @purity non-pure */
  _computeReplacement({ press, revision }: Extract<ReplaceEvent, { event: "matchesFound" }>) {
    const { template, editor, isAll } = press;
    const { text: original, parts, matches, pattern, current } = this._search.readSearch();
    if (!pattern) throw new Error("No pattern to replace");
    const match = matches[Math.max(current, 0)];
    const offset = isAll && !editor ? this._offsetToHold(match) : match.index;
    const places = isAll ? matches.map((m) => m.index) : [];
    const before = places.filter((index) => index < offset);
    /** @purity non-pure */
    const computed = ({ text, parts: replacedParts, count, moved }: ReplaceResult) => {
      const body = parts && replacedParts ? joinReplacedParts(original, parts, replacedParts) : text;
      // Why: The replacement itself can match the query.
      const after = match.index + body.length - original.length + match[0].length;
      this.post({ event: "replacementComputed", press, write: { original, revision, offset, after, replaced: { text: body, count, moved } } });
    };
    if (!press.conditions.isRegex) {
      const movedPerMatch = template.length - match[0].length;
      if (!isAll) computed({ text: replaceOne(original, match, template), count: 1, moved: 0 });
      else if (parts) computed(replaceInParts(parts, null, before, (text, _starts, earlier) =>
        ({ ...replaceAll(text, pattern, template), moved: earlier.length * movedPerMatch })));
      else computed({ ...replaceAll(original, pattern, template), moved: before.length * movedPerMatch });
      return;
    }
    const { source, flags } = pattern;
    // Why: At MAX_MATCHES the worker must find the remaining matches itself.
    const starts = !isAll ? [match.index] : places.length < MAX_MATCHES ? places.slice(before.length) : null;
    const task: ReplaceTask = { kind: "replace", text: parts ? "" : original, source, flags, template, starts, before, ...(parts ? { parts } : {}) };
    /** @purity non-pure */
    this._regexTask.run(task, CONFIG.find.regexLimitMs).then(this._host.turn.entry((outcome) => {
      if (outcome.kind === "done") computed(outcome.value);
      else this.post({ event: outcome.kind === "canceled" ? "findChanged" : "computingStopped", press });
    })).catch(this._host.turn.entry((error) => this._stepFailed(error, press)));
  }

  /** Spec: 11-x, INV-88 (3). @purity non-pure */
  _writeText(press: ReplacePress, { offset, after, replaced: { text, count, moved } }: ReplaceWrite) {
    const { turn } = this._host;
    const shown = this._search.replaceText(text, offset, press.isAll ? offset + moved : undefined);
    if (press.isAll) this._host.toast(this._messages.replaced(count));
    // Why: The editor records the operation synchronously, before Find knows the next selection.
    const finish = press.editor && !press.isAll ? this._host.selectionForOperation?.() ?? null : null;
    void shown.then(
      turn.entry(() => this.post({ event: "replacedTextDrawn", press, next: { after, finish } })),
      turn.entry((error) => this._stepFailed(error, press)),
    );
  }

  /** Spec: 11-x, INV-88 (3). @purity non-pure */
  _goToNextMatch(place: NextMatch | null) {
    if (!place) throw new Error("No place to go to after a replacement");
    const next = this._search.readSearch().matches.findIndex((match) => match.index >= place.after);
    this._search.setCurrent(Math.max(0, next) - 1);
    this._search.move(1, place.finish);
  }
}
