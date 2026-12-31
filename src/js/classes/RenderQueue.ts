import { errorNameForLog } from "../textTransforms.ts";
import type MarkdownBody from "./MarkdownBody.ts";

/**
 * Spec: 5.14.3, INV-47, INV-121.
 * Summary: The class shall run the drawings one after the other, in the order in which they were asked for.
 */
export default class RenderQueue {
  declare _body: Pick<MarkdownBody, "getGeneration">;
  declare _renderQueue: Promise<unknown>;

  /**
   * @param body - tells the generation, for the line of a failure
   * @purity non-pure
   */
  constructor(body: Pick<MarkdownBody, "getGeneration">) {
    this._body = body;
    this._renderQueue = Promise.resolve();
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-47, INV-116.
   * Summary: The method shall settle when the renders asked for so far have ended.
   * @purity semi-pure-mutable
   */
  async rendered(): Promise<void> {
    await this._renderQueue;
  }

  // Section: non-pure

  /**
   * Spec: INV-121.
   * Why: A failure is logged and the queue goes on, so one failed task does not stop the queue (Q11).
   * @param step - names the task in that line (CON-03: a fixed text, or the name of a library)
   * @purity non-pure
   */
  enqueue(step: string, task: () => unknown): Promise<void> {
    const generation = this._body.getGeneration();
    const run = this._renderQueue.then(task).catch(
      /** @purity non-pure */
      (error) => {
        console.error(`Render step "${step}" of render generation ${generation} failed:`, errorNameForLog(error));
      },
    ) as Promise<void>;
    this._renderQueue = run;
    return run;
  }
}
