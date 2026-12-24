import { attemptEach } from "../attemptEach.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type CodeEditController from "./CodeEditController.ts";
import type { NewCodeDocument } from "./CodeEditController.ts";
import type DocumentLifecycle from "./DocumentLifecycle.ts";
import type { OpenedDocument } from "./DocumentLifecycle.ts";
import type EventTurn from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";
import type { NewDocument } from "./RendererOrchestrator.ts";

/** Summary: The type shall hold what UIController hands to the change of the document. */
type ChangeParts = {
  turn: EventTurn;
  documents: DocumentLifecycle;
  orchestrator: RendererOrchestrator;
  codeEdit: CodeEditController | null;
};

/** Summary: The type shall hold what takes the place of the current document, made before anything changes: null for none, and left out for a part that stays. */
type NewDocuments = { body?: NewDocument | null; opened?: OpenedDocument | null; code?: NewCodeDocument | null };

/**
 * Spec: 5.14.11.
 * Summary: The type shall hold one way of changing the document: prepare makes all that can fail and changes nothing, leave lets go of the old editors, show draws the new document, and tell tells the user that the document before was kept.
 */
export type DocumentChangeStages<Shown> = {
  name: string;
  prepare: () => { next: NewDocuments; show: () => Promise<Shown> };
  leave: readonly (() => void)[];
  tell?: () => void;
};

/**
 * Spec: 5.14.11, INV-55.
 * Summary: The class shall put a new document in the place of the current one, in the same three stages for every way of opening, and log what fails.
 */
export default class DocumentChange {
  declare parts: ChangeParts;

  /** @purity non-pure */
  constructor(parts: ChangeParts) {
    this.parts = parts;
  }

  /**
   * Spec: 5.14.11, INV-21, INV-55.
   * Summary: The method shall change the document in three stages, the same for every way: make all that can fail, take it in one step, and then let go of the old editors and show the new document, each also after a step that threw.
   * Summary: When something throws in the first stage, the method shall keep the document before, with its screen, and tell the user.
   * Why: The second stage calls nothing that can throw, so the text and the file it is saved to always change together.
   * @returns what show() gave, or null when the document before was kept
   * @purity non-pure
   */
  changeDocument<Shown>({ name, prepare, leave, tell }: DocumentChangeStages<Shown>): Promise<Shown | null> {
    let ready: ReturnType<typeof prepare>;
    try {
      ready = prepare();
    } catch (error) {
      this.noteDocumentFailure(name, error, tell);
      return Promise.resolve(null);
    }
    const { next, show } = ready;
    this._takeDocument(next);
    /** @purity non-pure */
    return new Promise((settle) => this._queueEach(name, leave, () => settle(show())));
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall put the parts that were made in the place of the current ones; a part left out stays.
   * @purity non-pure
   */
  _takeDocument({ body, opened, code }: NewDocuments) {
    if (body !== undefined) this.parts.orchestrator.takeDocument(body);
    if (opened !== undefined) this.parts.documents.takeDocument(opened);
    if (code) this.parts.codeEdit?.takeDocument(code);
  }

  /**
   * Summary: The method shall queue each piece of work behind all that came from the one before, also after one that threw, and then run end.
   * @purity non-pure
   */
  _queueEach(name: string, works: readonly (() => void)[], end: () => void) {
    const [work, ...rest] = works;
    if (!work) {
      end();
      return;
    }
    let isOn = false;
    /** @purity non-pure */
    const goOn = () => {
      isOn = true;
      this._queueEach(name, rest, end);
    };
    /** @purity non-pure */
    const failed = (error: unknown) => {
      this.noteDocumentFailure(name, error);
      if (!isOn) goOn();
      return true;
    };
    this.parts.turn.add(work, goOn, failed);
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
}
