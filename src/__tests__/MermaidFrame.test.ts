import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import ExternalImageGate from "../js/classes/ExternalImageGate.ts";
import MermaidFrame, { preparedSource } from "../js/classes/MermaidFrame.ts";
import { CONFIG } from "../js/config.ts";
import { sharedPackages } from "../js/sharedPackages.ts";
import type { Token } from "marked";
import type { Drawing } from "../js/classes/MermaidFrame.ts";

// Spec: 5.28, INV-19, CON-12.
// Why: jsdom runs the script in the frame but has no layout and no policy, so the real mermaid, the policy and the requests are mermaidFrame.e2e.js.

const LIMIT_MS = 5000;
const SHARED = sharedPackages();

/** Summary: The text shall be the script of a stand-in for mermaid, whose render(id, text, host) is the body given. */
const script = (render: string, more = "") => `
  window.calls = [];
  ${more}
  __grsmdBoot.provide("mermaid", {
    mermaidAPI: { reset: () => calls.push(["reset"]) },
    initialize: (config) => calls.push(["initialize", config]),
    render: async (id, text, host) => { calls.push(["render", id, text]); ${render} },
  });`;

describe("AT-MMF MermaidFrame: mermaid draws in a hidden frame that loads nothing (5.28)", () => {
  let preview: HTMLElement;
  let gate: ExternalImageGate;
  let box: HTMLElement;

  beforeEach(() => {
    // Why: jsdom has no style sheet made from a text; its own sheet of a style element has the same rules.
    vi.stubGlobal("CSSStyleSheet", class {
      sheet: CSSStyleSheet | null = null;
      replaceSync(text: string) {
        const style = document.createElement("style");
        style.textContent = text;
        document.head.append(style);
        this.sheet = style.sheet;
        style.remove();
      }
      get cssRules() {
        return this.sheet?.cssRules;
      }
      deleteRule(index: number) {
        this.sheet?.deleteRule(index);
      }
    });
    document.body.innerHTML = '<div id="preview"><blockquote class="q"><div class="mermaid"></div></blockquote></div>';
    preview = document.getElementById("preview") as HTMLElement;
    box = preview.querySelector(".mermaid") as HTMLElement;
    gate = new ExternalImageGate(preview);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
    document.head.innerHTML = "";
  });

  const open = (render: string, more?: string) => new MermaidFrame(script(render, more), SHARED, new DompurifyDiagramSanitizer(), gate);
  const frameWindow = () => document.querySelector("iframe")?.contentWindow as Window & { calls: unknown[][] };
  const htmlOf = ({ content }: Drawing) => {
    const holder = document.createElement("div");
    if (content) holder.append(document.importNode(content, true));
    return holder.innerHTML;
  };

  it("AT-MMF-01 should hide the frame, give it the page's policy with no image and no fetch in front, and give the page no mermaid", () => {
    document.head.innerHTML = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; connect-src https://a.invalid; script-src x"><style>p { color: red }</style>`;
    open("");
    const element = document.querySelector("iframe") as HTMLIFrameElement;
    expect(element.getAttribute("aria-hidden")).toBe("true");
    expect(element.tabIndex).toBe(-1);
    const doc = element.contentDocument as Document;
    expect(doc.compatMode).toBe("CSS1Compat");
    expect(doc.querySelector("meta")?.content).toBe("img-src 'none'; connect-src 'none'; default-src 'none'; script-src x");
    expect(doc.querySelector("style")?.textContent).toBe("p { color: red }");
    expect(window).not.toHaveProperty("calls");
  });

  it("AT-MMF-02 should make no frame to draw with for a script that hands nothing over", () => {
    expect(() => new MermaidFrame("", SHARED, new DompurifyDiagramSanitizer(), gate)).toThrow("mermaid did not run");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("AT-MMF-03 should copy the box's place and theme, start mermaid afresh with its fixed settings, and leave the frame empty after a drawing", async () => {
    document.body.className = "dark";
    const frame = open('window.seen = host.parentElement.outerHTML + document.body.className; host.innerHTML = "<p>left</p>"; return { svg: "<svg><g></g></svg>" };');
    const drawing = await frame.draw("a", box, 300, "dark");
    expect(htmlOf(drawing)).toBe("<svg><g></g></svg>");
    const win = frameWindow() as unknown as { seen: string; calls: unknown[][]; document: Document };
    expect(win.seen).toBe('<blockquote class="q"><div class="mermaid" style="width: 300px; display: block;"></div></blockquote>dark');
    expect(win.calls.map(([name]) => name)).toEqual(["reset", "initialize", "render"]);
    const config = win.calls[1][1] as { theme: string; dompurifyConfig: object; secure: string[] };
    expect(config.theme).toBe("dark");
    expect(config.dompurifyConfig).toEqual({ FORBID_TAGS: ["style", "img"] });
    // Why: The first ones are mermaid's own default secure keys.
    for (const key of ["secure", "securityLevel", "startOnLoad", "maxTextSize", "dompurifyConfig"]) expect(config.secure).toContain(key);
    expect(win.document.body.childElementCount).toBe(0);
    document.body.className = "";
  });

  it("AT-MMF-20 should make the box in the frame a block of the given width, whatever the page's styles say, so that a Gantt chart gets the whole width", async () => {
    document.head.innerHTML = "<style>.mermaid { display: flex }</style>";
    const frame = open('const { display, width } = getComputedStyle(host); window.seen = [display, width]; return { svg: "<svg></svg>" };');
    await frame.draw("a", box, 640, "light");
    expect(getComputedStyle(box).display).toBe("flex");
    expect((frameWindow() as unknown as { seen: string[] }).seen).toEqual(["block", "640px"]);
  });

  it("AT-MMF-04 should give every diagram an id of its own, and use mermaid's default for the light theme", async () => {
    const frame = open('return { svg: "<svg></svg>" };');
    await Promise.all([frame.draw("a", box, 1, "light"), frame.draw("b", box, 1, "light")]);
    const { calls } = frameWindow();
    const ids = calls.filter(([name]) => name === "render").map(([, id]) => id);
    expect(new Set(ids).size).toBe(2);
    expect((calls[1][1] as { theme: string }).theme).toBe("default");
  });

  it.each([
    ["\n  a\n    b\n  ", "a\n  b"],
    ["a\n  b\n c", "a\n b\nc"],
    ["a", "a"],
    ["x<br>y<BR />z", "x<br/>y<br/>z"],
  ])("AT-MMF-05 should prepare the source as mermaid.run does: %j", (source, expected) => {
    expect(preparedSource(source)).toBe(expected);
  });

  it("AT-MMF-06 should drop what can fetch and keep the rest in the setters of the frame", async () => {
    const frame = open(`
      const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("fill", "url(https://a.invalid/x)");
      g.setAttribute("stroke", "url(#ok)");
      g.setAttributeNS(null, "style", "background:url(https://a.invalid/x)");
      g.style.setProperty("mask", "url(https://a.invalid/x)");
      g.style.setProperty("color", "red");
      const b = document.createElement("div");
      b.innerHTML = '<b style="background:url(https://a.invalid/x)">t</b><i background="//a.invalid/x">u</i>';
      window.seen = [g.outerHTML, b.innerHTML];
      return { svg: "<svg></svg>" };`);
    await frame.draw("a", box, 1, "light");
    const { seen } = frameWindow() as unknown as { seen: string[] };
    expect(seen).toEqual(['<g stroke="url(#ok)" style="color: red;"></g>', "<b>t</b><i>u</i>"]);
  });

  it("AT-MMF-07 should clean what mermaid returns again before it can come into the page: scripts, images of labels, values that can fetch, and ids of the app", async () => {
    const frame = open(`return { svg: '<svg onload="x()"><script>x()</script><g filter="url(https://a.invalid/x#f)" fill="url(#g)"></g><foreignObject><img src="https://a.invalid/x"><b id="grsmd-lib-katex" style="background:url(https://a.invalid/x)">t</b></foreignObject></svg>' };`);
    const html = htmlOf(await frame.draw("a", box, 1, "light"));
    expect(html).toBe('<svg><g fill="url(#g)"></g><foreignObject><b>t</b></foreignObject></svg>');
  });

  it.each([
    ["the element and what is in it", "#ID .a, #ID:not(.b, .c) > p[title='x,y'] { fill: red }", true],
    ["an animation", "@keyframes k { from { opacity: 0 } }", true],
    ["another element", "body { display: none }", false],
    ["a list with another element", "#ID .a, p { fill: red }", false],
    ["a longer id", "#ID0 { fill: red }", false],
    ["an element that has the diagram", ":is(#ID, body) { fill: red }", false],
    ["a rule in a media query", "@media all { body { fill: red } }", false],
    ["a font", "@font-face { font-family: Q; src: local(Q) }", false],
  ])("AT-MMF-14 should keep the rules for the diagram only in the style sheet of a diagram: %s", async (_name, css, isKept) => {
    const frame = open(`return { svg: "<svg id='" + id + "'><style>#" + id + "{fill:blue} " + "${css}".replaceAll("ID", id) + "</style></svg>" };`);
    const { content } = await frame.draw("a", box, 1, "light");
    const text = content?.querySelector("style")?.textContent ?? "";
    expect(text).toContain("blue");
    expect(/red|opacity|local/.test(text)).toBe(isKept);
  });

  it.each(['target="_blank" rel="noopener"', 'target="x"', 'target="_top" rel="opener"'])("AT-MMF-15 should mark a link of a label to open in a new tab that cannot reach the opener, for a link written with %s", async (attributes) => {
    const frame = open(`return { svg: '<svg><foreignObject><a href="https://a.invalid/" ${attributes}>t</a><a href="#b">u</a></foreignObject></svg>' };`);
    const [link, plain] = (await frame.draw("a", box, 1, "light")).content?.querySelectorAll("a") ?? [];
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    expect(plain.hasAttribute("target")).toBe(false);
  });

  const IMAGE = (url: string) => `
    const image = new Image();
    image.src = ${JSON.stringify(url)};
    const decoding = image.decode();
    window.isOwnPromise = decoding instanceof Promise;
    await decoding;
    const node = document.createElementNS("http://www.w3.org/2000/svg", "image");
    node.setAttribute("href", ${JSON.stringify(url)});
    node.setAttribute("width", image.naturalWidth);
    return { svg: "<svg>" + node.outerHTML + "</svg>" };`;

  it("AT-MMF-08 should hold an external image as a fixed size, no URL and the placeholder of the gate, whose consent asks for the drawing again", async () => {
    const frame = open(IMAGE("https://a.invalid/x.png"));
    const drawing = await frame.draw("a", box, 1, "light");
    expect(htmlOf(drawing)).toBe('<svg><image width="80"></image></svg>');
    // Why: A promise of the page would make the frame wait for a later task (5.28 (10)).
    expect(frameWindow()).toHaveProperty("isOwnPromise", true);
    const redraw = vi.fn();
    const placeholder = (drawing.held as NonNullable<Drawing["held"]>)(redraw);
    expect(placeholder.textContent).toBe(CONFIG.messages.externalImage.placeholder("", "a.invalid"));
    preview.append(placeholder);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    expect(gate.requestConsent()).toBe(true);
    expect(redraw).toHaveBeenCalledExactlyOnceWith(placeholder);
  });

  it("AT-MMF-09 should read the size in the page and draw the diagram with it after the consent, and for a data: image", async () => {
    const read: string[] = [];
    vi.stubGlobal("Image", class {
      naturalWidth = 33;
      naturalHeight = 22;
      src = "";
      async decode() {
        read.push(this.src);
      }
    });
    vi.spyOn(gate, "addressOf").mockImplementation((url) => (url.startsWith("data:") ? url : `${url}?marked`));
    for (const [url, address] of [["https://a.invalid/x.png", "https://a.invalid/x.png?marked"], ["data:image/png,x", "data:image/png,x"]]) {
      read.length = 0;
      const drawing = await open(IMAGE(url)).draw("a", box, 1, "light");
      expect(drawing.content).toBeNull();
      const last = await (drawing.again as NonNullable<Drawing["again"]>)();
      expect(read).toEqual([address]);
      expect(htmlOf(last)).toBe(`<svg><image width="33" href="${address}"></image></svg>`);
      expect(last.held).toBeUndefined();
      expect(last.again).toBeUndefined();
    }
  });

  it("AT-MMF-10 should make the drawing fail once, without another try, for an image that cannot be read", async () => {
    vi.stubGlobal("Image", class {
      async decode() {
        throw new Error("no image");
      }
    });
    const drawing = await open(IMAGE("data:image/png,x")).draw("a", box, 1, "light");
    const last = await (drawing.again as NonNullable<Drawing["again"]>)();
    expect(last.content).toBeNull();
    expect(last.error).toBeDefined();
    expect(last.again).toBeUndefined();
  });

  it("AT-MMF-16 should give up an image that never answers after the limit", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Image", class {
      decode() {
        return new Promise(() => {});
      }
    });
    const drawing = await open(IMAGE("data:image/png,x")).draw("a", box, 1, "light");
    const last = (drawing.again as NonNullable<Drawing["again"]>)();
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    expect((await last).content).toBeNull();
    expect((await last).error).toBeDefined();
  });

  it("AT-MMF-17 should read the other images too when the consent comes while an image is read", async () => {
    vi.stubGlobal("Image", class {
      naturalWidth = 33;
      naturalHeight = 22;
      async decode() {
        granted = true;
      }
    });
    let granted = false;
    vi.spyOn(gate, "addressOf").mockImplementation((url) => (url.startsWith("data:") || granted ? url : null));
    const frame = open(`
      const widths = [];
      for (const url of ["data:image/png,x", "https://a.invalid/x.png"]) {
        const image = new Image();
        image.src = url;
        await image.decode();
        widths.push(image.naturalWidth);
      }
      return { svg: "<svg><text>" + widths.join() + "</text></svg>" };`);
    const drawing = await frame.draw("a", box, 1, "light");
    expect(htmlOf(await (drawing.again as NonNullable<Drawing["again"]>)())).toBe("<svg><text>33,33</text></svg>");
  });

  it("AT-MMF-11 should give mermaid's picture of a syntax error, and no content without a picture", async () => {
    const frame = open('if (text === "bad") host.innerHTML = "<svg class=\\"bomb\\"></svg>"; throw new Error("syntax");');
    const bad = await frame.draw("bad", box, 1, "light");
    expect(htmlOf(bad)).toBe('<svg class="bomb"></svg>');
    expect(bad.error).toBeDefined();
    const none = await frame.draw("none", box, 1, "light");
    expect(none.content).toBeNull();
    expect(none.error).toBeDefined();
  });

  it("AT-MMF-12 should give up a drawing that does not end after the limit, and give the next one a new frame", async () => {
    vi.useFakeTimers();
    const frame = open('if (text === "stuck") await new Promise(() => {}); return { svg: "<svg></svg>" };');
    const before = document.querySelector("iframe");
    const stuck = frame.draw("stuck", box, 1, "light");
    const next = frame.draw("next", box, 1, "light");
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    expect(await stuck).toMatchObject({ content: null });
    expect((await stuck).error).toBeDefined();
    expect(htmlOf(await next)).toBe("<svg></svg>");
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    expect(document.querySelector("iframe")).not.toBe(before);
  });

  it("AT-MMF-19 should run the promise jobs of a frame that has its own by markup only while its document takes markup, and make again a frame whose document was closed or stopped", async () => {
    const frame = open('window.onRender?.(); return { svg: "<svg></svg>" };');
    let first = document.querySelector("iframe") as HTMLIFrameElement;
    let state = "loading";
    let isStopped = false;
    /** Summary: The function shall make the frame one with a queue of its own, whose document takes markup until it is stopped. */
    const separate = () => {
      first = document.querySelector("iframe") as HTMLIFrameElement;
      const doc = first.contentDocument as Document;
      Object.defineProperty(doc, "readyState", { get: () => state });
      frame._jobs = "own";
      return vi.spyOn(doc, "write").mockImplementation(() => {
        if (!isStopped) doc.body.append(doc.createElement("script"));
      });
    };
    const write = separate();
    expect(htmlOf(await frame.draw("a", box, 1, "light"))).toBe("<svg></svg>");
    expect(write.mock.calls).toEqual([["<script></script>"], ["<script></script>"]]);
    Object.assign(first.contentWindow as Window, { onRender: () => (state = "complete") });
    expect(htmlOf(await frame.draw("b", box, 1, "light"))).toBe("<svg></svg>");
    expect(write).toHaveBeenCalledTimes(3);
    expect(document.querySelector("iframe")).toBe(first);
    expect(htmlOf(await frame.draw("c", box, 1, "light"))).toBe("<svg></svg>");
    expect(write).toHaveBeenCalledTimes(3);
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    expect(document.querySelector("iframe")).not.toBe(first);
    state = "loading";
    isStopped = true;
    separate();
    expect(htmlOf(await frame.draw("d", box, 1, "light"))).toBe("<svg></svg>");
    expect(document.querySelector("iframe")).not.toBe(first);
  });

  it("AT-MMF-13 should make the tooltip of a node a title with its text only, and keep a title inside a label an attribute", async () => {
    const frame = open(`return { svg: '<svg><g title="one&lt;br&gt;&lt;b&gt;two&lt;/b&gt;"><path></path></g><foreignObject><b title="x">t</b></foreignObject></svg>' };`);
    expect(htmlOf(await frame.draw("a", box, 1, "light"))).toBe(
      '<svg><g><title>one\ntwo</title><path></path></g><foreignObject><b title="x">t</b></foreignObject></svg>',
    );
  });

  /** Summary: The function shall return what mermaid makes of a token of a label. */
  const labelOf = (token: Token): string => {
    const within = () => (("tokens" in token && token.tokens) || []).map(labelOf).join("");
    if (token.type === "text") return token.text.replace(/\n */g, "<br/>");
    if (token.type === "strong" || token.type === "em") return `<${token.type}>${within()}</${token.type}>`;
    if (token.type === "paragraph") return `<p>${within()}</p>`;
    if (token.type === "space") return "";
    return token.type === "html" || token.type === "escape" ? token.text : token.raw;
  };

  // Why: Mermaid 11.17.2 brings marked 16.4.2, and the values are what that one gives, except "&#39;", which it left as it is written, and the spaces of "  lead", which it kept.
  it.each([
    ["**bold** text", "<p><strong>bold</strong> text</p>"],
    ["*it* and `code`", "<p><em>it</em> and `code`</p>"],
    ["`code`", "<p>`code`</p>"],
    ["a `b c` d", "<p>a `b c` d</p>"],
    ["- one\n- two", "- one\n- two"],
    ["- one\n- two\n\ntail", "- one\n- two<p>tail</p>"],
    ["1. one\n2. two", "1. one\n2. two"],
    ["* one", "* one"],
    ["line 1\nline 2", "<p>line 1<br/>line 2</p>"],
    ["line 1<br/>line 2", "<p>line 1<br/>line 2</p>"],
    ["line 1\n\nline 2", "<p>line 1</p><p>line 2</p>"],
    ["# Head\ntext", "# Head\n<p>text</p>"],
    ["# Head", "# Head"],
    ["> quote", "> quote"],
    ["> quote\ntail", "> quote\ntail"],
    ["a **b\nc** d", "<p>a <strong>b<br/>c</strong> d</p>"],
    ["https://x.invalid/a_b_c", "<p>https://x.invalid/a_b_c</p>"],
    ["me@x.invalid", "<p>me@x.invalid</p>"],
    ["[link](https://x.invalid)", "<p>[link](https://x.invalid)</p>"],
    ["~~gone~~", "<p>~~gone~~</p>"],
    ["a | b", "<p>a | b</p>"],
    ["|a|b|\n|-|-|\n|1|2|", "|a|b|\n|-|-|\n|1|2|"],
    ["```\ncode\n```", "```\ncode\n```"],
    ["text\n```\ncode\n```", "<p>text</p>```\ncode\n```"],
    ["it's", "<p>it's</p>"],
    ["a &amp; b", "<p>a &amp; b</p>"],
    ["&#39;q&#39;", "<p>'q'</p>"],
    ["<b>x</b> y", "<p><b>x</b> y</p>"],
    ["<b>x</b>\n\ny", "<p><b>x</b></p><p>y</p>"],
    ["- [x] done", "- [x] done"],
    ["a\n---\nb", "a\n---\n<p>b</p>"],
    ["---", "---"],
    ["\u65e5\u672c\u8a9e **\u592a\u5b57** \u3067\u3059", "<p>\u65e5\u672c\u8a9e <strong>\u592a\u5b57</strong> \u3067\u3059</p>"],
    ["**\u592a\u5b57**\u3067\u3059", "<p><strong>\u592a\u5b57</strong>\u3067\u3059</p>"],
    ["snake_case_name", "<p>snake_case_name</p>"],
    ["2 * 3 * 4", "<p>2 * 3 * 4</p>"],
    ["a\\*b", "<p>a*b</p>"],
    ["  lead", "<p>lead</p>"], // Why: The core's marked takes the spaces off the start of a line, which HTML does not show either.
    ["trail  ", "<p>trail  </p>"],
    ["- a\n  - b", "- a\n  - b"],
  ])("AT-MMF-18 should split an ordinary label with the core's marked as the marked of mermaid does: %j", (label, expected) => {
    expect(SHARED.marked.lexer(label).map(labelOf).join("")).toBe(expected);
  });
});
