import { launcherLinkStateMachine } from "../launcherLinkTransitions.ts";
import type { LauncherLinkState } from "../launcherLinkTransitions.ts";
import type { LaunchedFile } from "../launcherLink.ts";
import { selectCell } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import type EventTurn from "./EventTurn.ts";
import type { SaveOperationState } from "./RunOneSave.ts";

type LauncherLinkTrigger = keyof typeof launcherLinkStateMachine;

type LauncherLinkPorts = {
  holdsFile(): boolean;
  releaseFile(): void;
  tellLost(): void;
};

/** Spec: 11-z, INV-150. */
export default class FollowLauncherLink {
  declare _currentLauncherLinkState: LauncherLinkState;
  declare _file: LaunchedFile;
  declare _ports: LauncherLinkPorts;
  declare _post: (trigger: LauncherLinkTrigger) => void;

  /** @purity non-pure */
  constructor(turn: EventTurn, file: LaunchedFile, ports: LauncherLinkPorts) {
    this._currentLauncherLinkState = "waiting";
    this._file = file;
    this._ports = ports;
    const dispatcher = new EventDispatcher<LauncherLinkTrigger>(turn, (trigger) => this._step(trigger));
    this._post = turn.entry((trigger: LauncherLinkTrigger) => dispatcher.post(trigger));
    file.listen(this._post);
    file.openLink();
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  get currentLauncherLinkState(): LauncherLinkState {
    return this._currentLauncherLinkState;
  }

  // Section: non-pure

  /** @purity non-pure */
  noteDocumentTaken(): void {
    this._postAfterDocumentUpdate("documentSettled");
  }

  /**
   * Summary: The method shall take the end of the opening of the launched file, whether a document took the file or not.
   * Why: A refused file or a canceled question leaves nobody who can save through the link.
   * @purity non-pure
   */
  noteOpeningEnded(): void {
    this._postAfterDocumentUpdate("openingEnded");
  }

  /** @purity non-pure */
  noteSaveState(state: SaveOperationState): void {
    if (state === "preparing") this._postAfterDocumentUpdate("saveStarted");
    if (state === "idle") this._postAfterDocumentUpdate("documentSettled");
  }

  /**
   * Why: Save listeners hear idle while the document can still hold the previous location.
   * @purity non-pure
   */
  _postAfterDocumentUpdate(trigger: LauncherLinkTrigger): void {
    void Promise.resolve().then(() => this._post(trigger));
  }

  /** @purity non-pure */
  _step(trigger: LauncherLinkTrigger): void {
    const source = this._currentLauncherLinkState;
    const next = selectCell(launcherLinkStateMachine[trigger][source], (guard) => guard === "holdsFile" && this._ports.holdsFile());
    if (next === null) return;
    this._currentLauncherLinkState = next.to as LauncherLinkState;
    for (const action of next.actions) this._perform(action, trigger, source);
  }

  /** @purity non-pure */
  _perform(action: string, trigger: LauncherLinkTrigger, source: LauncherLinkState): void {
    switch (action) {
      case "closeLink": return this._file.closeLink();
      case "releaseFile": return this._ports.releaseFile();
      case "tellLost": return this._ports.tellLost();
      case "logUnexpected": return console.error(`Unexpected launcher link event ${trigger} in ${source}`);
      default: throw new Error("Unknown launcher link action");
    }
  }
}
