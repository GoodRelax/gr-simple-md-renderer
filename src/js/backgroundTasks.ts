// Spec: INV-127, INV-128, 5.23.
// Why: The worker script (workerScript.ts) and the tests share the work itself, so it sits apart from the worker's messages.

import { colorInBackground } from "./workerColorWork.ts";
import { findInBackground, replaceInBackground } from "./workerRegexWork.ts";
import type { CodeColorizerPort } from "./libraryPorts.ts";
import type { FindTask, ReplaceResult, ReplaceTask, TextMatch } from "./textSearch.ts";
import type { ColorResult, ColorTask } from "./workerColorWork.ts";

export type WorkerTask = ColorTask | FindTask | ReplaceTask;
export type ResultOf<T extends WorkerTask> = T extends ColorTask ? ColorResult : T extends FindTask ? TextMatch[] : ReplaceResult;

/** Spec: 11-j. */
export type WorkerMessage = { kind: "started" } | { kind: "answered"; value: unknown } | { kind: "failed" };

/**
 * @purity semi-pure-mutable
 * @param colorizer - null: the task needs none
 */
export function runTask(task: WorkerTask, colorizer: CodeColorizerPort | null): ColorResult | TextMatch[] | ReplaceResult {
  switch (task.kind) {
    case "color":
      return colorInBackground(task, colorizer);
    case "find":
      return findInBackground(task);
    case "replace":
      return replaceInBackground(task);
  }
}
