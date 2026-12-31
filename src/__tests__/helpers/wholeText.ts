import { vi } from "vitest";

// Why: A count of the string work on long strings, and of the writes of a whole textarea value, shows "no work on the whole text" on any machine, where a clock does not (G10, G12).
// Why: jsdom runs the textarea's value and setRangeText in JavaScript, which is native code in a browser, so its own work does not count.

const SCANS = ["indexOf", "lastIndexOf"] as const;
const PER_CHAR = ["charCodeAt", "codePointAt", "charAt", "at"] as const;
const COPIES = ["slice", "substring", "substr"] as const;
const WHOLE = ["split", "replace", "replaceAll", "match", "matchAll", "search", "includes", "localeCompare", "trim", "toLowerCase", "toUpperCase", "normalize"] as const;

/** Summary: The type shall hold each string method under its name, whatever its own arguments are. */
type StringMethod = (this: string, ...args: unknown[]) => unknown;

/** Summary: The function shall list in calls, for the strings longer than minLength, a copy (slice) longer than minLength, an indexOf or lastIndexOf that scans more than minLength chars, more than minLength char reads in all, any whole-string method, and any assignment of a textarea's value. */
export function watchWholeTextWork(
  minLength = 1000,
): { start: () => void; stop: () => void; calls: string[]; valueWrites: number } {
  const calls: string[] = [];
  const charReads = new Map<string, number>();
  let watching = false;
  let inside = 0; // Why: A count above 0 says that the code of jsdom's textarea runs.
  const counts = () => watching && inside === 0;
  for (const name of SCANS) {
    const original = String.prototype[name];
    vi.spyOn(String.prototype, name).mockImplementation(function (this: string, search: string, position?: number) {
      const at = original.call(this, search, position);
      if (counts() && this.length > minLength) {
        const from = position === undefined ? (name === "indexOf" ? 0 : this.length) : Number(position);
        const reached = at < 0 ? (name === "indexOf" ? this.length : 0) : at;
        if (Math.abs(reached - from) > minLength) calls.push(`${name} over ${Math.abs(reached - from)} chars`);
      }
      return at;
    });
  }
  for (const name of PER_CHAR) {
    const original = String.prototype[name] as StringMethod;
    vi.spyOn(String.prototype as unknown as Record<string, StringMethod>, name).mockImplementation(function (this: string, ...args: unknown[]) {
      if (counts() && this.length > minLength) charReads.set(name, (charReads.get(name) ?? 0) + 1);
      return original.apply(this, args);
    });
  }
  for (const name of COPIES) {
    const original = String.prototype[name] as StringMethod;
    vi.spyOn(String.prototype as unknown as Record<string, StringMethod>, name).mockImplementation(function (this: string, ...args: unknown[]) {
      const copy = original.apply(this, args) as string;
      if (counts() && copy.length > minLength) calls.push(`${name} of ${copy.length} chars`);
      return copy;
    });
  }
  for (const name of WHOLE) {
    const original = String.prototype[name] as StringMethod;
    vi.spyOn(String.prototype as unknown as Record<string, StringMethod>, name).mockImplementation(function (this: string, ...args: unknown[]) {
      if (counts() && this.length > minLength) calls.push(name);
      return original.apply(this, args);
    });
  }
  const proto = HTMLTextAreaElement.prototype;
  const value = Object.getOwnPropertyDescriptor(proto, "value") as Required<PropertyDescriptor>;
  const state = { valueWrites: 0 };
  vi.spyOn(proto, "value", "get").mockImplementation(function (this: HTMLTextAreaElement) {
    inside++;
    try {
      return value.get.call(this);
    } finally {
      inside--;
    }
  });
  vi.spyOn(proto, "value", "set").mockImplementation(function (this: HTMLTextAreaElement, v) {
    if (watching) state.valueWrites++;
    inside++;
    try {
      value.set.call(this, v);
    } finally {
      inside--;
    }
  });
  for (const name of ["setRangeText", "setSelectionRange"] as const) {
    const original = proto[name] as (this: HTMLTextAreaElement, ...args: unknown[]) => void;
    vi.spyOn(proto, name).mockImplementation(function (this: HTMLTextAreaElement, ...args: unknown[]) {
      inside++;
      try {
        return original.apply(this, args);
      } finally {
        inside--;
      }
    });
  }
  for (const name of ["selectionStart", "selectionEnd"] as const) {
    const original = Object.getOwnPropertyDescriptor(proto, name) as Required<PropertyDescriptor>;
    vi.spyOn(proto, name, "get").mockImplementation(function (this: HTMLTextAreaElement) {
      inside++;
      try {
        return original.get.call(this);
      } finally {
        inside--;
      }
    });
  }
  return {
    calls,
    get valueWrites() {
      return state.valueWrites;
    },
    start() {
      watching = true;
    },
    stop() {
      watching = false;
      for (const [name, n] of charReads) if (n > minLength) calls.push(`${name} x${n}`);
      charReads.clear();
    },
  };
}
