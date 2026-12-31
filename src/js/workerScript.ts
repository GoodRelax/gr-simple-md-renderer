// Spec: INV-129, CON-03, 5.23.2.
// Why: The build makes a classic script of this file and the core carries it as text (grsmd-worker-source), because a page opened from disk cannot load a worker from a file beside it.
// Why: highlight.js comes after this text as the page's own data block, which hands itself over through __grsmdBoot.provide, so the file holds it once.

import { runTask } from "./backgroundTasks.ts";
import type { GrsmdBoot } from "./boot.ts";
import type { Library } from "./libraryNames.ts";
import type { CodeColorizerPort } from "./libraryPorts.ts";
import type { WorkerMessage } from "./backgroundTasks.ts";

const provided = new Map<string, Library>();
globalThis.__grsmdBoot = { provide: (name: string, library: Library) => void provided.set(name, library) } as GrsmdBoot;

/** @purity non-pure */
function answer(message: WorkerMessage) {
  self.postMessage(message);
}

/** @purity non-pure */
self.onmessage = (e: MessageEvent) => {
  let message: WorkerMessage;
  try {
    message = { kind: "answered", value: runTask(e.data, (provided.get("hljs") as CodeColorizerPort | undefined) ?? null) };
  } catch {
    message = { kind: "failed" }; // Why: The error's message can hold text of the document, and an uncaught one the browser writes to the console (CON-03).
  }
  answer(message);
};

// Why: A microtask runs when the whole script has run, highlight.js included, so the time limit of a task leaves the start out.
queueMicrotask(() => answer({ kind: "started" }));
