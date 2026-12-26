import { browserOf, errorNameOf, cleanMessage } from "../saveTraceText.ts";

export type SaveTraceContext = { hasPickerId: boolean | null; hasStartIn: boolean | null; type: string; names?: string[] };

export type SaveTraceEnv = { now: () => number; log: (line: string) => void; userAgent: string; buildDate: string };

/**
 * Spec: 1.7.
 * Summary: The function shall return "unknown" for the dev server before the slot is stamped, and for the tests.
 * @purity semi-pure-mutable
 */
export function buildDateOf(doc?: Document): string {
  const instant = doc?.querySelector?.("[data-build-version] time[datetime]")?.getAttribute("datetime") ?? "";
  return /^\d{4}-\d{2}-\d{2}/.test(instant) ? instant.slice(0, 10) : "unknown";
}

// Section: non-pure

/**
 * Spec: INV-109, INV-109 (6), INV-33.
 * Summary: A line shall hold the step, the result, the error's name and message, the time since the press, whether the save dialog got an id, a startIn and a file type, the browser and the build date, and no path, file name or content (the file type is its extension only).
 * Why: The log is for finding out why a save did not write (R5), so it goes to the DevTools console only: nothing is shown, sent or stored.
 * Why: A failure to make or write a line is dropped, so the log never changes the save.
 * Why: One trace is one save, so it starts at the press (the permission request or
 * the save dialog), and LocalFileAccess writes its lines.
 */
export default class SaveTrace {
  declare _context: SaveTraceContext;
  declare _names: string[];
  declare _env: SaveTraceEnv;
  declare _startedAt: number;

  /**
   * @purity non-pure
   * @param context - hasPickerId: the save dialog got an id (null: no save dialog, Save in place); hasStartIn: the save dialog got a startIn (null: no save dialog); type: the file type's extension (".md"), or "none"; names: file names to keep out of the messages
   * @param env - SaveTrace.environment() (injected for tests)
   */
  constructor(context: SaveTraceContext, env: SaveTraceEnv = SaveTrace.environment()) {
    this._context = context;
    this._names = (context.names ?? []).filter(Boolean);
    this._env = env;
    this._startedAt = env.now();
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 1.7.
   * @purity semi-pure-mutable
   */
  static environment(): { now: () => number; log: (line: string) => void; userAgent: string; buildDate: string } {
    return {
      now: () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
      /** @purity non-pure */
      log: (line) => console.info(line),
      userAgent: globalThis.navigator?.userAgent ?? "",
      buildDate: buildDateOf(globalThis.document),
    };
  }

  // Section: non-pure

  /**
   * Summary: The method shall keep the chosen file's name out of the messages from now on.
   * @purity non-pure
   */
  addName(name: string) {
    if (name) this._names.push(name);
  }

  /**
   * @purity non-pure
   * @param step - picker | permission | createWritable | write | close
   */
  ok(step: string) {
    this._write(() => `${step} ok`);
  }

  /** @purity non-pure */
  fail(step: string, error: unknown) {
    this._write(() => `${step} fail ${errorNameOf(error)} "${cleanMessage((error as { message?: unknown } | null | undefined)?.message, this._names)}"`);
  }

  /**
   * Summary: The method shall log "granted" as ok and any other state as a fail with that state.
   * @purity non-pure
   */
  permission(state: string) {
    if (state === "granted") this.ok("permission");
    else this._write(() => `permission fail state=${String(state).replace(/[^A-Za-z]/g, "") || "unknown"}`);
  }

  /**
   * Spec: INV-109 (6).
   * @purity non-pure
   * @param head - the step and its result
   */
  _write(head: () => string) {
    try {
      const ms = Math.max(0, Math.round(this._env.now() - this._startedAt));
      const { hasPickerId, hasStartIn, type } = this._context;
      const flag: (value: boolean | null | undefined) => string = (value) => (value === null ? "-" : value ? "yes" : "no");
      const browser = browserOf(this._env.userAgent);
      this._env.log(`GRSMD save: ${head()} ${ms} ms id=${flag(hasPickerId)} startIn=${flag(hasStartIn)} type=${type} ${browser} build=${this._env.buildDate}`);
    } catch {
      // Why: The log never changes the save.
    }
  }
}
