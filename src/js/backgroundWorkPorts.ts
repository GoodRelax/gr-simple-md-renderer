// Spec: INV-127, INV-128, 5.16.7.
// Summary: The module shall hold the port of the work in the background, which BackgroundTask implements, with the task and the answer of a coloring, types only.
// Why: Who asks for the work names its task and its answer only, and learns nothing of a worker.
// Why: The rules of coloring belong to a use case, which may import no type from an adapter, so ColorTask and ColorResult are here and not beside the work.

/** Spec: INV-127. */
export type ColorTask = { kind: "color"; text: string; language: string };
/** Summary: The ms shall be the time highlight.js took, without the start of the worker. */
export type ColorResult = { html: string; ms: number };

/**
 * Spec: 11-j.
 * Summary: The outcome shall tell done with the whole result, tooSlow after the time limit, unavailable when no worker ran, failed when the work threw, and canceled when the caller or a later task stopped it.
 */
export type WorkOutcome<Answer> = { kind: "done"; value: Answer } | { kind: "tooSlow" | "unavailable" | "failed" | "canceled" };

/** Spec: INV-127, INV-128. */
export interface BackgroundWorkPort<Task, Answer> {
  /** Summary: The method shall always resolve, and cancel the task that runs now. */
  run(task: Task, limitMs: number): Promise<WorkOutcome<Answer>>;
  cancel(): void;
}
