import { describe, it, expect } from "vitest";
import ApplicationState from "../js/classes/ApplicationState.ts";

describe("AT-APS ApplicationState (spec 3.2; FS-01 the text, FS-06 the theme)", () => {
  describe("AT-APS-01 FS-01, FS-06 initial state", () => {
    it("should start currentThemeState as 'light'", () => {
      const state = new ApplicationState();
      expect(state.currentThemeState).toBe("light");
    });

    it("should start markdownText as an empty string", () => {
      const state = new ApplicationState();
      expect(state.markdownText).toBe("");
    });
  });

  describe("AT-APS-02 FS-06 setTheme()", () => {
    it("should change currentThemeState to 'dark'", () => {
      const state = new ApplicationState();
      state.setTheme("dark");
      expect(state.currentThemeState).toBe("dark");
    });

    it("should change currentThemeState back to 'light'", () => {
      const state = new ApplicationState();
      state.setTheme("dark");
      state.setTheme("light");
      expect(state.currentThemeState).toBe("light");
    });

    it("should accept arbitrary string values", () => {
      const state = new ApplicationState();
      state.setTheme("high-contrast" as "dark");
      expect(state.currentThemeState).toBe("high-contrast");
    });
  });

  describe("AT-APS-03 FS-01 setMarkdownText()", () => {
    it("should store the given markdown text", () => {
      const state = new ApplicationState();
      state.setMarkdownText("# Hello World");
      expect(state.markdownText).toBe("# Hello World");
    });

    it("should overwrite the previous text", () => {
      const state = new ApplicationState();
      state.setMarkdownText("first");
      state.setMarkdownText("second");
      expect(state.markdownText).toBe("second");
    });

    it("should take an empty string", () => {
      const state = new ApplicationState();
      state.setMarkdownText("something");
      state.setMarkdownText("");
      expect(state.markdownText).toBe("");
    });

    it("should keep multiline markdown", () => {
      const state = new ApplicationState();
      const md = "# Title\n\nParagraph\n\n- item 1\n- item 2";
      state.setMarkdownText(md);
      expect(state.markdownText).toBe(md);
    });
  });
});
