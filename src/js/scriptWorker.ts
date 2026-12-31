// Spec: INV-20, INV-129, 5.23.2.

export type StartedWorker = { worker: Worker; release: () => void };

/**
 * Why: The CSP allows a worker from a blob URL of the page only, so the scripts the build checked become the one blob.
 * @purity non-pure
 * @param scripts - run in order
 * @throws {Error} the browser refuses a worker
 */
export function startScriptWorker(scripts: string[]): StartedWorker {
  const url = URL.createObjectURL(new Blob([scripts.join("\n;\n")], { type: "text/javascript" }));
  /** @purity non-pure */
  const release = () => URL.revokeObjectURL(url);
  try {
    return { worker: new Worker(url), release };
  } catch (error) {
    release();
    throw error;
  }
}
