import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Mock } from "vitest";
import type { CodeViewMeta } from "../js/classes/SourceFileRenderer.ts";
import type { Library } from "../js/libraryNames.ts";
import type { HLJSApi } from "highlight.js";

describe("SourceFileRenderer", () => {
  let SourceFileRenderer: typeof import("../js/classes/SourceFileRenderer.ts").default;
  let showToastMock: Mock;
  let hljsMock: Record<"getLanguage" | "highlight" | "highlightAuto", Mock>;

  beforeEach(async () => {
    vi.resetModules();

    showToastMock = vi.fn();

    // Injected hljs stub: only "python" is "bundled"
    hljsMock = {
      getLanguage: vi.fn((lang) => (lang === "python" ? {} : undefined)),
      highlight: vi.fn((text, opts) => ({
        value: `<span class="hljs-keyword">${text}</span>`,
      })),
      highlightAuto: vi.fn((text) => ({
        value: `<span class="hljs-auto">${text}</span>`,
      })),
    };

    // Mock utils.ts
    vi.doMock("../js/utils.ts", () => ({
      escapeHtml: (s: string) =>
        s
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;"),
      formatDateTime: vi.fn(() => "2024-01-01 12:00:00"),
      applyTheme: vi.fn(),
      showToast: showToastMock,
    }));

    const mod = await import("../js/classes/SourceFileRenderer.ts");
    SourceFileRenderer = mod.default;
  });

  function createRenderer() {
    const config = {
      codeView: {
        defaultTheme: "dark",
        keyHintDurationMs: 3000,
        toastDurationMs: 3000,
        reloadUnavailableMsg: "Reload works only in Chrome and Edge.",
        reloadNoFileMsg: "No file to reload. Drop a file first.",
      },
    };
    const previewEl = document.createElement("div");
    return {
      renderer: new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, hljsMock as unknown as HLJSApi, false),
      previewEl,
      config,
    };
  }

  describe("AT-SFR-02 FS-03, spec 5.5: constructor", () => {
    it("stores config reference", () => {
      const { renderer, config } = createRenderer();
      expect(renderer._cfg).toBe(config);
    });

    it("stores previewEl reference", () => {
      const { renderer, previewEl } = createRenderer();
      expect(renderer._previewEl).toBe(previewEl);
    });

    it("stores injected hljs reference", () => {
      const { renderer } = createRenderer();
      expect(renderer._hljs).toBe(hljsMock);
    });

    it("initializes _fileHandle to null", () => {
      const { renderer } = createRenderer();
      expect(renderer._fileHandle).toBeNull();
    });

    it("initializes _fileName to empty string", () => {
      const { renderer } = createRenderer();
      expect(renderer._fileName).toBe("");
    });

    it("initializes _lastScrollTop to 0", () => {
      const { renderer } = createRenderer();
      expect(renderer._lastScrollTop).toBe(0);
    });
  });

  describe("AT-SFR-03 FS-07, INV-13: destroy()", () => {
    it("clears previewEl innerHTML", () => {
      const { renderer, previewEl } = createRenderer();
      previewEl.innerHTML = "<p>content</p>";
      renderer.destroy();
      expect(previewEl.innerHTML).toBe("");
    });

    it("resets _fileHandle to null", () => {
      const { renderer } = createRenderer();
      renderer._fileHandle = { getFile: vi.fn() } as unknown as FileSystemFileHandle;
      renderer.destroy();
      expect(renderer._fileHandle).toBeNull();
    });

    it("resets _fileName to empty string", () => {
      const { renderer } = createRenderer();
      renderer._fileName = "test.py";
      renderer.destroy();
      expect(renderer._fileName).toBe("");
    });

    it("resets _lastScrollTop to 0", () => {
      const { renderer } = createRenderer();
      renderer._lastScrollTop = 500;
      renderer.destroy();
      expect(renderer._lastScrollTop).toBe(0);
    });

    it("AT-SFR-14 (INV-86, G10; review M1) the code view's lines are taken away from the last up (WebKit: linear, not quadratic), also when the view is drawn again", () => {
      const { renderer, previewEl } = createRenderer();
      const lines = '<div id="codeViewBody"><span class="code-line">1</span><span class="code-line">2</span><span class="code-line">3</span></div>';
      const removed: (string | null)[] = [];
      const original = Element.prototype.remove;
      vi.spyOn(Element.prototype, "remove").mockImplementation(function (this: Element) {
        if (this.classList.contains("code-line")) removed.push(this.textContent);
        return original.call(this);
      });
      previewEl.innerHTML = lines;
      renderer.destroy();
      expect([removed, previewEl.innerHTML]).toEqual([["3", "2", "1"], ""]);
      removed.length = 0;
      previewEl.innerHTML = lines;
      renderer._show("x\n", new File(["x\n"], "a.txt"), null);
      expect(removed).toEqual(["3", "2", "1"]);
      expect(previewEl.querySelectorAll(".code-line")).toHaveLength(2);
      vi.restoreAllMocks();
    });
  });

  describe("AT-SFR-04 FS-03, INV-05, spec 5.3: _buildCodeBody()", () => {
    it("highlights a bundled language", () => {
      const { renderer } = createRenderer();
      const result = renderer._buildCodeBody("x = 1", { name: "a.py" } as unknown as File);
      expect(hljsMock.highlight).toHaveBeenCalledWith("x = 1", {
        language: "python",
      });
      expect(result.language).toBe("python");
      expect(result.html).toContain("hljs-keyword");
    });

    it("shows unknown extension as plaintext without highlightAuto", () => {
      const { renderer } = createRenderer();
      const result = renderer._buildCodeBody("<b>", { name: "a.unknownext" } as unknown as File);
      expect(hljsMock.highlightAuto).not.toHaveBeenCalled();
      expect(hljsMock.highlight).not.toHaveBeenCalled();
      expect(result.language).toBe("plaintext");
      expect(result.html).toContain("&lt;b&gt;");
    });

    it("shows a registered language missing from the bundle as plaintext", () => {
      const { renderer } = createRenderer();
      // .ps1 maps to "powershell", which the stub does not provide
      const result = renderer._buildCodeBody("<b>", { name: "a.ps1" } as unknown as File);
      expect(hljsMock.getLanguage).toHaveBeenCalled();
      expect(hljsMock.highlight).not.toHaveBeenCalled();
      expect(hljsMock.highlightAuto).not.toHaveBeenCalled();
      expect(result.language).toBe("plaintext");
      expect(result.html).toContain("&lt;b&gt;");
    });
  });

  describe("AT-SFR-05 INV-07: source guard", () => {
    it("has no external https:// import", () => {
      // Vitest root is the project root (vite.config.js test.root)
      const src = readFileSync(
        resolve(process.cwd(), "src/js/classes/SourceFileRenderer.ts"),
        "utf-8",
      );
      expect(src).not.toMatch(/import[^;]*from\s*["']https:\/\//);
      expect(src).not.toContain("cdnjs");
    });
  });

  describe("AT-SFR-06 FS-03, spec 5.5: _splitHighlightedLines()", () => {
    it("splits plain text by newlines", () => {
      const { renderer } = createRenderer();
      const result = renderer._splitHighlightedLines("line1\nline2\nline3");
      expect(result).toHaveLength(3);
      expect(result[0]).toBe("line1");
      expect(result[1]).toBe("line2");
      expect(result[2]).toBe("line3");
    });

    it("handles single line without newlines", () => {
      const { renderer } = createRenderer();
      const result = renderer._splitHighlightedLines("single line");
      expect(result).toHaveLength(1);
      expect(result[0]).toBe("single line");
    });

    it("handles empty string", () => {
      const { renderer } = createRenderer();
      const result = renderer._splitHighlightedLines("");
      expect(result).toHaveLength(1);
      expect(result[0]).toBe("");
    });

    it("properly closes and reopens spans across line boundaries", () => {
      const { renderer } = createRenderer();
      // Simulate hljs output where a span crosses a newline
      const html = '<span class="hljs-keyword">if\ntrue</span>';
      const result = renderer._splitHighlightedLines(html);
      expect(result).toHaveLength(2);
      // First line: span opened and closed at end
      expect(result[0]).toBe('<span class="hljs-keyword">if</span>');
      // Second line: span reopened at start and closed at end
      expect(result[1]).toBe('<span class="hljs-keyword">true</span>');
    });

    it("handles nested spans across line boundaries", () => {
      const { renderer } = createRenderer();
      const html =
        '<span class="hljs-meta"><span class="hljs-keyword">import\nos</span></span>';
      const result = renderer._splitHighlightedLines(html);
      expect(result).toHaveLength(2);
      // First line: both spans opened and closed
      expect(result[0]).toBe(
        '<span class="hljs-meta"><span class="hljs-keyword">import</span></span>',
      );
      // Second line: both spans reopened and closed
      expect(result[1]).toBe(
        '<span class="hljs-meta"><span class="hljs-keyword">os</span></span>',
      );
    });

    it("handles lines with no spans", () => {
      const { renderer } = createRenderer();
      const html = "plain\ntext\nonly";
      const result = renderer._splitHighlightedLines(html);
      expect(result).toEqual(["plain", "text", "only"]);
    });
  });

  describe("reload()", () => {
    it("AT-SFR-07a FS-04, INV-15: shows toast when fileHandle is null", async () => {
      const { renderer, config } = createRenderer();
      renderer._fileHandle = null;

      await renderer.reload("light");

      expect(showToastMock).toHaveBeenCalledWith(
        config.codeView.reloadUnavailableMsg,
        config.codeView.toastDurationMs,
      );
    });

    it("AT-SFR-01 where drops give file handles, a file without one says there is no file (release test N5)", async () => {
      const { config, previewEl } = createRenderer();
      const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, hljsMock as unknown as HLJSApi, true);
      await renderer.reload("light");
      expect(showToastMock).toHaveBeenCalledWith(config.codeView.reloadNoFileMsg, config.codeView.toastDurationMs);
      expect(showToastMock).not.toHaveBeenCalledWith(config.codeView.reloadUnavailableMsg, expect.anything());
    });

    it("AT-SFR-07b FS-04, INV-15: does not modify previewEl when fileHandle is null", async () => {
      const { renderer, previewEl } = createRenderer();
      renderer._fileHandle = null;
      previewEl.innerHTML = "<p>original</p>";

      await renderer.reload("dark");

      expect(previewEl.innerHTML).toBe("<p>original</p>");
    });
  });

  describe("decoded text (INV-89, SC-27)", () => {
    const lines = (el: HTMLDivElement) => [...el.querySelectorAll(".code-line")].map((x) => x.textContent);
    const sjisFile = () => new File([Uint8Array.from([0x82, 0xa0, 0x0d, 0x0a])], "a.txt", { lastModified: 5 });
    beforeEach(() => {
      vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom has none
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("AT-SFR-08 render shows the decoded text given, not file.text()", async () => {
      const { renderer, previewEl } = createRenderer();
      const file = sjisFile();
      const text = vi.spyOn(file, "text");
      const meta = await renderer.render(file, null, "dark", () => true, "\u3042\nsecond") as CodeViewMeta;
      expect(text).not.toHaveBeenCalled();
      expect(lines(previewEl)).toEqual(["\u3042", "second"]);
      expect([meta.fileName, meta.fileSize, meta.lineCount]).toEqual(["a.txt", 4, 2]);
    });

    it("AT-SFR-09 reload reads through readText (the opened encoding)", async () => {
      const { renderer, previewEl } = createRenderer();
      const handle = { getFile: async () => sjisFile() };
      await renderer.render(new File(["x"], "a.txt"), handle as unknown as FileSystemFileHandle, "dark", () => true, "x");
      const readText = vi.fn(async (_file: File) => "decoded\nagain");
      const meta = await renderer.reload("dark", () => true, readText) as CodeViewMeta;
      expect(readText.mock.calls[0][0].name).toBe("a.txt");
      expect(lines(previewEl)).toEqual(["decoded", "again"]);
      expect(meta.lineCount).toBe(2);
    });

    it("AT-FT-23 INV-21 (2)-(4) on Reload: readText answers null (a question said no, or the view went stale): nothing is drawn and reload gives null", async () => {
      const { renderer, previewEl } = createRenderer();
      const handle = { getFile: async () => sjisFile() };
      await renderer.render(new File(["x"], "a.txt"), handle as unknown as FileSystemFileHandle, "dark", () => true, "x");
      const before = previewEl.innerHTML;
      const meta = await renderer.reload("dark", () => true, async () => null);
      expect(meta).toBeNull();
      expect(previewEl.innerHTML).toBe(before);
    });

    it("AT-SFR-10 showText draws another text of the same file: name, size and date stay, the line count follows", async () => {
      const { renderer, previewEl } = createRenderer();
      expect(renderer.showText("x")).toBeNull(); // no file shown
      await renderer.render(new File(["abc"], "a.py", { lastModified: 7 }), null, "dark", () => true, "abc");
      const meta = renderer.showText("one\ntwo\nthree");
      expect(lines(previewEl)).toEqual(["one", "two", "three"]);
      expect(meta).toEqual({ fileName: "a.py", fileSize: 3, lineCount: 3, language: "python", updatedAtStr: "2024-01-01 12:00:00" });
    });

    it("AT-SFR-11 retarget: Reload reads the written file; the view is not drawn again", async () => {
      const { renderer, previewEl } = createRenderer();
      await renderer.render(new File(["abc"], "a.py"), null, "dark", () => true, "abc\nd");
      const before = previewEl.innerHTML;
      const written = { getFile: async () => new File(["new"], "b.py") };
      const meta = renderer.retarget(new File(["12345"], "b.py", { lastModified: 9 }), written as unknown as FileSystemFileHandle);
      expect(previewEl.innerHTML).toBe(before);
      expect(meta).toEqual({ fileName: "b.py", fileSize: 5, lineCount: 2, language: "python", updatedAtStr: "2024-01-01 12:00:00" });
      await renderer.reload("dark", () => true, (f) => f.text());
      expect(lines(previewEl)).toEqual(["new"]);
      renderer.destroy();
      expect(renderer.retarget(new File(["x"], "c.py"), written as unknown as FileSystemFileHandle)).toBeNull();
    });

    it("AT-SFR-12 highlightText (the code editor, INV-86): highlight.js HTML for a bundled language; null without it, or for another language", () => {
      const { renderer } = createRenderer();
      expect(renderer.highlightText("x<", "python")).toBe('<span class="hljs-keyword">x<</span>');
      expect(renderer.highlightText("x", "json")).toBeNull();
      expect(renderer.highlightText("x", null)).toBeNull();
      const config = { codeView: { highlightWaitMs: 10 } };
      const waiting = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], document.createElement("div"), null, false, () => new Promise(() => {}));
      expect(waiting.highlightText("x", "python")).toBeNull();
    });

    it("AT-SFR-13 recolor (highlight.js came late) does not draw over the code editor: only while the view's body is shown", async () => {
      const config = { codeView: { highlightWaitMs: 1 } };
      const previewEl = document.createElement("div");
      const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, null, false, () => new Promise(() => {}));
      await renderer.render(new File(["a"], "a.py"), null, "dark", () => true, "a");
      renderer.useLibrary("hljs", hljsMock as unknown as Library);
      previewEl.innerHTML = '<div id="codeEditBody"></div>';
      expect(renderer.recolor()).toBeNull();
      expect(previewEl.innerHTML).toBe('<div id="codeEditBody"></div>');
      renderer.showText("b");
      expect(renderer.recolor()).toBeNull(); // shown colored already
      expect((previewEl.querySelector("#codeViewBody") as Element).innerHTML).toContain("hljs-keyword");
    });
  });

  // Spec: 5.19.5.
  describe("AT-SFR-30 releaseCodeView takes the view's lines away from the last up in timed pieces, and turns to the first down after two slow pieces in a row when that end is faster", () => {
    const LINES = 3000;
    let clock: number;
    let taken: ("end" | "start")[];

    /** Summary: The function shall fake a browser whose removal at each end costs what the cost functions say, for the lines left; the last line, at both ends, is not counted. */
    function fakeBrowser(cost: { end: (left: number) => number; start: (left: number) => number }) {
      const preview = document.createElement("div");
      preview.innerHTML = `<div id="codeViewBody">${'<span class="code-line">x</span>'.repeat(LINES)}</div>`;
      const body = preview.firstChild as Element;
      const original = Element.prototype.remove;
      vi.spyOn(Element.prototype, "remove").mockImplementation(function (this: Element) {
        if (this.parentNode === body && body.childNodes.length > 1) {
          const isEnd = this === body.lastChild;
          taken.push(isEnd ? "end" : "start");
          clock += isEnd ? cost.end(body.childNodes.length) : cost.start(body.childNodes.length);
        }
        return original.call(this);
      });
      return preview;
    }
    const counts = () => ({ end: taken.filter((at) => at === "end").length, start: taken.filter((at) => at === "start").length });

    beforeEach(() => {
      clock = 0;
      taken = [];
    });
    afterEach(() => vi.restoreAllMocks());

    it("(a) the start slow (WebKit): all from the end, the start never timed", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: () => 0.001, start: (left) => left * 0.001 });
      releaseCodeView(preview, () => clock);
      expect([counts(), preview.querySelector("#codeViewBody")]).toEqual([{ end: LINES - 1, start: 0 }, null]);
    });

    it("(b) the end slow (Firefox): two pieces of 256 from the end, the rest from the start", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: (left) => left * 0.001, start: () => 0.001 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: 512, start: LINES - 1 - 512 });
    });

    it("(c) a timing of the start slowed down by another task keeps the slow end for two more pieces, whose timing turns to the start", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      let disturbed = 4;
      const preview = fakeBrowser({ end: (left) => left * 0.001, start: () => (disturbed-- > 0 ? 100 : 0.001) });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: 1024, start: LINES - 1 - 1024 });
    });

    it("(e) one slow piece alone (a pause of the browser) in the fast end: the start is not timed", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      let removals = 0;
      const preview = fakeBrowser({ end: () => (++removals % 512 === 0 ? 50 : 0.001), start: (left) => left * 0.001 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: LINES - 1, start: 0 });
    });

    it("(d) both ends fast, or a clock that tells nothing: from the end, as before", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: () => 0, start: () => 0 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: LINES - 1, start: 0 });
    });
  });
});
