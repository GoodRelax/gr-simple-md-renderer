export default class ApplicationState {
  declare currentThemeState: "light" | "dark";
  declare markdownText: string;

  /** @purity non-pure */
  constructor() {
    this.currentThemeState = "light";
    this.markdownText = "";
  }

  /** @purity non-pure */
  setTheme(theme: "light" | "dark") {
    this.currentThemeState = theme;
  }

  /** @purity non-pure */
  setMarkdownText(text: string) {
    this.markdownText = text;
  }
}
