// Spec: INV-127, INV-128, 11-j.
// Why: jsdom has no Web Worker; this one does the same work (runTask) in the test's own thread, and a test can hold its answer back.

import { vi } from "vitest";
import { runTask } from "../../js/backgroundTasks.ts";
import BackgroundTask from "../../js/classes/BackgroundTask.ts";
import { CONFIG } from "../../js/config.ts";
import type { CodeColorizerPort } from "../../js/libraryPorts.ts";
import type { WorkerMessage, WorkerTask } from "../../js/backgroundTasks.ts";

/** Summary: The type shall say what a fake worker does with a task: answer it by itself, or wait for the test. */
export type WorkerMode = "answers" | "waits";

export class FakeWorker {
  declare onmessage: ((e: { data: WorkerMessage }) => void) | null;
  declare onerror: ((e: { preventDefault: () => void }) => void) | null;
  declare tasks: WorkerTask[];
  declare isEnded: boolean;
  declare released: number;
  declare _colorizer: CodeColorizerPort | null;
  declare _mode: WorkerMode;

  constructor(mode: WorkerMode, colorizer: CodeColorizerPort | null = null) {
    this.onmessage = null;
    this.onerror = null;
    this.tasks = [];
    this.isEnded = false;
    this.released = 0;
    this._colorizer = colorizer;
    this._mode = mode;
    if (mode === "answers") queueMicrotask(() => this.send({ kind: "started" }));
  }

  postMessage(task: WorkerTask) {
    this.tasks.push(task);
    if (this._mode === "answers") queueMicrotask(() => this.answer());
  }

  terminate() {
    this.isEnded = true;
  }

  /** Summary: The method shall deliver a message even after the end, as a real one already on its way can come. */
  send(message: WorkerMessage) {
    this.onmessage?.({ data: message });
  }

  /** Summary: The method shall do the last task for real and send its answer. */
  answer() {
    try {
      this.send({ kind: "answered", value: runTask(this.tasks.at(-1) as WorkerTask, this._colorizer) });
    } catch {
      this.send({ kind: "failed" });
    }
  }

  /** @returns the preventDefault of the error event */
  fail() {
    const preventDefault = vi.fn();
    this.onerror?.({ preventDefault });
    return preventDefault;
  }
}

/** Summary: The function shall return a BackgroundTask over fake workers, with the list of those it made. */
export function fakeBackground(mode: WorkerMode = "answers", colorizer: CodeColorizerPort | null = null) {
  const workers: FakeWorker[] = [];
  const task = new BackgroundTask(() => {
    const worker = new FakeWorker(mode, colorizer);
    workers.push(worker);
    return { worker: worker as unknown as Worker, release: () => void worker.released++ };
  }, CONFIG.background.startLimitMs);
  return { task, workers };
}

/** Summary: The function shall return a BackgroundTask whose browser refuses every worker. */
export function refusedBackground(): BackgroundTask {
  return new BackgroundTask(() => {
    throw new Error("refused");
  }, CONFIG.background.startLimitMs);
}
