// Fakes for the File System Access API (test code only).
// Every call is recorded in a shared `calls` array so tests can check the order.

import type MarkdownFileAccess from "../../js/classes/MarkdownFileAccess.ts";
import type { SavePickerType } from "../../js/classes/MarkdownFileAccess.ts";

/** Summary: The type shall be a fake handle with the file's content on the fake disk and what was written. */
export type FakeFileHandle = FileSystemFileHandle & {
  calls: string[];
  state: { content: BlobPart[]; lastModified: number; written: (BlobPart | null)[] };
};

/** Summary: The type shall be MarkdownFileAccess with a record of what the app asked for. */
export type FakeFileAccess = MarkdownFileAccess & {
  calls: string[];
  downloads: { name: string; text: string | Uint8Array }[];
  writes: { handle: FileSystemFileHandle; text: string | Uint8Array }[];
  noted: (FileSystemFileHandle | null)[];
  pickerTypes: (SavePickerType[] | undefined)[];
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

/** A promise whose settlement the test controls. */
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

/** Fake FileSystemFileHandle. */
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

/**
 * Fake MarkdownFileAccess for the save use cases. Each method records its
 * call; behaviour is set per test.
 */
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
      return opts.permission ?? Promise.resolve("granted");
    },
    pickerTypes: [] as FakeFileAccess["pickerTypes"], // the types argument of each startSavePicker (undefined: the Markdown default)
    downloadTypes: [] as FakeFileAccess["downloadTypes"], // the mimeType argument of each startDownload
    startSavePicker(this: FakeFileAccess, name: string, types?: SavePickerType[]) {
      calls.push(`startSavePicker:${name}`);
      this.pickerTypes.push(types);
      return opts.picker ?? Promise.resolve(fakeFileHandle({ name: "picked.md", calls }));
    },
    async readLastModified(_handle: FileSystemFileHandle) {
      calls.push("readLastModified");
      if (opts.readLastModifiedError) throw opts.readLastModifiedError;
      return opts.lastModified ?? 1000;
    },
    // Summary: the file on the fake disk (a fake handle's content, read without the handle's own call record); opts.lastModified, when given, is the disk's file time (INV-111).
    async getFile(handle: FakeFileHandle) {
      calls.push("getFile");
      if (opts.getFileError) throw opts.getFileError;
      if (!handle.state) return handle.getFile();
      return new File(handle.state.content, handle.name, { lastModified: opts.lastModified ?? handle.state.lastModified });
    },
    // Summary: a write also replaces the content of a fake handle, so the next read sees what was written, as on a real disk.
    async writeFile(this: FakeFileAccess, handle: FakeFileHandle, text: string | Uint8Array<ArrayBuffer>) {
      calls.push(`writeFile:${handle.name}`);
      if (opts.writeError) throw opts.writeError;
      this.writes.push({ handle, text });
      const written = opts.writtenLastModified ?? 2000;
      if (handle.state) {
        handle.state.content = [text];
        handle.state.lastModified = written as number;
      }
      return written;
    },
    async readFile(handle: FileSystemFileHandle, check: (file: File) => void = () => {}) {
      calls.push("readFile");
      const file = await handle.getFile();
      check(file); // as MarkdownFileAccess.readFile: before the text is read (INV-18 on Reload)
      const bytes = new Uint8Array(await file.arrayBuffer());
      return {
        bytes,
        bytesHead: bytes.slice(0, 3),
        text: await file.text(),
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
