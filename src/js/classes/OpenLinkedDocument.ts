// Spec: INV-149, 5.32.
// Summary: The use case shall find a linked Markdown document within the folder the reader allowed and hand it to a new tab.

import { launchFolderPath, linkedFilePath } from "../linkedFilePath.ts";
import { linkedFileName } from "../linkAddresses.ts";
import type { FileReference } from "../fileReference.ts";
import type { LinkedCopy } from "../launcherLink.ts";
import { browserHandleOf, matchLinkedDocument } from "../matchLinkedDocument.ts";
import { linkedOpeningStateMachine, runLinkedTransition } from "../runLinkedTransitions.ts";
import { errorNameForLog } from "../textTransforms.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTurn from "./EventTurn.ts";
import type { FolderProofPort, SourcePlace } from "../matchLinkedDocument.ts";

export type LinkNotice = "wrongFolder" | "noFolderAccess" | "rootPath" | "copyFailed" | "unsupportedType" | "notFound" | "noFolderSelected" | "cannotRead" | "noNewTab" | "noAnswer" | "receiptFailed" | "noOriginal" | "unsafeName" | "notOpened";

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
  readonly delivered?: Promise<boolean>;
  handOver: (folder: Folder, names: string[], target: Target, isCurrent: () => boolean) => Promise<boolean>;
  cancel: () => void;
};

type TabPort<Folder, Target> = {
  readonly hasOriginal: boolean;
  openLinkedTab: () => LinkedTab<Folder, Target> | null;
};

/**
 * Spec: INV-149 (7).
 * Summary: The port shall let the launcher open a linked file in the folder of the document that the launcher opened.
 */
type LauncherPort = {
  readonly hasFolderChoice: boolean; // Summary: The field shall tell that the browser can let the reader choose a folder.
  folderNames: () => readonly string[] | null; // Summary: The method shall return the way to the document's folder, or null when the launcher opens no links of the document.
  requestCopy: (names: readonly string[]) => Promise<LinkedCopy>;
  openCopy: (url: string) => boolean;
};

type OpeningInput = keyof typeof linkedOpeningStateMachine;

type Questions = {
  askHigher: (name: string) => boolean;
  tell: (reason: LinkNotice, name: string) => void;
};

type Base<Folder> = {
  folder: Folder;
  folderNames: string[];
  key: object | number | null;
  choice: number;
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
  declare _launcher: LauncherPort | null;
  declare _base: Base<Folder> | null;
  declare _documentVersion: number;
  declare _turn: EventTurn;
  _openings = new Set<() => void>();
  _lastOpeningNumber = 0;
  _lastChoice = 0;
  _lastRemembered = 0;

  // Section: semi-pure-mutable

  /**
   * Spec: INV-149.
   * Why: Reload keeps the file location, Save As supplies the saved location, and a pasted document is identified by its number.
   * @purity semi-pure-mutable
   */
  _readOrigin(): Origin {
    const place = this._source.location;
    const session = this._source.session;
    const documentId = session?.documentId;
    const version = this._documentVersion;
    const source = place?.linkSource ?? place;
    /** Spec: INV-149. @purity semi-pure-mutable */
    const isCurrent = () => {
      if (version !== this._documentVersion) return false;
      const current = this._source.location;
      return (current?.linkSource ?? current) === source && this._source.session?.documentId === documentId;
    };
    return { key: source ?? documentId ?? null, place, bytes: session?.baselineFileBytes ?? null, isCurrent };
  }

  /**
   * Spec: INV-149 (7).
   * Summary: The method shall return the names on the way to a linked file that the launcher can open, or null.
   * @purity semi-pure-mutable
   */
  _launcherNames(href: string): string[] | null {
    const folderNames = this._launcher?.folderNames() ?? null;
    if (folderNames === null) return null;
    const path = linkedFilePath({ folderNames }, href);
    return "names" in path ? path.names : null;
  }

  // Section: non-pure

  /** Spec: INV-149, 11-t. @purity non-pure */
  constructor(source: Source, folders: FolderPort<Folder, Target>, tabs: TabPort<Folder, Target>, questions: Questions, turn = new EventTurn(), launcher: LauncherPort | null = null) {
    this._turn = turn;
    this._source = source;
    this._folders = folders;
    this._tabs = tabs;
    this._questions = questions;
    this._launcher = launcher;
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
    if (browserHandleOf(place) === reference) this._keep({ folder, folderNames: names.slice(0, -1), key: place?.linkSource ?? place, choice: ++this._lastChoice });
  }

  /**
   * Spec: INV-149, 5.32.2.
   * Summary: The method shall invalidate openings started before the document was replaced.
   * @purity non-pure
   */
  documentChanged() {
    this._documentVersion++;
    for (const stop of this._openings) stop();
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
   * Spec: INV-149.
   * Summary: The method shall reject an unusable address before asking for any access.
   * @purity non-pure
   */
  async openLink(href: string, isCurrentDocumentShown = true): Promise<void> {
    if (!isCurrentDocumentShown) return;
    const name = linkedFileName(href);
    const launcherNames = this._launcherNames(href);
    if (launcherNames === null && this._launcher?.hasFolderChoice === false) {
      this._questions.tell("notOpened", name);
      return;
    }
    const first = linkedFilePath([], href);
    if ("reason" in first && first.reason !== "outside") {
      this._questions.tell(first.reason, name);
      return;
    }
    if (!this._tabs.hasOriginal) {
      this._questions.tell("noOriginal", name);
      return;
    }
    return this._follow(this._readOrigin(), href, name, launcherNames);
  }

  /** Spec: 11-t. @purity non-pure */
  _keep(base: Base<Folder>) {
    if (base.choice < this._lastRemembered) return;
    this._lastRemembered = base.choice;
    this._base = base;
  }

  /** Spec: 11-t. @purity non-pure */
  _follow(origin: Origin, href: string, name: string, launcherNames: string[] | null): Promise<void> {
    const { _folders: folders, _questions: questions, _turn: turn } = this;
    const openingNumber = ++this._lastOpeningNumber;
    const kept = this._base;
    const opening = { currentLinkedState: "starting" };
    let base = kept;
    let chosen: Folder | null = null;
    let choice = 0;
    let higher: Base<Folder> | null = null;
    let path = linkedFilePath(base ?? [], href);
    let tab: LinkedTab<Folder, Target> | null = null;
    let target: Target | null = null;
    let isDelivered = false;
    let copyUrl = "";
    let finish!: () => void;
    /** @purity non-pure */
    const done = new Promise<void>((resolve) => { finish = resolve; });

    /** @purity non-pure */
    const post = turn.entry((event: OpeningInput, take?: () => void) => {
      if (opening.currentLinkedState === "ended") return;
      if (!origin.isCurrent()) events.post("sourceDocumentReplaced");
      else events.post(event, take ?? null);
    });
    const stop = () => post("sourceDocumentReplaced");
    const tell = (reason: LinkNotice) => questions.tell(reason, name);

    /** @purity non-pure */
    const failed = turn.entry((error: unknown) => {
      console.error(`Linked opening ${openingNumber} failed`, errorNameForLog(error));
      post("accessFailed");
    });

    /** @purity non-pure */
    const cancelTab = () => {
      const previous = tab;
      tab = null;
      previous?.cancel();
    };

    /** @purity non-pure */
    const stepFailed = (error: unknown) => {
      console.error(`Linked opening ${openingNumber} failed`, errorNameForLog(error));
      cancelTab(); // Why: A notice can throw after the opening has entered its final state.
      post("stepFailed");
      return true;
    };

    /** @purity non-pure */
    const watch = (opened: LinkedTab<Folder, Target>, result: Promise<boolean>) => {
      /** @purity non-pure */
      result.then(turn.entry((sent) => {
        if (opened === tab) post("deliveryEnded", () => void (isDelivered = sent));
      })).catch(turn.entry(/** @purity non-pure */ (error) => {
        console.error(`Linked delivery for opening ${openingNumber} failed`, errorNameForLog(error));
        if (opened === tab) post("deliveryEnded");
      }));
    };

    /** @purity non-pure */
    const askLauncher = () => {
      /** @purity non-pure */
      this._launcher!.requestCopy(launcherNames!).then(turn.entry((copy) => {
        if (copy === "notFound") return post("targetMissing");
        if (copy === "refused") return post("copyRefused");
        post("copyMade", () => void (copyUrl = copy.url));
      })).catch(failed);
    };

    /** @purity non-pure */
    const openTab = (): false | void => {
      if (tab) return;
      tab = this._tabs.openLinkedTab();
      if (!tab) {
        post("tabBlocked");
        return false;
      }
      if (tab.delivered) watch(tab, tab.delivered);
    };

    /** @purity non-pure */
    const pickFolder = () => {
      const start = browserHandleOf(origin.place) ?? (opening.currentLinkedState === "choosingHigherFolder" ? base?.folder : null);
      /** @purity non-pure */
      folders.pickFolder(start ?? null).then(turn.entry((folder) => {
        if (!folder) return post("folderDeclined");
        /** @purity non-pure */
        post("folderChosen", () => {
          chosen = folder;
          choice = ++this._lastChoice;
        });
      })).catch(failed);
    };

    /** @purity non-pure */
    const chooseFolder = () => {
      const fullPath = origin.place?.fullPath;
      if (!fullPath) return pickFolder();
      const parent = launchFolderPath(fullPath);
      const copied = parent ? folders.copyFolder(parent) : Promise.resolve(false);
      /** @purity non-pure */
      copied.then(turn.entry((hasCopied) => post(hasCopied ? "folderPathCopied" : "folderPathNotCopied"))).catch(failed);
    };

    /** @purity non-pure */
    const located = turn.entry((folderNames: string[] | null) => {
      if (!folderNames) return post("sourceMissing");
      /** @purity non-pure */
      post("sourceLocated", () => {
        base = { folder: chosen ?? kept!.folder, folderNames, key: origin.key, choice: choice || kept!.choice };
        if (opening.currentLinkedState === "locatingKeptFolder") higher = base;
        path = linkedFilePath(base, href);
      });
    });

    /** @purity semi-pure-mutable */
    const isConditionTrue = (condition: string) => {
      if (condition === "isDelivered") return isDelivered;
      if (condition === "isInLauncherFolder") return launcherNames !== null;
      if (condition === "isOutsideLauncherFolder") return launcherNames === null;
      const hasFolderChoice = this._launcher?.hasFolderChoice !== false;
      if (condition === "hasNoFolderChoice") return !hasFolderChoice;
      if (condition === "hasBaseOfSource") return hasFolderChoice && kept?.key === origin.key;
      if (condition === "hasBaseOfOther") return hasFolderChoice && kept !== null && kept.key !== origin.key;
      const route = "names" in path ? "isInside" : path.reason === "outside" ? "isOutside" : "isUnsafe";
      return condition === route;
    };
    const isGuardTrue = (guard: string) => guard.split("&&").every(isConditionTrue);

    /** @purity non-pure */
    const runAction = (action: string): void | false => {
      switch (action) {
        case "askLauncher": return askLauncher();
        case "openCopy":
          if (!this._launcher!.openCopy(copyUrl)) tell("noNewTab");
          return;
        case "openTab": return openTab();
        case "cancelTab": return cancelTab();
        case "chooseFolder": return chooseFolder();
        case "pickFolder": return pickFolder();
        case "tellCopyFailed": return tell("copyFailed");
        case "askHigher":
          // Why: The blocking question must wait for the delivery machine to send the cancellation.
          turn.add(/** @purity non-pure */ () => {
            if (!origin.isCurrent()) return stop();
            post(questions.askHigher(name) ? "higherAccepted" : "higherDeclined");
          }, undefined, stepFailed);
          return;
        case "matchSource":
          matchLinkedDocument(folders, chosen ?? kept!.folder, origin.place, origin.bytes, chosen !== null).then(located).catch(failed);
          return;
        case "resolveKeptFolder":
          folders.resolveInside(chosen!, base!.folder).then(turn.entry((prefix) => located(prefix?.length ? [...prefix, ...base!.folderNames] : null))).catch(failed);
          return;
        case "keepCheckedBase":
          if (this._base === kept) this._keep(base!);
          return;
        case "keepChosenBase": return this._keep(base!);
        case "keepHigherBase":
          if (higher) this._keep(higher);
          return;
        case "forgetBase":
          if (this._base === base) this._base = null;
          return;
        case "readTarget":
          if ("names" in path) {
            /** @purity non-pure */
            folders.readTarget(base!.folder, path.names).then(turn.entry((file) => {
              if (file === "notFound") return post("targetMissing");
              post("targetRead", () => void (target = file));
            })).catch(failed);
          }
          return;
        case "sendFile":
          if ("names" in path) {
            const result = tab!.handOver(base!.folder, path.names, target!, origin.isCurrent);
            if (result !== tab!.delivered) watch(tab!, result);
          }
          return;
        case "tellPathProblem":
          if ("reason" in path && path.reason !== "outside") tell(path.reason);
          return;
        case "tellWrongFolder": return tell("wrongFolder");
        case "tellCannotRead": return tell("cannotRead");
        case "tellNoNewTab": return tell("noNewTab");
        case "tellNotOpened": return tell("notOpened");
        case "tellNoAnswer": return tell("noAnswer");
        case "tellNotFound": return tell("notFound");
        case "tellNoFolderSelected": return tell("noFolderSelected");
        default: throw new Error("Unknown linked opening action");
      }
    };

    /** @purity non-pure */
    const events = new EventDispatcher<OpeningInput, () => void>(turn, (event, take) => {
      if (opening.currentLinkedState === "ended") return;
      try {
        const current = origin.isCurrent() ? event : "sourceDocumentReplaced";
        if (current === event) take?.();
        runLinkedTransition(linkedOpeningStateMachine, opening, current, isGuardTrue, runAction);
      } catch (error) {
        stepFailed(error);
      }
      if (String(opening.currentLinkedState) === "ended") {
        this._openings.delete(stop);
        tab = null;
        finish();
      }
    });
    this._openings.add(stop);
    post("linkFollowed");
    return done;
  }
}
