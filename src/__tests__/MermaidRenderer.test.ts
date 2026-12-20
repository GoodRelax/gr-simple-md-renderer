import { describe, it, expect, vi } from "vitest";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type { Mermaid } from "mermaid";

describe("AT-MMD-01 MermaidRenderer.initializeMermaid (CON-12)", () => {
  function initConfig(theme = "light") {
    const mermaid = { initialize: vi.fn(), run: vi.fn() };
    new MermaidRenderer(document.createElement("div"), mermaid as unknown as Mermaid).initializeMermaid(theme);
    return mermaid.initialize.mock.calls[0][0];
  }

  it("drops <img> in labels (external images, CON-12) and keeps mermaid's <style> rule", () => {
    expect(initConfig().dompurifyConfig.FORBID_TAGS).toEqual(["style", "img"]);
  });

  it("does not let an %%{init}%% directive override dompurifyConfig", () => {
    const { secure } = initConfig();
    expect(secure).toContain("dompurifyConfig");
    // mermaid's own default secure keys stay protected
    ["secure", "securityLevel", "startOnLoad", "maxTextSize"].forEach((key) =>
      expect(secure).toContain(key),
    );
  });

  it("maps the theme", () => {
    expect(initConfig("dark").theme).toBe("dark");
    expect(initConfig("light").theme).toBe("default");
  });
});

describe("AT-MMD-02 the boxes keep their heights while a full render draws them again (INV-120 (4))", () => {
  /** Summary: The function shall return a preview with count diagram sources and what a run of mermaid saw of the boxes' heights. */
  function setup(count: number, run: () => Promise<void> = () => Promise.resolve()) {
    const preview = document.createElement("div");
    preview.innerHTML = '<pre><code class="language-mermaid">flowchart TD</code></pre>'.repeat(count);
    const minHeights = () => Array.from(preview.querySelectorAll<HTMLElement>(".mermaid"), (box) => box.style.minHeight);
    const seen: string[][] = [];
    const mermaid = {
      initialize: vi.fn(),
      run: vi.fn(() => {
        seen.push(minHeights());
        return run();
      }),
    };
    return { preview, minHeights, seen, renderer: new MermaidRenderer(preview, mermaid as unknown as Mermaid) };
  }

  it("(a) each box has at least its height from before until all are drawn, and none afterwards", async () => {
    const t = setup(2);
    await t.renderer.render("dark", t.preview, [236.5, 80]);
    expect(t.seen).toEqual([["236.5px", "80px"]]);
    expect(t.minHeights()).toEqual(["", ""]);
  });

  it("(b) another number of boxes, or no heights (a partial render): nothing is kept", async () => {
    const t = setup(2);
    await t.renderer.render("dark", t.preview, [236]);
    expect(t.seen).toEqual([["", ""]]);
    const partial = setup(1);
    await partial.renderer.render("dark", partial.preview);
    expect(partial.seen).toEqual([[""]]);
  });

  it("(c) a drawing that fails lets the boxes go too", async () => {
    const t = setup(1, () => Promise.reject(new Error("boom")));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await t.renderer.render("dark", t.preview, [100]);
    expect(t.minHeights()).toEqual([""]);
    consoleError.mockRestore();
  });

  it("(d) diagramHeights reads the diagrams on screen in their order", () => {
    const t = setup(0);
    t.preview.innerHTML = '<div class="mermaid"></div><p></p><div class="mermaid"></div>';
    [...t.preview.querySelectorAll(".mermaid")].forEach((box, i) => {
      box.getBoundingClientRect = () => ({ height: 100 + i }) as DOMRect;
    });
    expect(t.renderer.diagramHeights()).toEqual([100, 101]);
  });
});
