export default class ApplicationState {
  declare currentTheme: "light" | "dark";
  declare markdownText: string;

  /** @purity non-pure */
  constructor() {
    this.currentTheme = "light";
    this.markdownText = "";
  }

  /** @purity non-pure */
  setTheme(theme: "light" | "dark") {
    this.currentTheme = theme;
  }

  /** @purity non-pure */
  setMarkdownText(text: string) {
    this.markdownText = text;
  }
}
