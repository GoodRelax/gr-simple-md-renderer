import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Mock } from "vitest";
import type { Library } from "../js/libraryNames.ts";
import type { CodeColorizerPort } from "../js/libraryPorts.ts";
import { splitHighlightedLines } from "../js/highlightedLines.ts";
import { shownBy } from "./helpers/codeViewShown.ts";

describe("SourceFileRenderer", () => {
  let SourceFileRenderer: typeof import("../js/classes/SourceFileRenderer.ts").default;
  let showToastMock: Mock;
  let colorizerMock: Record<"isKnownLanguage" | "color" | "detect", Mock>;

  beforeEach(async () => {
    vi.resetModules();

    showToastMock = vi.fn();

    // Why: The stub bundles only "python", so every other language takes the way of a missing one.
    colorizerMock = {
      isKnownLanguage: vi.fn((language) => language === "python"),
      color: vi.fn((text) => ({ html: `<span class="hljs-keyword">${text}</span>`, isFailed: false })),
      detect: vi.fn(() => "python"),
    };

    vi.doMock("../js/textTransforms.ts", async () => ({
      ...(await vi.importActual("../js/textTransforms.ts")),
      formatDateTime: vi.fn(() => "2024-01-01 12:00:00"),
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
        reloadUnavailableMsg: "Reload needs access to the file.",
        reloadNoFileMsg: "No file to reload. Drop a file first.",
      },
    };
    const previewEl = document.createElement("div");
    return {
      renderer: new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, colorizerMock as unknown as CodeColorizerPort, false, showToastMock),
      previewEl,
      config,
    };
  }

  describe("AT-SFR-02 FS-03, spec 5.5: constructor", () => {
    it("should store the config that it is given", () => {
      const { renderer, config } = createRenderer();
      expect(renderer._cfg).toBe(config);
    });

    it("should store the preview element that it is given", () => {
      const { renderer, previewEl } = createRenderer();
      expect(renderer._previewEl).toBe(previewEl);
    });

    it("should store the injected colorizer", () => {
      const { renderer } = createRenderer();
      expect(renderer._colorizer).toBe(colorizerMock);
    });

    it("should start with an empty _fileName", () => {
      const { renderer } = createRenderer();
      expect(renderer._fileName).toBe("");
    });

    it("should start with _lastScrollTop 0", () => {
      const { renderer } = createRenderer();
      expect(renderer._lastScrollTop).toBe(0);
    });
  });

  describe("AT-SFR-03 FS-07, INV-13: destroy()", () => {
    it("should clear the innerHTML of the preview element", () => {
      const { renderer, previewEl } = createRenderer();
      previewEl.innerHTML = "<p>content</p>";
      renderer.destroy();
      expect(previewEl.innerHTML).toBe("");
    });

    it("should reset _fileName to an empty string", () => {
      const { renderer } = createRenderer();
      renderer._fileName = "test.py";
      renderer.destroy();
      expect(renderer._fileName).toBe("");
    });

    it("should reset _lastScrollTop to 0", () => {
      const { renderer } = createRenderer();
      renderer._lastScrollTop = 500;
      renderer.destroy();
      expect(renderer._lastScrollTop).toBe(0);
    });

    it("AT-SFR-14 (INV-86) should take the code view's lines away from the last up (WebKit: linear, not quadratic), also when the view is drawn again (G10; review M1)", () => {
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
      renderer._show("x\n", new File(["x\n"], "a.txt"));
      expect(removed).toEqual(["3", "2", "1"]);
      expect(previewEl.querySelectorAll(".code-line")).toHaveLength(2);
      vi.restoreAllMocks();
    });
  });

  describe("AT-SFR-04 FS-03, INV-05, spec 5.3: _buildCodeBody()", () => {
    it("should highlight a bundled language", () => {
      const { renderer } = createRenderer();
      const result = renderer._buildCodeBody("x = 1", { name: "a.py" } as unknown as File);
      expect(colorizerMock.color).toHaveBeenCalledWith("x = 1", "python");
      expect(result.language).toBe("python");
      expect(result.html).toContain("hljs-keyword");
    });

    it("should show an unknown extension as plaintext, without detecting a language", () => {
      const { renderer } = createRenderer();
      const result = renderer._buildCodeBody("<b>", { name: "a.unknownext" } as unknown as File);
      expect(colorizerMock.detect).not.toHaveBeenCalled();
      expect(colorizerMock.color).not.toHaveBeenCalled();
      expect(result.language).toBe("plaintext");
      expect(result.html).toContain("&lt;b&gt;");
    });

    it("should show a registered language that the bundle does not hold as plaintext", () => {
      const { renderer } = createRenderer();
      // Why: The name .ps1 maps to "powershell", which the stub does not provide.
      const result = renderer._buildCodeBody("<b>", { name: "a.ps1" } as unknown as File);
      expect(colorizerMock.isKnownLanguage).toHaveBeenCalled();
      expect(colorizerMock.color).not.toHaveBeenCalled();
      expect(colorizerMock.detect).not.toHaveBeenCalled();
      expect(result.language).toBe("plaintext");
      expect(result.html).toContain("&lt;b&gt;");
    });
  });

  describe("AT-SFR-05 INV-07: source guard", () => {
    it("should have no external https:// import", () => {
      // Why: The root of vitest is the project root (vite.config.js test.root).
      const src = readFileSync(
        resolve(process.cwd(), "src/js/classes/SourceFileRenderer.ts"),
        "utf-8",
      );
      expect(src).not.toMatch(/import[^;]*from\s*["']https:\/\//);
      expect(src).not.toContain("cdnjs");
    });
  });

  describe("AT-SFR-06 FS-03, spec 5.5: splitHighlightedLines()", () => {
    it("should split plain text at its newlines", () => {
      const result = splitHighlightedLines("line1\nline2\nline3").lines;
      expect(result).toHaveLength(3);
      expect(result[0]).toBe("line1");
      expect(result[1]).toBe("line2");
      expect(result[2]).toBe("line3");
    });

    it("should give one line for a text without newlines", () => {
      const result = splitHighlightedLines("single line").lines;
      expect(result).toHaveLength(1);
      expect(result[0]).toBe("single line");
    });

    it("should give one empty line for an empty string", () => {
      const result = splitHighlightedLines("").lines;
      expect(result).toHaveLength(1);
      expect(result[0]).toBe("");
    });

    it("should close a span at the end of a line and open it again on the next line", () => {
      const html = '<span class="hljs-keyword">if\ntrue</span>';
      const result = splitHighlightedLines(html).lines;
      expect(result).toHaveLength(2);
      expect(result[0]).toBe('<span class="hljs-keyword">if</span>');
      expect(result[1]).toBe('<span class="hljs-keyword">true</span>');
    });

    it("should close and open again every nested span at a line boundary", () => {
      const html =
        '<span class="hljs-meta"><span class="hljs-keyword">import\nos</span></span>';
      const result = splitHighlightedLines(html).lines;
      expect(result).toHaveLength(2);
      expect(result[0]).toBe(
        '<span class="hljs-meta"><span class="hljs-keyword">import</span></span>',
      );
      expect(result[1]).toBe(
        '<span class="hljs-meta"><span class="hljs-keyword">os</span></span>',
      );
    });

    it("should split lines that hold no spans", () => {
      const html = "plain\ntext\nonly";
      const result = splitHighlightedLines(html).lines;
      expect(result).toEqual(["plain", "text", "only"]);
    });
  });

  describe("reload()", () => {
    it("AT-SFR-07a (FS-04, INV-15) should show a toast when fileHandle is null", async () => {
      const { renderer, config } = createRenderer();

      await renderer.reload(null, () => true, (file) => file.text(), () => {});

      expect(showToastMock).toHaveBeenCalledWith(
        config.codeView.reloadUnavailableMsg,
        config.codeView.toastDurationMs,
      );
    });

    it("AT-SFR-01 should say that there is no file when a file came without a handle where drops give file handles (release test N5)", async () => {
      const { config, previewEl } = createRenderer();
      const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, colorizerMock as unknown as CodeColorizerPort, true, showToastMock);
      await renderer.reload(null, () => true, (file) => file.text(), () => {});
      expect(showToastMock).toHaveBeenCalledWith(config.codeView.reloadNoFileMsg, config.codeView.toastDurationMs);
      expect(showToastMock).not.toHaveBeenCalledWith(config.codeView.reloadUnavailableMsg, expect.anything());
    });

    it("AT-SFR-07b (FS-04, INV-15) should not change the preview element when fileHandle is null", async () => {
      const { renderer, previewEl } = createRenderer();
      previewEl.innerHTML = "<p>original</p>";

      await renderer.reload(null, () => true, (file) => file.text(), () => {});

      expect(previewEl.innerHTML).toBe("<p>original</p>");
    });
  });

  describe("decoded text (INV-89, SC-27)", () => {
    const lines = (el: HTMLDivElement) => [...el.querySelectorAll(".code-line")].map((x) => x.textContent);
    const sjisFile = () => new File([Uint8Array.from([0x82, 0xa0, 0x0d, 0x0a])], "a.txt", { lastModified: 5 });
    beforeEach(() => {
      vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // Why: jsdom has no scrollTo.
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("AT-SFR-08 should show the decoded text that render is given, not file.text()", async () => {
      const { renderer, previewEl } = createRenderer();
      const file = sjisFile();
      const text = vi.spyOn(file, "text");
      const [meta] = await shownBy((onShown) => renderer.render(file, () => true, "\u3042\nsecond", onShown));
      expect(text).not.toHaveBeenCalled();
      expect(lines(previewEl)).toEqual(["\u3042", "second"]);
      expect([meta.fileName, meta.fileSize, meta.lineCount]).toEqual(["a.txt", 4, 2]);
    });

    it("AT-SFR-38 (INV-144) should reset both preview scroll axes before inserting a new code view", async () => {
      const { renderer, previewEl } = createRenderer();
      previewEl.innerHTML = '<div id="codeViewBody"><span class="code-line">old</span></div>';
      previewEl.scrollTop = 420;
      previewEl.scrollLeft = 120;
      const resetOpenScroll = renderer._resetOpenScroll.bind(renderer);
      const reset = vi.spyOn(renderer, "_resetOpenScroll").mockImplementation(() => {
        expect(previewEl.firstElementChild).toBeNull();
        resetOpenScroll();
        expect([previewEl.scrollTop, previewEl.scrollLeft]).toEqual([0, 0]);
      });

      await renderer.render(new File(["new"], "new.txt"), () => true, "new", () => {});

      expect(reset).toHaveBeenCalledTimes(1);
      expect(lines(previewEl)).toEqual(["new"]);
    });

    it("AT-SFR-09 should read through readText (the opened encoding) on reload", async () => {
      const { renderer, previewEl } = createRenderer();
      const handle = { getFile: async () => sjisFile() };
      await renderer.render(new File(["x"], "a.txt"), () => true, "x", () => {});
      const readText = vi.fn(async (_file: File) => "decoded\nagain");
      const [meta] = await shownBy((onShown) => renderer.reload(handle as unknown as FileSystemFileHandle, () => true, readText, onShown));
      expect(readText.mock.calls[0][0].name).toBe("a.txt");
      expect(lines(previewEl)).toEqual(["decoded", "again"]);
      expect(meta.lineCount).toBe(2);
    });

    it("AT-SFR-34 (INV-89 (6)) should tell the size and the time of the file that the reload read, also when the view is drawn again later", async () => {
      const { renderer } = createRenderer();
      const handle = { getFile: async () => sjisFile() };
      await renderer.render(new File(["x"], "a.txt", { lastModified: 86_400_000 }), () => true, "x", () => {});
      const [reloaded] = await shownBy((onShown) => renderer.reload(handle as unknown as FileSystemFileHandle, () => true, async () => "decoded", onShown));
      expect(reloaded.fileSize).toBe(4);
      renderer.showText("decoded");
      expect(renderer.currentMeta()).toEqual(reloaded);
    });

    it("AT-FT-23 (INV-21 (2)-(4)) should draw nothing and tell nothing on Reload when readText answers null (a question said no, or the view went stale)", async () => {
      const { renderer, previewEl } = createRenderer();
      const handle = { getFile: async () => sjisFile() };
      await renderer.render(new File(["x"], "a.txt"), () => true, "x", () => {});
      const before = previewEl.innerHTML;
      const meta = await shownBy((onShown) => renderer.reload(handle as unknown as FileSystemFileHandle, () => true, async () => null, onShown));
      expect(meta).toEqual([]);
      expect(previewEl.innerHTML).toBe(before);
    });

    it("AT-SFR-10 should keep the name, size and date and follow the line count when showText draws another text of the same file", async () => {
      const { renderer, previewEl } = createRenderer();
      renderer.showText("x"); // Why: No file is shown yet.
      expect([renderer.currentMeta(), lines(previewEl)]).toEqual([null, []]);
      await renderer.render(new File(["abc"], "a.py", { lastModified: 7 }), () => true, "abc", () => {});
      renderer.showText("one\ntwo\nthree");
      expect(lines(previewEl)).toEqual(["one", "two", "three"]);
      expect(renderer.currentMeta()).toEqual({ fileName: "a.py", fileSize: 3, lineCount: 3, language: "python", updatedAtStr: "2024-01-01 12:00:00" });
    });

    it("AT-SFR-11 should take the name of a written file, not draw the view again for it, and read on Reload the file that it is given", async () => {
      const { renderer, previewEl } = createRenderer();
      await renderer.render(new File(["abc"], "a.py"), () => true, "abc\nd", () => {});
      const before = previewEl.innerHTML;
      const written = { getFile: async () => new File(["new"], "b.py") };
      renderer.takeSavedFile(new File(["12345"], "b.py", { lastModified: 9 }));
      expect(previewEl.innerHTML).toBe(before);
      expect(renderer.currentMeta()).toEqual({ fileName: "b.py", fileSize: 5, lineCount: 2, language: "python", updatedAtStr: "2024-01-01 12:00:00" });
      await renderer.reload(written as unknown as FileSystemFileHandle, () => true, (f) => f.text(), () => {});
      expect(lines(previewEl)).toEqual(["new"]);
      renderer.destroy();
      renderer.takeSavedFile(new File(["x"], "c.py"));
      expect(renderer.currentMeta()).toBeNull();
    });

    it("AT-SFR-12 (INV-86) should give highlight.js HTML from highlightText (the code editor) for a bundled language, and null without highlight.js or for another language", () => {
      const { renderer } = createRenderer();
      expect(renderer.highlightText("x<", "python")).toBe('<span class="hljs-keyword">x<</span>');
      expect(renderer.highlightText("x", "json")).toBeNull();
      expect(renderer.highlightText("x", null)).toBeNull();
      const config = { codeView: { highlightWaitMs: 10 } };
      const waiting = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], document.createElement("div"), null, false, vi.fn(), () => new Promise(() => {}));
      expect(waiting.highlightText("x", "python")).toBeNull();
    });

    it("AT-SFR-37 (INV-80 (1)) should give the shown lines and their text to Find, of the view alone and not of an element of a document with the same id, and none while no code is shown", () => {
      const { renderer, previewEl } = createRenderer();
      previewEl.innerHTML = '<div class="md-block"><div id="codeViewBody"><p>of the document</p></div></div>';
      expect([renderer.readCodeLineElements().length, renderer.readDrawnLinesText()]).toEqual([0, ""]);
      previewEl.innerHTML += '<div id="codeViewBody"><span class="code-line">a <b>cat</b></span><span class="code-line"></span></div>';
      expect(Array.from(renderer.readCodeLineElements())).toEqual([...previewEl.querySelectorAll(".code-line")]);
      expect(renderer.readDrawnLinesText()).toBe("a cat\n");
    });

    it("AT-SFR-13 should recolor (highlight.js came late) only while the view's body is shown, and not draw over the code editor", async () => {
      const config = { codeView: { highlightWaitMs: 1 } };
      const previewEl = document.createElement("div");
      const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, null, false, vi.fn(), () => new Promise(() => {}));
      await renderer.render(new File(["a"], "a.py"), () => true, "a", () => {});
      const viewRecolored = vi.fn();
      renderer.setColoringListener({ viewRecolored, editorColorsChanged: vi.fn() });
      renderer.useLibrary("hljs", colorizerMock as unknown as Library);
      previewEl.innerHTML = '<div id="codeEditBody"></div>';
      renderer.recolor();
      expect(previewEl.innerHTML).toBe('<div id="codeEditBody"></div>');
      renderer.showText("b");
      renderer.recolor(); // Why: The second showing is colored already.
      expect(viewRecolored).not.toHaveBeenCalled();
      expect((previewEl.querySelector("#codeViewBody") as Element).innerHTML).toContain("hljs-keyword");
    });
  });

  describe("Large code views (FS-03)", () => {
    it("AT-SFR-39 (FS-03) should preserve the flat markup for 2,000 lines", async () => {
      const { renderer, previewEl } = createRenderer();
      const text = "<&\n".repeat(1_999);
      await renderer.render(new File([text], "small.txt"), () => true, text, () => {});
      const expected = '<span class="code-line">&lt;&amp;</span>'.repeat(1_999) + '<span class="code-line"></span>';
      expect(previewEl.innerHTML).toBe(`<div id="codeViewBody">${expected}</div>`);
    });

    it.each([
      [2_001, 8, 209],
      [100_000, 391, 160],
    ])("AT-SFR-40 (FS-03) should group %s lines into numbered blocks and include the empty last line", async (lineCount, blockCount, lastBlockLines) => {
      const { renderer, previewEl } = createRenderer();
      const text = "x\n".repeat(lineCount - 1);
      await renderer.render(new File([text], "large.txt"), () => true, text, () => {});

      const blocks = Array.from(previewEl.querySelectorAll<HTMLElement>("#codeViewBody > .code-line-block"));
      expect(blocks).toHaveLength(blockCount);
      expect(blocks.map((block) => [
        block.style.getPropertyValue("--code-block-start").trim(),
        block.style.getPropertyValue("--code-block-lines").trim(),
        block.childElementCount,
      ])).toEqual(Array.from({ length: blockCount }, (_, index) => {
        const count = index === blockCount - 1 ? lastBlockLines : 256;
        return [String(index * 256), String(count), count];
      }));
      const lines = renderer.readCodeLineElements();
      expect(lines).toHaveLength(lineCount);
      expect(lines[lineCount - 1].textContent).toBe("");
    }, 20_000);

    it("AT-SFR-41 (INV-80) should read the lines in order across blocks and exclude width samples", async () => {
      const { renderer, previewEl } = createRenderer();
      const sourceLines = Array.from({ length: 2_001 }, (_, index) => `line ${index}`);
      const wideLine = `\t${"wide".repeat(300)}`;
      sourceLines[1_900] = wideLine;
      const text = sourceLines.join("\n");
      await renderer.render(new File([text], "ordered.txt"), () => true, text, () => {});

      expect(previewEl.querySelector(".code-width-probe")?.textContent).toContain(wideLine);
      expect(Array.from(renderer.readCodeLineElements(), (line) => line.textContent)).toEqual(sourceLines);
      expect(renderer.readDrawnLinesText()).toBe(text);
    });

    it("AT-SFR-43 (INV-152) should keep at most 64 width samples for 5,000 distinct Japanese lines", async () => {
      const { renderer, previewEl } = createRenderer();
      const sourceLines = Array.from({ length: 5_000 }, (_, index) => `${"\u65e5".repeat(1 + index % 80)} ${index}`);
      const widest = "\u754c".repeat(100);
      sourceLines[4_999] = widest;
      const text = sourceLines.join("\n");
      await renderer.render(new File([text], "japanese.txt"), () => true, text, () => {});

      const samples = Array.from(previewEl.querySelectorAll(".code-width-line"), (line) => line.textContent);
      expect(samples.length).toBeLessThanOrEqual(64);
      expect(samples).toContain(widest);
      expect(samples).not.toContain(sourceLines[0]);
    });

    it("AT-SFR-44 (INV-152) should keep a wide tabbed line with fewer characters than its rivals", async () => {
      const { renderer, previewEl } = createRenderer();
      const sourceLines = Array.from({ length: 2_001 }, (_, index) => `${" ".repeat(index % 96)}\tx`);
      const widest = `${"\t".repeat(30)}end`;
      sourceLines[1_901] = widest;
      const text = sourceLines.join("\n");
      await renderer.render(new File([text], "tabs.txt"), () => true, text, () => {});

      const samples = Array.from(previewEl.querySelectorAll(".code-width-line"), (line) => line.textContent);
      expect(samples.length).toBeLessThanOrEqual(64);
      expect(samples).toContain(widest);
    });

    it("AT-SFR-45 (INV-152) should sample a far line whose wide glyphs outrank longer mixed text", async () => {
      const { renderer, previewEl } = createRenderer();
      const widest = `${"\u754c".repeat(550)}<&`;
      const sourceLines = Array.from({ length: 5_000 }, (_, index) =>
        index < 60 ? `${"x".repeat(600)}\u65e5${index}` : `row ${index}`,
      );
      sourceLines[4_800] = widest;
      const text = sourceLines.join("\n");
      await renderer.render(new File([text], "far.txt"), () => true, text, () => {});

      const samples = Array.from(previewEl.querySelectorAll(".code-width-line"), (line) => line.textContent);
      expect(samples).toContain(widest);
      expect(renderer.readCodeLineElements()[4_800].textContent).toBe(widest);
    });

    it("AT-SFR-47 (INV-152) should bound probe elements for distant lines with dense syntax and hidden marks", async () => {
      const { renderer, previewEl } = createRenderer();
      const tokenLine = "7,".repeat(3_000);
      const coloredLine = '<span class="hljs-number">7</span>,'.repeat(3_000);
      const prefix = `[\n${"0,\n".repeat(1_998)}`;
      const suffix = `\n"${"a\u200b".repeat(1_025)}"\n]`;
      const text = prefix + tokenLine + suffix;
      colorizerMock.isKnownLanguage.mockReturnValue(true);
      colorizerMock.color.mockReturnValue({ html: prefix + coloredLine + suffix, isFailed: false });

      await renderer.render(new File([text], "dense.json"), () => true, text, () => {});

      const probe = previewEl.querySelector(".code-width-probe");
      expect(probe?.textContent).toContain(tokenLine);
      expect(probe?.querySelectorAll("*").length).toBeLessThanOrEqual(66);
      expect(previewEl.querySelectorAll(".code-line .hljs-number")).toHaveLength(3_000);
      expect(previewEl.querySelectorAll(".code-line .grsmd-hidden-mark")).toHaveLength(1_025);
    });

    it("AT-SFR-48 (INV-152) should reuse grouped line lookups until the body is replaced", async () => {
      const { renderer } = createRenderer();
      const text = "x\n".repeat(2_000) + "old";
      await renderer.render(new File([text], "lines.txt"), () => true, text, () => {});

      const first = renderer.readCodeLineElements();
      expect(renderer.readCodeLineElements()).toBe(first);

      renderer.showText("x\n".repeat(2_000) + "new");
      const next = renderer.readCodeLineElements();
      expect(next[2_000].textContent).toBe("new");
      expect(renderer.readCodeLineElements()).toBe(next);
      renderer.destroy();
      expect(renderer.readCodeLineElements()).toHaveLength(0);
    });

    it("AT-SFR-49 (INV-152) should release whole blocks and the probe without timing line removal", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const { renderer, previewEl } = createRenderer();
      const text = "x\n".repeat(2_000) + "last";
      await renderer.render(new File([text], "grouped.txt"), () => true, text, () => {});
      const body = previewEl.querySelector("#codeViewBody")!;
      const firstBlock = body.firstElementChild!;
      const probe = body.lastElementChild!;
      const now = vi.fn(() => 0);

      releaseCodeView(previewEl, now);

      expect(now).not.toHaveBeenCalled();
      expect(previewEl.children).toHaveLength(0);
      expect(body.children).toHaveLength(0);
      expect(firstBlock.children).toHaveLength(256);
      expect(probe.matches(".code-width-probe")).toBe(true);
      expect(probe.children).toHaveLength(1);
    });

    it("AT-SFR-42 (INV-81, INV-86) should keep the blocks when late color spans cross their borders", async () => {
      const config = { codeView: { highlightWaitMs: 10 } };
      const previewEl = document.createElement("div");
      const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, null, false, vi.fn(), async () => null);
      const text = `${"x\n".repeat(255)}before\nafter${"\nx".repeat(1_744)}`;
      const blockSizes = () => Array.from(previewEl.querySelectorAll("#codeViewBody > .code-line-block"), (block) => block.childElementCount);
      await renderer.render(new File([text], "large.py"), () => true, text, () => {});
      const before = blockSizes();
      expect(before).toEqual([256, 256, 256, 256, 256, 256, 256, 209]);
      expect(renderer.readCodeLineElements()[255].innerHTML).toBe("before");

      renderer.useLibrary("hljs", colorizerMock as unknown as Library);
      renderer.recolor();

      expect(blockSizes()).toEqual(before);
      const lines = renderer.readCodeLineElements();
      expect(lines[255].innerHTML).toBe('<span class="hljs-keyword">before</span>');
      expect(lines[256].innerHTML).toBe('<span class="hljs-keyword">after</span>');
      expect(renderer.readDrawnLinesText()).toBe(text);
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

    it("(a) should take all lines from the end and never time the start when the start is slow (WebKit)", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: () => 0.001, start: (left) => left * 0.001 });
      releaseCodeView(preview, () => clock);
      expect([counts(), preview.querySelector("#codeViewBody")]).toEqual([{ end: LINES - 1, start: 0 }, null]);
    });

    it("(b) should take two pieces of 256 from the end and the rest from the start when the end is slow (Firefox)", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: (left) => left * 0.001, start: () => 0.001 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: 512, start: LINES - 1 - 512 });
    });

    it("(c) should keep the slow end for two more pieces, whose timing turns to the start, when another task slowed down a timing of the start", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      let disturbed = 4;
      const preview = fakeBrowser({ end: (left) => left * 0.001, start: () => (disturbed-- > 0 ? 100 : 0.001) });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: 1024, start: LINES - 1 - 1024 });
    });

    it("(e) should not time the start when one piece alone is slow (a pause of the browser) in the fast end", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      let removals = 0;
      const preview = fakeBrowser({ end: () => (++removals % 512 === 0 ? 50 : 0.001), start: (left) => left * 0.001 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: LINES - 1, start: 0 });
    });

    it("(d) should take the lines from the end, as before, when both ends are fast or the clock tells nothing", async () => {
      const { releaseCodeView } = await import("../js/classes/SourceFileRenderer.ts");
      const preview = fakeBrowser({ end: () => 0, start: () => 0 });
      releaseCodeView(preview, () => clock);
      expect(counts()).toEqual({ end: LINES - 1, start: 0 });
    });
  });
});
