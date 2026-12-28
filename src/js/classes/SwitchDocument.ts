import { attemptEach } from "../attemptEach.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type { NewCodeDocument } from "./CurrentCodeDocument.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type { OpenedDocument } from "./HoldMarkdownDocument.ts";
import type EventTurn from "./EventTurn.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type { NewDocument } from "./MarkdownBody.ts";

/** Summary: The type shall hold the two parts that keep a text and are made after the queue and the Markdown document. */
export type DocumentTexts = { body: MarkdownBody; currentCodeDocument: CurrentCodeDocument };

/** Summary: The type shall hold the queue of events of the page and the three parts that take the new document. */
type SwitchParts = DocumentTexts & {
  turn: EventTurn;
  documents: HoldMarkdownDocument;
  onMarkdownTaken?: (previous: OpenedDocument["location"]) => void;
};

/** Summary: The type shall hold what takes the place of the current document, made before anything changes: null for none, and left out for a part that stays. */
type NewDocuments = { body?: NewDocument | null; opened?: OpenedDocument | null; code?: NewCodeDocument };

/**
 * Spec: 5.14.11.
 * Summary: The type shall hold one way of changing the document: prepare makes all that can fail and changes nothing, leave lets go of the old editors, show draws the new document, and tell tells the user that the document before was kept.
 */
export type DocumentChangeStages = {
  name: string;
  prepare: () => { next: NewDocuments; show: () => Promise<void> };
  leave: readonly (() => void)[];
  tell?: () => void;
  taken?: () => void;
};

/**
 * Spec: 5.14.11, INV-55.
 * Summary: The class shall put a new document in the place of the current one, in the same three stages for every way of opening, and log what fails.
 */
export default class SwitchDocument {
  declare parts: SwitchParts;

  /** @purity non-pure */
  constructor(parts: SwitchParts) {
    this.parts = parts;
  }

  /**
   * Spec: 5.14.11, INV-21, INV-55.
   * Summary: The method shall change the document in three stages, the same for every way: make all that can fail, take it in one step, and then let go of the old editors and show the new document, each also after a step that threw.
   * Summary: When something throws in the first stage, the method shall keep the document before, with its screen, and tell the user.
   * Summary: When the queue does not take the work of the last stage, the method shall do the rest of it at once, without the queue.
   * Why: The second stage calls nothing that can throw, so the text and the file it is saved to always change together.
   * @returns settles as show() does, or at once when the document before was kept
   * @purity non-pure
   */
  changeDocument({ name, prepare, leave, tell, taken }: DocumentChangeStages): Promise<void> {
    let ready: ReturnType<typeof prepare>;
    try {
      ready = prepare();
    } catch (error) {
      this.noteDocumentFailure(name, error, tell);
      return Promise.resolve();
    }
    const { next, show } = ready;
    const previous = this.parts.onMarkdownTaken ? this.parts.documents.location : null;
    this._takeDocument(next);
    if (next.opened !== undefined && this.parts.onMarkdownTaken) {
      this.runSteps(name, [() => this.parts.onMarkdownTaken?.(previous)]);
    }
    if (taken) this.runSteps(name, [taken]);
    /** @purity non-pure */
    return new Promise((settle) => {
      const left = [...leave];
      /** @purity non-pure */
      const goOn = () => {
        if (left.length) {
          try {
            this._queueNext(name, left, goOn);
            return;
          } catch (error) {
            this.noteDocumentFailure(name, error);
            this.runSteps(name, left.splice(0)); // Why: The queue did not take the work, and the new document must be shown all the same (INV-55 (4-b)).
          }
        }
        settle(show());
      };
      goOn();
    });
  }

  /**
   * Summary: The method shall run each step, also after one that threw, and log the errors.
   * @purity non-pure
   */
  runSteps(name: string, steps: ReadonlyArray<() => void>) {
    for (const error of attemptEach(steps)) this.noteDocumentFailure(name, error);
  }

  /**
   * Spec: CON-03, 5.14.11.
   * Summary: When a step of changing the document threw, the method shall write the name of the error and the id of the document that is there now to the console, and tell the user when the document before was kept.
   * Why: [Clear] tells nothing (owner ruling JGQA FW1), and a step after the change does not either, because the new document is there.
   * @param name - the way, a fixed text of the program
   * @purity non-pure
   */
  noteDocumentFailure(name: string, error: unknown, tell: () => void = () => {}) {
    const documentId = this.parts.documents.session?.documentId ?? 0;
    console.error(`${name} failed; document ${documentId} is there:`, errorNameForLog(error));
    tell();
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall put the parts that were made in the place of the current ones; a part left out stays.
   * @purity non-pure
   */
  _takeDocument({ body, opened, code }: NewDocuments) {
    if (body !== undefined) this.parts.body.takeDocument(body);
    if (opened !== undefined) this.parts.documents.takeDocument(opened);
    if (code) this.parts.currentCodeDocument.takeDocument(code);
  }

  /**
   * Summary: The method shall queue the first piece of the work that is left, which leaves the list when it runs, and call goOn once behind all that came from it, also after it threw.
   * @purity non-pure
   */
  _queueNext(name: string, left: (() => void)[], goOn: () => void) {
    let isOn = false;
    /** @purity non-pure */
    const work = () => left.shift()?.();
    /** @purity non-pure */
    const then = () => {
      isOn = true;
      goOn();
    };
    /** @purity non-pure */
    const failed = (error: unknown) => {
      this.noteDocumentFailure(name, error);
      if (!isOn) then();
      return true;
    };
    this.parts.turn.add(work, then, failed);
  }
}
