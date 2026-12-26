import { cell, row } from "../stateTable.ts";
import type { StateTable, Transition } from "../stateTable.ts";
import type ApplicationState from "./ApplicationState.ts";
import type { Theme, ViewPort } from "../renderingPorts.ts";

const THEMES = ["light", "dark"];
/** @purity pure */
const themeRow = (to: Theme) => row(THEMES, THEMES.map(() => cell(to, ["showTheme"])));

/** Spec: 11-m. */
export const themeStateMachine: StateTable = Object.freeze({
  lightThemeRequested: themeRow("light"),
  darkThemeRequested: themeRow("dark"),
});

/**
 * Spec: 11-m.
 * Summary: The class shall change the theme of the page.
 */
export default class ChangeTheme {
  declare state: ApplicationState;
  declare view: Pick<ViewPort, "applyTheme">;

  /** @purity non-pure */
  constructor(state: ApplicationState, view: Pick<ViewPort, "applyTheme">) {
    this.state = state;
    this.view = view;
  }

  /**
   * Spec: 11-m.
   * Summary: The method shall be the only one that changes the theme, so the diagrams are drawn in the theme that the page shows, and the last request wins.
   * @purity non-pure
   */
  requestTheme(theme: Theme) {
    const next = themeStateMachine[`${theme}ThemeRequested`][this.state.currentThemeState] as Transition;
    const to = next.to as Theme;
    this.state.setTheme(to);
    if (next.actions.includes("showTheme")) this.view.applyTheme(to);
  }
}
