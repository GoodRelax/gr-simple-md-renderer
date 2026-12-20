// Spec: SC-16, FS-10, CON-03.
// Summary: The help holds an English and a Japanese body (.help-body[lang]), and the buttons ([data-help-lang]) choose which one is shown.
// Why: The first language follows the browser's language, and the choice is kept in this object only (memory), never stored, so a reload starts over.

export const HELP_LANGUAGES: ("en" | "ja")[] = ["en", "ja"];

export default class HelpLanguageSwitch {
  declare _bodies: Map<"en" | "ja", HTMLElement>;
  declare _buttons: Map<"en" | "ja", Element>;
  declare _language: "en" | "ja" | null;

  /**
   * @param root - the help modal (#helpModal)
   * @param browserLanguage - navigator.language, injected by main.ts
   * @purity non-pure
   */
  constructor(root: HTMLElement, browserLanguage: string) {
    this._bodies = new Map();
    this._buttons = new Map();
    for (const lang of HELP_LANGUAGES) {
      const bodies = root.querySelectorAll(`.help-body[lang="${lang}"]`);
      const buttons = root.querySelectorAll(`[data-help-lang="${lang}"]`);
      if (bodies.length !== 1 || buttons.length !== 1) {
        throw new Error(`HelpLanguageSwitch: need one body and one button for "${lang}"`);
      }
      this._bodies.set(lang, bodies[0] as HTMLElement);
      this._buttons.set(lang, buttons[0]);
      buttons[0].addEventListener("click", () => this.setLanguage(lang));
    }
    this._language = null;
    this.setLanguage(HelpLanguageSwitch.initialLanguage(browserLanguage));
  }

  /** @purity pure */
  static initialLanguage(browserLanguage: string): "en" | "ja" {
    const tag = String(browserLanguage ?? "").toLowerCase();
    return tag === "ja" || tag.startsWith("ja-") ? "ja" : "en";
  }

  /** @purity semi-pure-immutable */
  get language(): "en" | "ja" {
    return this._language as "en" | "ja";
  }

  /** @purity non-pure */
  setLanguage(lang: "en" | "ja") {
    if (!this._bodies.has(lang)) return;
    this._language = lang;
    for (const [each, body] of this._bodies) body.hidden = each !== lang;
    for (const [each, button] of this._buttons) {
      button.setAttribute("aria-pressed", String(each === lang));
    }
  }
}
