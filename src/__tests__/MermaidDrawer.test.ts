import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import ExternalImageGate from "../js/classes/ExternalImageGate.ts";
import MermaidDrawer, { preparedSource } from "../js/classes/MermaidDrawer.ts";
import { CONFIG } from "../js/config.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import { SLOW_KINDS, isSlowJson, isSlowYaml } from "../js/lazy/mermaidLimits.ts";
import { MERMAID_CONFIG, openMermaid } from "../js/lazy/openMermaid.ts";
import type NearView from "../js/classes/NearView.ts";
import type { Drawing, MermaidLibrary } from "../js/libraryPorts.ts";

// Spec: 5.28, INV-19, CON-12.
// Why: Mermaid 13 needs no layout of the browser, so the real one draws here too; the policy, the requests and the fonts are mermaidDrawer.e2e.js.

/** Summary: The function shall make a stand-in for mermaid that returns this text, with the id of the drawing for ID. */
const returning = (svg: string): MermaidLibrary => ({
  ready: Promise.resolve(),
  renderSync: (_text, { id }) => ({ svg: svg.replaceAll("ID", id) }),
  renderErrorSvg: () => "<svg class='error'></svg>",
});
const KINDS = [
  "flowchart LR\n  A[one] -- text --> B{two}\n  subgraph S\n    C((c))\n  end\n  B -.-> C\n  style A fill:#f00",
  "sequenceDiagram\n  participant A\n  actor B\n  A->>B: hi\n  loop x\n    B-->>A: yes\n  end\n  Note over A,B: note",
  "classDiagram\n  class A {\n    +String name\n    +run() void\n  }\n  A <|-- B",
  "stateDiagram-v2\n  [*] --> A\n  A --> B : go",
  "erDiagram\n  A ||--o{ B : has\n  A {\n    string name PK\n  }",
  "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-01, 30d",
  "pie title P\n  \"a\" : 1\n  \"b\" : 2",
  "mindmap\n  root((r))\n    a\n    b",
  "gitGraph\n  commit\n  branch b\n  commit",
  "timeline\n  title T\n  2026 : one",
  "journey\n  title J\n  section S\n    Go: 5: Me",
  "quadrantChart\n  x-axis Low --> High\n  A: [0.3, 0.6]",
  "xychart-beta\n  x-axis [a, b]\n  bar [1, 2]",
  "sankey-beta\nA,B,10",
  "block-beta\n  columns 2\n  a b",
  "C4Context\n  Person(a, \"A\")\n  System(b, \"B\")\n  Rel(a, b, \"u\")",
  "requirementDiagram\n  requirement r {\n    id: 1\n    text: t\n    risk: high\n    verifymethod: test\n  }",
  "architecture-beta\n  service a(server)[A]",
  "packet-beta\n  0-15: \"p\"",
  "kanban\n  todo[Todo]\n    t1[one]",
  "%%{init: {\"look\": \"handDrawn\"}}%%\nflowchart LR\n  A --> B",
];

describe("AT-MMF MermaidDrawer: mermaid draws, and the page gets what was cleaned (5.28)", () => {
  let preview: HTMLElement;
  let gate: ExternalImageGate;
  let box: HTMLElement;
  let real: MermaidLibrary;

  beforeAll(async () => {
    // Why: jsdom has no canvas, so mermaid takes the widths of its own tables.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    real = openMermaid();
    await real.ready;
  });
  beforeEach(() => {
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

  const open = (library: MermaidLibrary) => new MermaidDrawer(library, new DompurifyDiagramSanitizer(), gate);
  const draw = (drawer: MermaidDrawer, source: string, theme = "light") => drawer.draw(source, box, 500, theme);
  const htmlOf = ({ content }: Drawing) => {
    const holder = document.createElement("div");
    if (content) holder.append(document.importNode(content, true));
    return holder.innerHTML;
  };

  it("AT-MMF-03 (CON-12) should give the theme and an id of its own for each drawing, after mermaid is ready", async () => {
    const calls: unknown[][] = [];
    let isReady = false;
    const library = { ...returning("<svg><g></g></svg>"), ready: Promise.resolve().then(() => void (isReady = true)) };
    const drawer = open({ ...library, renderSync: (text, options) => (calls.push([isReady, text, options.id, options.config]), library.renderSync(text, options)) });
    expect(htmlOf(await draw(drawer, "a", "dark"))).toBe("<svg><g></g></svg>");
    await draw(drawer, "b");
    expect(calls.map(([ready, text, , config]) => [ready, text, config])).toEqual([[true, "a", { theme: "dark", gantt: { useWidth: 500 } }], [true, "b", { theme: "default", gantt: { useWidth: 500 } }]]);
    expect(calls[0][2]).not.toBe(calls[1][2]);
    expect(document.body.children).toHaveLength(1);
  });

  it("AT-MMF-04 (CON-12) should keep the fixed settings whatever the text of a diagram asks for", async () => {
    const frame = open(real);
    const link = 'flowchart LR\n  A --> B\n  click A href "javascript:alert(1)"';
    const drawing = await draw(frame, `%%{init: {"securityLevel": "loose", "output": {"cssVariables": true}, "maxEdges": 9999, "theme": "forest"}}%%\n${link}`);
    expect(drawing.error).toBeUndefined();
    expect(htmlOf(drawing)).not.toMatch(/javascript|var\(/);
    expect(htmlOf(drawing)).toContain("#cde498"); // Why: This is a color of the theme "forest", which a text may choose.
    expect(MERMAID_CONFIG).toEqual({ startOnLoad: false, securityLevel: "strict", output: { cssVariables: false }, maxTextSize: 50_000, maxEdges: 500, secure: ["layout"] });
  });

  it.each([
    ["\n  a\n    b\n  ", "a\n  b"],
    ["a\n  b\n c", "a\n b\nc"],
    ["a", "a"],
    ["x<br>y<BR />z", "x<br/>y<br/>z"],
  ])("AT-MMF-05 should prepare the source as mermaid.run does: %j", (source, expected) => {
    expect(preparedSource(source)).toBe(expected);
  });

  it("AT-MMF-07 (INV-19) should clean what mermaid returns before it can come into the page: scripts, HTML, values that can fetch, and ids of the app", async () => {
    const frame = open(returning(`<svg onload="x()"><script>x()</script><style>g{fill:url(https://a.invalid/x)}</style><g filter="url(https://a.invalid/x#f)" fill="url(#g)"></g><foreignObject><img src="https://a.invalid/x"><b>t</b></foreignObject><g id="grsmd-lib-katex"></g></svg>`));
    expect(htmlOf(await draw(frame, "a"))).toBe('<svg><g fill="url(#g)"></g><g></g></svg>');
  });

  it.each(["_blank", "_top", "own"])("AT-MMF-15 should open a new tab that cannot reach GRSMD for a link with the target %s", async (target) => {
    const frame = open(returning(`<svg><a href="https://a.invalid/" target="${target}" rel="opener"><text>t</text></a><a href="#b"><text>u</text></a></svg>`));
    const [link, plain] = (await draw(frame, "a")).content?.querySelectorAll("a") ?? [];
    expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    expect(plain.hasAttribute("target")).toBe(false);
  });

  const IMAGE = 'flowchart LR\n  A@{ img: "https://a.invalid/x.png", label: "x" } --> B';

  it("AT-MMF-08 (INV-19) should hold an external image: no URL, and the placeholder of the gate, whose consent asks for the drawing again", async () => {
    const drawing = await draw(open(real), IMAGE);
    expect(drawing.content?.querySelectorAll("image")).toHaveLength(1);
    expect(htmlOf(drawing)).not.toContain("a.invalid");
    const redraw = vi.fn();
    const placeholder = (drawing.held as NonNullable<Drawing["held"]>)(redraw);
    expect(placeholder.textContent).toBe(CONFIG.messages.externalImage.placeholder("", "a.invalid"));
    preview.append(placeholder);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    expect(gate.requestConsent()).toBe(true);
    expect(redraw).toHaveBeenCalledExactlyOnceWith(placeholder);
  });

  it("AT-MMF-09 (INV-19) should put the address of the gate into the image after the consent, whole and not stretched", async () => {
    vi.spyOn(gate, "addressOf").mockImplementation((url) => `${url}?marked`);
    const drawing = await draw(open(real), IMAGE);
    const image = drawing.content?.querySelector("image");
    expect(image?.getAttribute("href")).toBe("https://a.invalid/x.png?marked");
    expect(image?.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(drawing.held).toBeUndefined();
  });

  it("AT-MMF-11 (CON-03) should give mermaid's picture of an error, and no content when there is none", async () => {
    const wrong = await draw(open(real), "flowchart LR\n  A[x (((");
    expect(wrong.content?.querySelector("svg")?.textContent).toContain("line 2");
    expect((wrong.error as Error).name).toBe("MermaidError");
    const fail = () => {
      throw new Error("a");
    };
    const none = await draw(open({ ...returning(""), renderSync: fail, renderErrorSvg: fail }), "a");
    expect(none.content).toBeNull();
    expect(none.error).toBeDefined();
  });

  it.each([
    ["500 edges", 500, false],
    ["501 edges", 501, true],
  ])("AT-MMF-12 (INV-132) should limit the size of a diagram, because a drawing cannot be stopped: %s", async (_name, count, isRefused) => {
    const source = `flowchart LR\n${Array.from({ length: count }, (_, i) => `  n${i} --> n${i + 1}`).join("\n")}`;
    const { error } = await draw(open(real), source);
    expect((error as { code?: string } | undefined)?.code).toBe(isRefused ? "LIMIT" : undefined);
  });

  it("AT-MMF-13 should make the tooltip of a node a title with its text", async () => {
    const drawing = await draw(open(real), 'flowchart LR\n  A[one] --> B\n  click A href "https://a.invalid/" "tip <b>two</b>"');
    expect([...(drawing.content?.querySelectorAll("title") ?? [])].map((title) => title.textContent)).toContain("tip <b>two</b>");
    expect(drawing.content?.querySelector("a")?.getAttribute("href")).toBe("https://a.invalid/");
  });

  it("AT-MMF-19 (5.28) should give no content when mermaid does not get ready", async () => {
    const drawing = await draw(open({ ...returning("<svg></svg>"), ready: Promise.reject(new Error("a")) }), "a");
    expect(drawing).toMatchObject({ content: null, error: expect.anything() });
  });

  const many = (count: number, make: (i: number) => string, between: string) => Array.from({ length: count }, (_, i) => make(i)).join(between);
  const vennOf = (count: number) => `venn-beta\n${many(count, (i) => `  set S${i}`, "\n")}`;
  const lanesOf = (count: number, kind = "swimlane-beta") => `${kind} LR\n  ${many(count, (i) => `a${i}`, " & ")} --> ${many(count, (i) => `b${i}`, " & ")}`;
  const within = (text: string, host = "flowchart LR") => `${host}\n  mermaid X {\n${text.replace(/^/gm, "    ")}\n  }\n  X --> B`;
  const QUOTES = `json\n{}\n${'"'.repeat(5000)}`;
  const sketched = (config: object, text: string) => `%%{init: ${JSON.stringify({ look: "handDrawn", ...config })}}%%\n${text}`;
  /** Summary: The function shall return a compose file with this many services, each of which takes one alias. */
  const composeOf = (count: number) => `yaml\nx-base: &base\n  restart: always\n  networks: [front]\nservices:\n${many(count, (i) => `  s${i}:\n    <<: *base\n    image: app${i}:1`, "\n")}`;
  /** Summary: The function shall return lists of aliases, each list nine times as long as the one before when it is written out. */
  const nestedAliases = (depth: number) => `yaml\na0: &a0 [x]\n${many(depth, (i) => `a${i + 1}: &a${i + 1} [${Array(9).fill(`*a${i}`).join(", ")}]`, "\n")}`;

  it.each([
    ["90 venn sets", vennOf(90)],
    ["484 edges between lanes", lanesOf(22)],
    ["5,000 quotes after a JSON value", QUOTES],
    ["190 lines of quotes that are not long", `json\n{}\n${many(190, () => '"'.repeat(249), "\n")}`],
    ["quotes after the word yaml", `yaml${'"'.repeat(4000)}`],
    ["1,250 keys of a path before a JSON value", `json\n${'["a"].'.repeat(1250)}\n{}`],
    ["venn sets in a flowchart", within(vennOf(90))],
    ["venn sets in a state diagram", within(vennOf(90), "stateDiagram-v2")],
    ["lanes in a flowchart", within(lanesOf(22))],
    ["quotes in a flowchart", within(QUOTES)],
    ["ten venn diagrams in a flowchart", `flowchart LR\n${many(10, (i) => `  mermaid X${i} {\n${vennOf(SLOW_KINDS.vennParts).replace(/^/gm, "    ")}\n  }`, "\n")}`],
  ])("AT-MMF-22 (INV-132) should refuse within a second a short diagram that would stop the page: %s", async (_name, source) => {
    const start = performance.now();
    const { error, content } = await draw(open(real), source);
    expect(performance.now() - start).toBeLessThan(1000);
    expect((error as { code?: string } | undefined)?.code).toBe("LIMIT");
    expect(content?.querySelector("svg")).not.toBeNull();
  });

  it.each([
    ["venn sets", vennOf(SLOW_KINDS.vennParts)],
    ["edges between lanes", `swimlane-beta LR\n${many(SLOW_KINDS.laneEdges, (i) => `  a${i} --> a${i + 1}`, "\n")}`],
    ["a long line in a JSON value", `json\n{"a": "${"x".repeat(3000)}"}`],
    ["a long JSON value on one line", `json\n${JSON.stringify(Array.from({ length: 80 }, (_, i) => i * 1000))}`],
    ["a diagram in a flowchart", within("pie\n  \"a\": 1")],
    ["a long line in a YAML value", `yaml\na: "${"x".repeat(3000)}"`],
    ["JSON after front matter with brackets", `---\ntitle: "a ] b"\n---\njson\n${JSON.stringify({ a: "x".repeat(400) })}`],
    ["JSON with a class on a path", `json\n${JSON.stringify({ a: "x".repeat(400) })}\nclass ["a"] k\nclassDef k fill:#f00`],
    ["JSON after an indented comment with brackets", `  %% ] } ${"x".repeat(300)}\n${JSON.stringify({ a: 1 }).replace(/^/, "json\n")}`],
    ["JSON with a bracket in its title", `json\naccTitle: a ] b\n${JSON.stringify({ a: "x".repeat(400) })}`],
    ["30 services that share an alias", composeOf(30)],
    ["60 services that share an alias, in a flowchart", within(composeOf(60))],
    ["aliases of aliases", nestedAliases(12)],
    ["a hand-drawn shape of a million px", sketched({ c4: { width: 1_000_000 } }, 'C4Context\n  Person(a, "A")')],
    ["hand-drawn texts of 100,000 px", sketched({ themeVariables: { fontSize: "100000px" } }, "flowchart LR\n  A --> B")],
  ])("AT-MMF-23 (INV-132) should draw within a second what is not over the limits: %s", async (_name, source) => {
    const start = performance.now();
    expect((await draw(open(real), source)).error).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("AT-MMF-24 (5.28) should tell a slow JSON or YAML text by what stands outside its value", () => {
    const long = "x".repeat(SLOW_KINDS.jsonOutsideRun + 1);
    const fits = "x".repeat(SLOW_KINDS.jsonOutsideRun);
    expect([`json\n{"a": "${long}"}`, `json\n{}\n${fits}`, `json\n{}\nstyle a fill:${long}`, `json\n  %% ${long}\n{}`, `json\n{"a": "\\"]}${long}"}`].map((text) => isSlowJson(text))).toEqual(Array(5).fill(false));
    expect([`json\n{"a": 1}\n${long}`, `json\n{"a": 1}}${long}`, `json\n{}\n${`${fits}\n`.repeat(9)}`].map((text) => isSlowJson(text))).toEqual(Array(3).fill(true));
    expect(isSlowJson(`${long}\njson\n{}`, long.length)).toBe(false);
    expect([`yaml\na: ${long}`, `\n%% ${long}\nyaml\na: 1`, `yaml ${long}`].map((text) => isSlowYaml(text))).toEqual([false, false, true]);
  });

  it("AT-MMF-26 (5.28) should draw the lines from the aliases of a short YAML text, and only their names in one with many", async () => {
    const linesOf = async (count: number) => {
      const { content } = await draw(open(real), composeOf(count));
      expect(content?.textContent?.match(/\*base/g)).toHaveLength(count);
      return content?.querySelectorAll("path").length as number;
    };
    const [few, more, many11] = [await linesOf(2), await linesOf(SLOW_KINDS.yamlAliasLines), await linesOf(SLOW_KINDS.yamlAliasLines + 1)];
    expect(more).toBeGreaterThan(few);
    expect(many11).toBeLessThan(more);
  });

  it("AT-MMF-27 (5.28) should draw the hand-drawn look, and plain outlines after the length that a drawing may take", async () => {
    const pathsOf = async (config: object, text = "flowchart LR\n  A --> B") => (await draw(open(real), sketched(config, text))).content?.querySelectorAll(".node path").length as number;
    expect(await pathsOf({ look: "classic" })).toBe(0);
    expect(await pathsOf({})).toBeGreaterThan(0);
    expect(await pathsOf({ themeVariables: { fontSize: `${SLOW_KINDS.handDrawnPx}px` } })).toBe(0);
  });

  // Why: Firefox lays out the paper without running the promise jobs of the events before a print.
  it("AT-MMF-28 (INV-132 (6)) should leave no waiting box when drawAll() returns, without a wait for its promise", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    preview.innerHTML = KINDS.map(() => '<pre><code class="language-mermaid"></code></pre>').join("");
    const near = { isShown: () => false, watch: () => {}, unwatch: () => {}, scroll: null } as unknown as NearView;
    const renderer = new MermaidRenderer(preview, open(real), near);
    for (const [i, code] of [...preview.querySelectorAll("code")].entries()) code.textContent = KINDS[i];
    await renderer.render("light");
    expect(preview.querySelectorAll(".mermaid-loading")).toHaveLength(KINDS.length);
    void renderer.drawAll("light");
    expect(preview.querySelectorAll(".mermaid-loading")).toHaveLength(0);
    expect(preview.querySelectorAll(".mermaid > svg")).toHaveLength(KINDS.length);
  });

  it.each(["swimlane", "compass", "constructor"])("AT-MMF-25 (CON-12) should not let the text choose the layout %s", async (layout) => {
    const flow = lanesOf(9, "flowchart");
    const plain = await draw(open(real), flow);
    for (const head of [`%%{init: {"layout": "${layout}"}}%%\n`, `---\nconfig:\n  layout: ${layout}\n---\n`, `%%{init: {"flowchart": {"layout": "${layout}"}}}%%\n`]) {
      const drawing = await draw(open(real), head + flow);
      expect(drawing.error).toBeUndefined();
      expect(drawing.content?.querySelector("svg")?.getAttribute("viewBox")).toBe(plain.content?.querySelector("svg")?.getAttribute("viewBox"));
    }
  });

  it("AT-MMF-20 (5.28) should draw a Gantt chart as wide as the box, or as its text says", async () => {
    const gantt = "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-01, 30d";
    const widthOf = async (source: string) => (await drawer.draw(source, box, 640, "light")).content?.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[2];
    const drawer = open(real);
    expect(await widthOf(gantt)).toBe("640");
    expect(await widthOf(`---\nconfig:\n  gantt:\n    useWidth: 900\n---\n${gantt}`)).toBe("900");
  });

  it("AT-MMF-29 (5.28.2 (11)) should leave out dates only where they would cover each other, and keep the lines of the grid", async () => {
    const drawer = open(real);
    const axisOf = async (width: number) => {
      const { content } = await drawer.draw("gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :a1, 2026-01-05, 90d", box, width, "light");
      const dates = [...(content as DocumentFragment).querySelectorAll(".grid text")].map((date) => Number(date.getAttribute("x")));
      return { dates, lines: content?.querySelectorAll(".grid line").length };
    };
    const [narrow, wide] = [await axisOf(375), await axisOf(1240)];
    expect(wide.dates).toHaveLength(wide.lines as number);
    expect(narrow.lines).toBe(wide.lines);
    expect(narrow.dates.length).toBeGreaterThan(1);
    expect(narrow.dates.length).toBeLessThan(wide.dates.length);
    expect(Math.min(...narrow.dates.slice(1).map((x, i) => x - narrow.dates[i]))).toBeGreaterThan(51); // Why: A date like 2026-01-11 is 51 px wide in the font of the axis.
  });

  it.each(KINDS.map((source) => [source.split("\n").find((line) => !line.startsWith("%%"))?.split(" ")[0], source]))("AT-MMF-21 (CON-12) should lose nothing of mermaid's own picture in the cleaning: %s", async (_name, source) => {
    const width = 1240; // Why: The dates of a Gantt chart have room there, so none is left out (AT-MMF-29).
    const drawing = await open(real).draw(source as string, box, width, "light");
    expect(drawing.error).toBeUndefined();
    const id = drawing.content?.querySelector("svg")?.id as string;
    const whole = new DOMParser().parseFromString(real.renderSync(preparedSource(source as string), { id, config: { theme: "default", gantt: { useWidth: width } } }).svg, "image/svg+xml");
    whole.documentElement.classList.remove("mermaid"); // Why: The class names the box of GRSMD.
    /** Summary: The function shall list each element with its attributes. */
    const partsOf = (root: ParentNode) =>
      [...root.querySelectorAll("*")].map((node) => `${node.localName} ${[...node.attributes].map(({ name, value }) => (name === "rel" ? name : `${name}=${value}`)).filter((text) => !text.startsWith("xmlns")).sort().join(" ")}`);
    expect(partsOf(drawing.content as DocumentFragment)).toEqual(partsOf(whole));
    expect(drawing.content?.textContent).toBe(whole.documentElement.textContent);
    expect(drawing.content?.querySelector("style, foreignObject, script, .mermaid")).toBeNull();
  });
});
