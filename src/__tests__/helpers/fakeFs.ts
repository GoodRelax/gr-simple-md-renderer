// Why: Every call goes into a shared `calls` array, so that a test can check the order.

import type { LoadedMarkdown } from "../../js/classes/DocumentSession.ts";
import { pickerTypesOf } from "../../js/classes/LocalFileAccess.ts";
import type LocalFileAccess from "../../js/classes/LocalFileAccess.ts";
import type { FileFailure, FileOnDisk, PickedFile, SavedKind } from "../../js/savingPorts.ts";

/** Summary: The type shall be a fake handle with the file's content on the fake disk and what was written. */
export type FakeFileHandle = FileSystemFileHandle & {
  calls: string[];
  state: { content: BlobPart[]; lastModified: number; written: (BlobPart | null)[] };
};

/** Summary: The type shall be LocalFileAccess with a record of what the app asked for. */
export type FakeFileAccess = LocalFileAccess & {
  calls: string[];
  downloads: { name: string; text: string | Uint8Array }[];
  writes: { handle: FileSystemFileHandle; text: string | Uint8Array }[];
  noted: (FileSystemFileHandle | null)[];
  pickerTypes: ReturnType<typeof pickerTypesOf>[];
  downloadTypes: (string | undefined)[];
};

export interface FakeFileAccessOptions {
  calls?: string[];
  canWrite?: boolean;
  permission?: Promise<string>;
  picker?: Promise<FileSystemFileHandle>;
  readLastModifiedError?: Error;
  getFileError?: Error;
  writeError?: Error;
  lastModified?: number;
  writtenLastModified?: number | null;
}

/** Summary: The function shall return a promise that the test settles. */
export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function domError(name: string, message = name): DOMException {
  return new DOMException(message, name);
}

const FAILURES: Record<string, FileFailure> = { SecurityError: "activationLost", NotFoundError: "fileGone" };

/** Summary: The function shall return the reason that LocalFileAccess answers for an error of the browser (AT-FA-23 checks the real one). */
const failureOf = (error: unknown): FileFailure => FAILURES[(error as { name?: string } | null)?.name ?? ""] ?? "failed";

/** Summary: The function shall return what LocalFileAccess answers when the user picked this file. */
export const pickedFile = (handle: FileSystemFileHandle): PickedFile => ({ fileHandle: handle, fileName: handle.name });

/** Summary: The function shall return a file as LocalFileAccess answers it. */
function fileOnDisk(content: Blob, lastModified: number): FileOnDisk {
  const readBytes = () => content.arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
  return { size: content.size, lastModified, readBytes };
}

export function fakeFileHandle(opts: {
  name?: string;
  content?: BlobPart[];
  lastModified?: number;
  permission?: "granted" | "denied" | Error | Promise<PermissionState>;
  getFileError?: Error;
  writeError?: Error;
  calls?: string[];
} = {}): FakeFileHandle {
  const calls = opts.calls ?? [];
  const state: FakeFileHandle["state"] = {
    content: opts.content ?? ["# Doc\n"],
    lastModified: opts.lastModified ?? 1000,
    written: [],
  };
  const handle = {
    kind: "file",
    name: opts.name ?? "doc.md",
    calls,
    state,
    requestPermission(desc?: { mode?: string }) {
      calls.push(`requestPermission:${desc?.mode}`);
      const p = opts.permission ?? "granted";
      if (p instanceof Error) return Promise.reject(p);
      return Promise.resolve(p);
    },
    async getFile() {
      calls.push("getFile");
      if (opts.getFileError) throw opts.getFileError;
      return new File(state.content, handle.name, { lastModified: state.lastModified });
    },
    async createWritable() {
      calls.push("createWritable");
      let pending: BlobPart | null = null;
      return {
        async write(data: BlobPart) {
          calls.push("write");
          if (opts.writeError) throw opts.writeError;
          pending = data;
        },
        async close() {
          calls.push("close");
          state.written.push(pending);
          state.content = [pending as BlobPart];
          state.lastModified += 1000;
        },
        async abort() {
          calls.push("abort");
        },
      };
    },
  };
  return handle as unknown as FakeFileHandle;
}

/** Summary: The function shall make a fake LocalFileAccess for the save use cases, which records each call and behaves as the test sets it. */
export function fakeFileAccess(opts: FakeFileAccessOptions = {}): FakeFileAccess {
  const calls = opts.calls ?? [];
  return {
    calls,
    downloads: [] as FakeFileAccess["downloads"],
    writes: [] as FakeFileAccess["writes"],
    noted: [] as FakeFileAccess["noted"],
    noteFile(this: FakeFileAccess, handle: FileSystemFileHandle | null) {
      this.noted.push(handle);
    },
    canWriteInPlace() {
      return opts.canWrite ?? true;
    },
    startPermissionRequest(_handle: FileSystemFileHandle) {
      calls.push("startPermissionRequest");
      return (opts.permission ?? Promise.resolve("granted")).then((state) => (state === "granted" ? state : "denied"), failureOf);
    },
    // Why: Two fake handles stand for one file when they share its content.
    async isSameFile(one: FakeFileHandle, other: FakeFileHandle) {
      return one === other || (one.state !== undefined && one.state === other.state);
    },
    pickerTypes: [] as FakeFileAccess["pickerTypes"],
    downloadTypes: [] as FakeFileAccess["downloadTypes"],
    startSavePicker(this: FakeFileAccess, name: string, kind: SavedKind = "markdown") {
      calls.push(`startSavePicker:${name}`);
      this.pickerTypes.push(pickerTypesOf(name, kind));
      return (opts.picker ?? Promise.resolve(fakeFileHandle({ name: "picked.md", calls }))).then(pickedFile, (error) => ({ failure: error?.name === "AbortError" ? "canceled" : failureOf(error) }));
    },
    async readLastModified(_handle: FileSystemFileHandle) {
      calls.push("readLastModified");
      if (opts.readLastModifiedError) throw opts.readLastModifiedError;
      return opts.lastModified ?? 1000;
    },
    // Why: A real disk is read without the handle's own call record, and opts.lastModified is the disk's file time (INV-111).
    async openFile(handle: FakeFileHandle) {
      calls.push("getFile"); // Why: The records of the pages (fixtures/destinations, eventOrder.test.ts) say what is asked of the browser, whatever the method of the port is called.
      if (opts.getFileError) return failureOf(opts.getFileError) === "fileGone" ? "gone" : "unreadable";
      if (handle.state) return fileOnDisk(new Blob(handle.state.content), opts.lastModified ?? handle.state.lastModified);
      const file = await handle.getFile();
      return fileOnDisk(file, file.lastModified);
    },
    // Why: On a real disk the next read sees what was written, so a write replaces the content of a fake handle too.
    async writeFile(this: FakeFileAccess, handle: FakeFileHandle, text: string | Uint8Array<ArrayBuffer>) {
      calls.push(`writeFile:${handle.name}`);
      if (opts.writeError) return { failure: failureOf(opts.writeError) };
      this.writes.push({ handle, text });
      const written = opts.writtenLastModified ?? 2000;
      if (handle.state) {
        handle.state.content = [text];
        handle.state.lastModified = written as number;
      }
      return { lastModified: written };
    },
    async readFile(handle: FileSystemFileHandle, check: (file: File) => void = () => {}) {
      calls.push("readFile");
      const file = await handle.getFile();
      check(file); // Why: LocalFileAccess.readFile checks before it reads the text (INV-18 on Reload).
      const bytes = new Uint8Array(await file.arrayBuffer());
      return {
        bytes,
        lastModified: file.lastModified,
      };
    },
    startDownload(this: FakeFileAccess, name: string, text: string | Uint8Array, mimeType?: string) {
      calls.push(`startDownload:${name}`);
      this.downloads.push({ name, text });
      this.downloadTypes.push(mimeType);
    },
  } as unknown as FakeFileAccess;
}

/** Summary: The function shall return what readFileText.readMarkdown gives for a file of this text. */
export function loadedMarkdown(text: string, given: Partial<LoadedMarkdown> = {}): LoadedMarkdown {
  return { text, encoding: "utf-8", isLossy: false, hasBom: false, bytes: null, lastModified: 1000, ...given };
}
