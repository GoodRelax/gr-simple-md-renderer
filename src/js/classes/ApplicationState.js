export default class ApplicationState {
  /** @purity non-pure */
  constructor() {
    /** @type {"light"|"dark"} */
    this.currentTheme = "light";
    this.markdownText = "";
  }

  /**
   * @param {"light"|"dark"} theme
   * @purity non-pure
   */
  setTheme(theme) {
    this.currentTheme = theme;
  }

  /**
   * @param {string} text
   * @purity non-pure
   */
  setMarkdownText(text) {
    this.markdownText = text;
  }
}
