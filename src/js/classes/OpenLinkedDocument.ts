// Spec: INV-149, 5.32.
// Summary: The use case shall find a linked Markdown document within the folder the reader allowed and hand it to a new tab.

import { launchFolderPath, linkedFilePath } from "../linkedFilePath.ts";
import { linkedFileName } from "../linkAddresses.ts";
import type { FileReference } from "../fileReference.ts";
import { matchLinkedDocument } from "../matchLinkedDocument.ts";
import type { FolderProofPort, SourcePlace } from "../matchLinkedDocument.ts";

export type LinkNotice = "wrongFolder" | "noFolderAccess" | "rootPath" | "copyFailed" | "unsupportedType" | "notFound" | "noFolderSelected" | "cannotRead" | "noNewTab" | "noOriginal" | "unsafeName";

type Source = {
  readonly location: SourcePlace | null;
  readonly session: { readonly documentId: number; readonly baselineFileBytes: Uint8Array | null } | null;
};

type FolderPort<Folder, Target> = FolderProofPort<Folder> & {
  pickFolder: (start: FileReference | Folder | null) => Promise<Folder | null>;
  readTarget: (folder: Folder, names: string[]) => Promise<Target | "notFound">;
  copyFolder: (path: string) => Promise<boolean>;
};

type LinkedTab<Folder, Target> = {
  handOver: (folder: Folder, names: string[], target: Target, isCurrent: () => boolean) => Promise<boolean>;
  cancel: () => void;
};

type TabPort<Folder, Target> = {
  readonly hasOriginal: boolean;
  openLinkedTab: () => LinkedTab<Folder, Target> | null;
};

type StartTab = () => boolean;

type Questions = {
  askHigher: (name: string) => boolean;
  tell: (reason: LinkNotice, name: string) => void;
};

type Base<Folder> = {
  folder: Folder;
  names: string[];
  key: SourcePlace | number | null;
};

type Origin = {
  key: Base<object>["key"];
  place: SourcePlace | null;
  bytes: Uint8Array | null;
  isCurrent: () => boolean;
};

/**
 * Spec: INV-149.
 * Summary: The class shall keep the tab's chosen folder and the last document position verified in it.
 */
export default class OpenLinkedDocument<Folder extends object, Target extends object> {
  declare _source: Source;
  declare _folders: FolderPort<Folder, Target>;
  declare _tabs: TabPort<Folder, Target>;
  declare _questions: Questions;
  declare _base: Base<Folder> | null;
  declare _documentVersion: number;

  /**
   * Spec: INV-149.
   * @purity non-pure
   */
  constructor(source: Source, folders: FolderPort<Folder, Target>, tabs: TabPort<Folder, Target>, questions: Questions) {
    this._source = source;
    this._folders = folders;
    this._tabs = tabs;
    this._questions = questions;
    this._base = null;
    this._documentVersion = 0;
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall keep the permission that came with a file after the receiving tab checked it.
   * @purity non-pure
   */
  remember(folder: Folder, names: string[], reference: FileReference) {
    const place = this._source.location;
    if (place?.fileHandle === reference) this._base = { folder, names: names.slice(), key: place };
  }

  /**
   * Spec: INV-149, 5.32.2.
   * Summary: The method shall invalidate openings started before the document was replaced.
   * @purity non-pure
   */
  documentChanged(_previous: SourcePlace | null) {
    this._documentVersion++;
  }

  /**
   * Spec: INV-149, 5.32.4.
   * Summary: The method shall keep the shared folder or request the notice for a file opened on its own.
   * @purity non-pure
   */
  acceptFolder(place: { folder: Folder; names: string[]; handle: FileReference } | null, name: string) {
    if (place) this.remember(place.folder, place.names, place.handle);
    else this._questions.tell("noFolderAccess", name);
  }

  /**
   * Spec: INV-149, 5.32.3.
   * Summary: The method shall allow a failed handover to close a tab that has received no reader input.
   * @purity semi-pure-immutable
   */
  canCloseTab(hasOpeningRequested: boolean, hasTextToLose: boolean): boolean {
    return !hasOpeningRequested && !hasTextToLose;
  }

  /**
   * Spec: INV-149.
   * Why: Reload keeps the file location, Save As supplies the saved location, and a pasted document is identified by its number.
   * @purity semi-pure-mutable
   */
  _origin(): Origin {
    const place = this._source.location;
    const session = this._source.session;
    const documentId = session?.documentId;
    const version = this._documentVersion;
    /** Spec: INV-149. @purity semi-pure-mutable */
    const isCurrent = () => {
      if (this._documentVersion !== version) return false;
      return this._source.location === place && this._source.session?.documentId === documentId;
    };
    return { key: place ?? documentId ?? null, place, bytes: session?.baselineFileBytes ?? null, isCurrent };
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall reject an unusable address before asking for any access.
   * @purity non-pure
   */
  async openLink(href: string): Promise<void> {
    const name = linkedFileName(href);
    const first = linkedFilePath([], href);
    if ("reason" in first && first.reason !== "outside") {
      this._questions.tell(first.reason, name);
      return;
    }
    if (!this._tabs.hasOriginal) {
      this._questions.tell("noOriginal", name);
      return;
    }
    const origin = this._origin();
    const provisional: { tab: LinkedTab<Folder, Target> | null } = { tab: null };
    /** @purity non-pure */
    const startTab = () => {
      provisional.tab ??= this._tabs.openLinkedTab();
      if (provisional.tab) return true;
      this._questions.tell("noNewTab", name);
      return false;
    };
    try {
      const kept = this._base;
      const base = kept?.key === origin.key ? kept : await this._baseFor(origin, name, startTab);
      if (!base || !origin.isCurrent()) return;
      await this._follow(base, origin, href, name, startTab, provisional);
    } catch {
      provisional.tab?.cancel();
      provisional.tab = null;
      if (origin.isCurrent()) this._questions.tell("cannotRead", name);
    } finally {
      provisional.tab?.cancel();
    }
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall verify the document in the kept folder before asking for a new choice.
   * @purity non-pure
   */
  async _baseFor(origin: Origin, name: string, startTab: StartTab): Promise<Base<Folder> | null> {
    const kept = this._base;
    if (kept) {
      const names = await matchLinkedDocument(this._folders, kept.folder, origin.place, origin.bytes).catch(
        /** Spec: INV-149. @purity pure */
        () => null,
      );
      if (!origin.isCurrent()) return null;
      if (names) {
        const base = { folder: kept.folder, names, key: origin.key };
        // Why: A second link may have acquired a new folder during the check.
        return this._base === kept ? this._keep(base, origin) : base;
      }
    }
    const chosen = await this._choose(origin, name, null, startTab);
    return chosen && this._keep(chosen, origin);
  }

  /**
   * Spec: INV-149.
   * Why: Another drop or save may have replaced the current file while the picker was open.
   * @purity non-pure
   */
  _keep(base: Base<Folder>, origin: Origin): Base<Folder> | null {
    if (!origin.isCurrent()) return null;
    this._base = base;
    return base;
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall ask for a folder and accept it only after checking the current file or the previous folder.
   * @purity non-pure
   */
  async _choose(origin: Origin, name: string, previous: Base<Folder> | null, startTab: StartTab): Promise<Base<Folder> | null> {
    const { place, key } = origin;
    if (place?.fullPath) {
      const path = launchFolderPath(place.fullPath);
      const copied = path ? await this._folders.copyFolder(path) : false;
      if (!origin.isCurrent()) return null;
      if (!copied) this._questions.tell("copyFailed", name);
    }
    if (!origin.isCurrent()) return null;
    const folder = await this._folders.pickFolder(place?.fileHandle ?? previous?.folder ?? null);
    if (!origin.isCurrent()) return null;
    if (!folder) {
      this._questions.tell("noFolderSelected", name);
      return null;
    }
    if (!startTab()) return null;
    const names = await this._locate(folder, origin, previous);
    if (!origin.isCurrent()) return null;
    if (!names) {
      this._questions.tell("wrongFolder", name);
      return null;
    }
    return { folder, names, key };
  }

  /**
   * Spec: INV-149.
   * Why: The empty last name of an unknown document lets a higher folder add its prefix without losing the starting folder.
   * @purity semi-pure-mutable
   */
  async _locate(folder: Folder, origin: Origin, previous: Base<Folder> | null): Promise<string[] | null> {
    if (previous) {
      const prefix = await this._folders.resolveInside(folder, previous.folder);
      return prefix?.length ? [...prefix, ...previous.names] : null;
    }
    const { place, bytes } = origin;
    if (!place?.fileHandle && !place?.fullPath) return [""];
    return matchLinkedDocument(this._folders, folder, place, bytes);
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall allow one higher choice and keep it when the target can be read there.
   * @purity non-pure
   */
  async _follow(
    initial: Base<Folder>,
    origin: Origin,
    href: string,
    name: string,
    startTab: StartTab,
    provisional: { tab: LinkedTab<Folder, Target> | null },
  ): Promise<void> {
    let base = initial;
    let path = linkedFilePath(base.names, href);
    if ("reason" in path && path.reason === "outside") {
      if (!this._questions.askHigher(name)) return;
      const higher = await this._choose(origin, name, base, startTab);
      if (!higher) return;
      base = higher;
      path = linkedFilePath(base.names, href);
    }
    if ("reason" in path) {
      this._questions.tell(path.reason === "outside" ? "cannotRead" : path.reason, name);
      return;
    }
    if (!startTab() || !provisional.tab) return;
    let target: Target | "notFound";
    try {
      target = await this._folders.readTarget(base.folder, path.names);
    } catch (error) {
      if (this._base === base && origin.isCurrent()) this._base = null;
      throw error;
    }
    if (!origin.isCurrent()) return;
    if (target === "notFound") {
      this._questions.tell("notFound", name);
      return;
    }
    if (base !== initial && this._base === initial) this._keep(base, origin);
    const sent = await provisional.tab.handOver(base.folder, path.names, target, origin.isCurrent);
    if (!sent && origin.isCurrent()) this._questions.tell("noNewTab", name);
  }
}
