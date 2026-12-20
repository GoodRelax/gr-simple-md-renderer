// Why: Edge and Opera also carry "Chrome/", and Chrome on iOS carries "Safari/",
// so the more specific tokens are tried first.
const BROWSER_TOKENS = ["EdgA", "EdgiOS", "Edg", "OPR", "FxiOS", "Firefox", "CriOS", "Chrome"];
const MESSAGE_MAX_CHARS = 200;
const HIDDEN_MESSAGE = "<hidden>"; // Spec: INV-109 (4).

export type SaveTraceContext = { id: boolean | null; startIn: boolean | null; type: string; names?: (string | undefined)[] };

export type SaveTraceLike = {
  addName: (name: string | undefined) => void;
  ok: (step: string) => void;
  fail: (step: string, error: unknown) => void;
  permission: (state: string) => void;
};

export type SaveTraceEnv = { now: () => number; log: (line: string) => void; userAgent: string; buildDate: string };

/**
 * Spec: INV-109, INV-109 (6), INV-33.
 * Summary: A line shall hold the step, the result, the error's name and message, the time since the press, whether the save dialog got an id, a startIn and a file type, the browser and the build date, and no path, file name or content (the file type is its extension only).
 * Why: The log is for finding out why a save did not write (R5), so it goes to the DevTools console only: nothing is shown, sent or stored.
 * Why: A failure to make or write a line is dropped, so the log never changes the save.
 * Why: One trace is one save, so it starts at the press (the permission request or
 * the save dialog), and MarkdownFileAccess writes its lines.
 */
export default class SaveTrace {
  declare _context: SaveTraceContext;
  declare _names: string[];
  declare _env: SaveTraceEnv;
  declare _startedAt: number;

  /**
   * @purity non-pure
   * @param context - id: the save dialog got an id (null: no save dialog, Save in place); startIn: the save dialog got a startIn (null: no save dialog); type: the file type's extension (".md"), or "none"; names: file names to keep out of the messages
   * @param env - SaveTrace.environment() (injected for tests)
   */
  constructor(context: SaveTraceContext, env: SaveTraceEnv = SaveTrace.environment()) {
    this._context = context;
    this._names = (context.names ?? []).filter(Boolean) as string[];
    this._env = env;
    this._startedAt = env.now();
  }

  /**
   * Spec: INV-109 (6).
   * Summary: MarkdownFileAccess shall use it when a trace cannot be made.
   * @purity pure
   */
  static silent(): SaveTraceLike {
    const nothing = () => undefined;
    return { addName: nothing, ok: nothing, fail: nothing, permission: nothing };
  }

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

  /**
   * Summary: The method shall keep the chosen file's name out of the messages from now on.
   * @purity non-pure
   */
  addName(name: string | undefined) {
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
      const { id, startIn, type } = this._context;
      const flag: (value: boolean | null | undefined) => string = (value) => (value === null ? "-" : value ? "yes" : "no");
      const browser = browserOf(this._env.userAgent);
      this._env.log(`GRSMD save: ${head()} ${ms} ms id=${flag(id)} startIn=${flag(startIn)} type=${type} ${browser} build=${this._env.buildDate}`);
    } catch {
      // Why: The log never changes the save.
    }
  }
}

/**
 * Summary: The function shall return a text like "Edg/156.0.4314.58", "Safari/<Version>" for Safari, and "unknown" otherwise.
 * @purity pure
 */
export function browserOf(userAgent: string): string {
  const ua = String(userAgent ?? "");
  for (const token of BROWSER_TOKENS) {
    const match = new RegExp(`\\b${token}/([0-9.]+)`).exec(ua);
    if (match) return `${token}/${match[1]}`;
  }
  const safari = /\bVersion\/([0-9.]+).*\bSafari\//.exec(ua);
  return safari ? `Safari/${safari[1]}` : "unknown";
}

/**
 * Spec: 1.7.
 * Summary: The function shall return "unknown" for the dev server before the slot is stamped, and for the tests.
 * @purity semi-pure-mutable
 */
export function buildDateOf(doc: Document | undefined): string {
  const instant = doc?.querySelector?.("[data-build-version] time[datetime]")?.getAttribute("datetime") ?? "";
  return /^\d{4}-\d{2}-\d{2}/.test(instant) ? instant.slice(0, 10) : "unknown";
}

/**
 * Summary: The function shall return the first extension a save dialog's types offer, or that of a file name, and "none" without one.
 * @purity pure
 */
export function typeOf(typesOrName: { description?: string; accept?: Record<string, string[]> }[] | string): string {
  if (typeof typesOrName === "string") {
    const match = /(\.[A-Za-z0-9+]{1,15})$/.exec(typesOrName);
    return match ? match[1].toLowerCase() : "none";
  }
  const first = Object.values(typesOrName?.[0]?.accept ?? {})[0]?.[0];
  return typeof first === "string" && /^\.[A-Za-z0-9+]{1,15}$/.test(first) ? first.toLowerCase() : "none";
}

/**
 * @purity pure
 * @returns ASCII letters, digits and "_" only
 */
function errorNameOf(error: unknown): string {
  const name = String((error as { name?: unknown } | null | undefined)?.name ?? "").replace(/[^A-Za-z0-9_]/g, "");
  return name || "Error";
}

/**
 * Spec: INV-109 (4).
 * Summary: The function shall write the message in ASCII (\u escapes for other characters, apostrophes for quotes) with the file names replaced and at most MESSAGE_MAX_CHARS characters kept, or only HIDDEN_MESSAGE when it still holds a path character ("\", "/" or "~").
 * @purity pure
 */
export function cleanMessage(message: unknown, names: string[] = []): string {
  let text = String(message ?? "");
  for (const name of names) text = text.split(name).join("<name>");
  if (/[\\/~]/.test(text)) return HIDDEN_MESSAGE;
  text = text
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/"/g, "'")
    .replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return text.length > MESSAGE_MAX_CHARS ? `${text.slice(0, MESSAGE_MAX_CHARS)}...` : text;
}
