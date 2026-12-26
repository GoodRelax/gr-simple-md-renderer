// Spec: INV-127, INV-128, 5.16.7.
// Summary: The module shall hold the port of the work in the background, types only, which BackgroundTask implements.
// Why: Who asks for the work names its task and its answer only, and learns nothing of a worker.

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
