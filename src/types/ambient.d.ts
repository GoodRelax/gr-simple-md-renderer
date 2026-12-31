// Type declarations for the type check only (npm run typecheck); the build never reads this file.

// Why: plantuml-encoder ships no types; the app calls encode() only (PlantUmlTextEncoder).
declare module "plantuml-encoder" {
  const plantumlEncoder: { encode(text: string): string };
  export default plantumlEncoder;
}

// Why: vite.config.js serves this virtual module (tools/spellDictionary.mjs, dictionaryModule).
declare module "grsmd-spell-dictionary" {
  const packed: import("../js/spellPack.ts").PackedDictionary;
  export default packed;
}

// Why: vite.config.js serves these virtual modules (workerSources): the worker's script as text, and highlight.js and mermaid as text for the dev server only.
declare module "grsmd-worker-source" {
  const source: string;
  export default source;
}
declare module "grsmd-hljs-source" {
  const source: string;
  export default source;
}
declare module "grsmd-mermaid-source" {
  const source: string;
  export default source;
}

// Why: vite.config.js serves this virtual module (tools/ownPartRules.mjs, ownClasses): the classes of the app's own parts, with spaces between them.
declare module "grsmd-own-classes" {
  const names: string;
  export default names;
}

// Why: main.ts imports KaTeX's style sheet for Vite to inline; TypeScript 7 checks side-effect imports, and the import has no value.
declare module "katex/dist/katex.min.css";

interface Window {
  // Why: the one global the core and the on-demand libraries share (src/js/boot.ts, INV-81 (4)).
  __grsmdBoot: import("../js/boot.ts").GrsmdBoot;
  // Why: boot.ts makes the launch file with the window's own File constructor.
  File: typeof File;
  // Why: the File System Access API is Chromium only; the app checks for it before use.
  showSaveFilePicker?(options?: SaveFilePickerOptions): Promise<FileSystemFileHandle>;
  showDirectoryPicker?(options: { mode: "read"; startIn?: FileSystemHandle }): Promise<FileSystemDirectoryHandle>;
}

// Why: the options of showSaveFilePicker that LocalFileAccess passes (File System Access API).
interface SaveFilePickerOptions {
  id?: string;
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
  excludeAcceptAllOption?: boolean;
  startIn?: FileSystemHandle | "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";
}

// Why: the File System Access API is Chromium only; the app checks for these before use.
interface DataTransferItem {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}

interface FileSystemHandle {
  queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
}

// Why: the on-demand libraries reach the boot through globalThis; boot.ts sets it on a Window it receives, hence both declarations.
declare var __grsmdBoot: import("../js/boot.ts").GrsmdBoot;
