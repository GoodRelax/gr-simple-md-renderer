import { HOST, HTTPS_PAGE, PAGES, SETTLE_MS, httpsPage, pageWithMermaid, test } from "./countedRequests.js";
import { BLOCKED_LOAD, afterFullRender, diagramsOnScreenDrawn, drawAllDiagrams, expect, renderMarkdown, settled } from "./fixtures.js";

// Spec: 5.28, INV-19.
// Why: The policy of the page, the fonts and the requests need a browser; the steps themselves are AT-MMF and AT-MMD.

const u = (name) => `https://${HOST}/${name}.png`;
const fence = (source) => `\`\`\`mermaid\n${source}\n\`\`\``;
const label = (html) => `flowchart LR\n  A["${html}"] --> B`;
const init = (config, body = "flowchart LR\n  A[one] --> B[two]") => `%%{init: ${JSON.stringify(config)}}%%\n${body}`;
const doc = (sources) => `# T\n\n${sources.map(fence).join("\n\n")}\n\nend\n`;
const svgUrl = (inner) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><style>@import "${u("inner")}";</style>${inner}</svg>`).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

// Why: One diagram for each place that can hold a URL.
const DIAGRAMS = [
  `flowchart LR\n  A@{ img: "${u("shape")}", label: "x" }\n  A --> B`,
  `flowchart LR\n  A@{ img: "rel/shape.png", label: "x" }`,
  `flowchart LR\n  A@{ img: "//${HOST}/short.png", label: "x" }`,
  `flowchart LR\n  mermaid X {\n    flowchart LR\n    A@{ img: "${u("inner")}", label: "x" }\n  }`,
  `stateDiagram-v2\n  mermaid X {\n    flowchart LR\n    A@{ img: "${u("inner-state")}", label: "x" }\n  }`,
  `sequenceDiagram\n  participant A\n  A->>B: hi\n  properties A: {"icon": "${u("actor")}"}`,
  `C4Context\n  Person(a, "A", "d", "${u("sprite")}")\n  System(b, "B", "d")\n  Rel(a, b, "u")`,
  label(`<svg width='9' height='9'><image href='${u("image")}' width='9' height='9'/><filter id='f'><feImage href='${u("fe")}'/></filter></svg>`),
  label(`<b style='background:url(${u("label")})'>x</b>`),
  label(`<svg width='9' height='9'><rect width='9' height='9' fill='url(${u("fill")}#a)' mask='url(${u("mask")}#c)'/></svg>`),
  label(`<b style='filter:url("${svgUrl("<filter id='f'/>").replaceAll('"', "")}#f")'>x</b>`),
  label(`<video poster='${u("poster")}' src='${u("video")}'></video><input type='image' src='${u("input")}'><table background='${u("table")}'></table>`),
  label(`<img src='${u("img")}'><link rel='stylesheet' href='${u("link")}'><iframe src='${u("iframe")}'></iframe>`),
  label(`$$\\includegraphics{${u("math")}}$$`),
  `flowchart LR\n  A --> B\n  style A background-image:url(${u("style")})\n  linkStyle 0 stroke:url(${u("line")})`,
  `stateDiagram-v2\n  [*] --> A\n  classDef c background-image:u<g>x</g>rl(${u("class")})\n  class A c`,
  `block-beta\n  a["A"]\n  classDef c background-image:url(${u("block")});\n  class a c`,
  `gantt\n  dateFormat YYYY-MM-DD\n  todayMarker stroke-width:5px,background-image:url(${u("today")})\n  section S\n  T :a1, 2026-01-01, 30d`,
  `architecture-beta\n  service a("<b style='background:url(${u("icon")})'>x</b>")[S]`,
  `timeline\n  2026 : <svg><image href='${u("event")}'/></svg>`,
  init({ themeCSS: `@import url(${u("import")}); @font-face { font-family: Q; src: url(${u("font")}); } .node rect, p { background-image: url(${u("theme-css")}); font-family: Q }` }),
  init({ themeCSS: `@media all { rect { fill: url(${u("nested")}#g) } }` }),
  init({ fontFamily: `serif; background-image: url(${u("family")})` }),
  init({ securityLevel: "loose", dompurifyConfig: { ADD_TAGS: ["img"] }, secure: [] }, label(`<img src='${u("loose")}'>`)),
  init({ securityLevel: "sandbox" }),
  `flowchart LR\n  A[<svg><image href='${u("error")}'/></svg> (((`,
  `flowchart LR\n  A --> B\n  click A href "https://ok.invalid/" "<b style='background:url(${u("tip")})'>t</b>"`,
];

/**
 * Summary: The function shall return what of the drawn diagrams still names the host in a place the browser may read, and the elements that load by themselves.
 * Why: A formula keeps its source in aria-label, which a browser only reads out (5.28.6).
 */
const leftInPage = (page) =>
  page.locator("#preview").evaluate(
    (preview, host) =>
      [...preview.querySelectorAll(".mermaid *")].flatMap((el) => [
        ...(/^(?:link|script|meta|base|iframe|object|embed|img)$/.test(el.localName) ? [el.localName] : []),
        ...[...el.attributes].filter((a) => a.value.includes(host) && a.name !== "aria-label" && !(el.localName === "a" && a.name.endsWith("href"))).map((a) => `${el.localName} ${a.name}`),
        ...(el.localName === "style" && el.textContent.includes(host) ? ["style"] : []),
      ]),
    HOST,
  );

// Why: Some of the diagrams have an error of mermaid's own, of which the app writes the name only.
const MERMAID_ERROR = /^console\.error: Mermaid [\w ]+: \w+$/;

/**
 * Summary: The function shall open the built page, with this script in the place of mermaid's when one is given.
 * Why: The proxy of these tests refuses the local test server too, so the page is served by the route.
 */
async function openPage(context, page, script) {
  const html = script === undefined ? undefined : pageWithMermaid(script);
  const [, url, serve] = httpsPage(html === undefined ? undefined : () => html);
  await context.route((requested) => requested.href === url, serve);
  await page.goto(url);
}

for (const [name, url, serve] of PAGES) {
  test.describe(name, () => {
    test.use({ allowPageProblems: { texts: [MERMAID_ERROR] } });

    test("5.28 (1)-(4) should draw diagrams that name another site without a request and without a connection", async ({ context, page, externalRequests, connections }) => {
      await context.route((requested) => requested.href === url, serve);
      await page.goto(url);
      await renderMarkdown(page, doc(DIAGRAMS));
      await drawAllDiagrams(page);
      // Why: Every diagram has been drawn by now, and a box that lost its drawing for a while would show only here.
      expect(await page.locator("#preview .mermaid").evaluateAll((boxes) => boxes.map((box, at) => (box.querySelector("svg") ? null : at)).filter((at) => at !== null))).toEqual([]);
      for (const node of await page.locator("#preview .mermaid a .node, #preview .mermaid .node.clickable").all()) await node.hover({ force: true });
      await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request and no connection comes.
      expect(externalRequests).toEqual([]);
      expect(connections.hosts).toEqual([]);
      // Why: An element that named the host for a while could have asked for it, so a later read would hide it.
      expect(await leftInPage(page)).toEqual([]);
      await expect(page.locator("iframe")).toHaveCount(0);
    });
  });
}

const standIn = (render) => `__grsmdBoot.provide("mermaid",{ready:Promise.resolve(),renderErrorSvg:()=>"",useFormulas(){},renderSync:(text,{id})=>{${render}}})`;

test("5.28 (3) should stop with the cleaning what mermaid would let through", async ({ context, page, externalRequests, connections }) => {
  // Why: This stand-in returns the source as the SVG, with the id of the diagram for ID, so nothing of mermaid cleans it.
  await openPage(context, page, standIn('return {svg:text.replaceAll("ID",id)}'));
  const svg = (css, body = "") => `<svg id="ID" xmlns="http://www.w3.org/2000/svg" width="50" height="50"><style>${css}</style><text class="q">x</text>${body}</svg>`;
  const svgs = [
    svg(`#ID .q{background:u<g>x</g>rl(${u("split")})}`),
    svg(`#ID .q{background:u<script>x</script>rl(${u("script")})}`),
    svg(`@import "${u("import")}";#ID .q{color:red}`),
    svg(`/*url(#*/#ID .q{background:url(${u("comment")})}`),
    svg(`#ID .q{background:u<![CDATA[rl(]]>${u("cdata")})}`),
    svg(`@media all{#ID .q{color:red;& {background:url(${u("nested")})}}}`),
    svg("", `<image width="9" height="9" href="${u("image")}"/><rect width="9" height="9" fill="url(${u("fill")}#a)" style="mask:url(${u("mask")})"/>`),
    svg("", `<foreignObject width="9" height="9"><img src="${u("img")}"><input type="image" src="${u("input")}"></foreignObject>`),
  ];
  await renderMarkdown(page, doc(svgs));
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(svgs.length);
  await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request and no connection comes.
  expect(externalRequests).toEqual([]);
  expect(connections.hosts).toEqual([]);
  // Why: An element that named the host for a while could have asked for it, so a later read would hide it.
  expect(await leftInPage(page)).toEqual([]);
  await expect(page.locator("#preview .mermaid > svg style")).toHaveCount(0);
});

test.describe("5.28 (4)(5): the images of a diagram", () => {
  const SIZED = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="70"><rect width="120" height="70" fill="teal"/></svg>';
  const image = page => page.locator("#preview .mermaid image");

  test("5.28 (4)(5) should keep an external image waiting for the consent under its diagram, then ask for the consent once and draw it in proportion, and keep it at a theme switch", async ({ context, page, connections }) => {
    const asked = [];
    await context.route(`https://${HOST}/**`, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ contentType: "image/svg+xml", headers: { "cache-control": "max-age=600" }, body: SIZED });
    });
    let questions = 0;
    page.on("dialog", (dialog) => {
      questions++;
      return dialog.accept();
    });
    await openPage(context, page);
    await renderMarkdown(page, doc([`flowchart LR\n  A@{ img: "${u("shape")}", label: "x" } --> B`, "flowchart LR\n  C --> D"]));
    await diagramsOnScreenDrawn(page);
    const placeholder = page.locator("#preview .mermaid + .external-image-placeholder");
    await expect(placeholder).toHaveText(`Image from another site (${HOST}) - click to show`);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(2);
    await expect(image(page)).toHaveAttribute("height", "80");
    await expect(image(page)).not.toHaveAttribute("href");
    expect(asked).toEqual([]);
    await placeholder.click();
    await expect(image(page)).toHaveAttribute("href", u("shape"));
    await expect(image(page)).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
    await expect(placeholder).toHaveCount(0);
    expect(new Set(asked)).toEqual(new Set([u("shape")]));
    await afterFullRender(page, () => page.locator("#renderDark").click());
    await expect(image(page)).toHaveAttribute("href", u("shape"));
    await expect(placeholder).toHaveCount(0);
    expect(questions).toBe(1);
    expect(connections.hosts).toEqual([]);
  });

  test("5.28 (4)(5) should draw an image inside the document without consent", async ({ context, page }) => {
    await openPage(context, page);
    const png = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 90, height: 40 });
      canvas.getContext("2d").fillRect(0, 0, 9, 9);
      return canvas.toDataURL("image/png");
    });
    await renderMarkdown(page, doc([`flowchart LR\n  A@{ img: "${png}", label: "x" } --> B`]));
    await expect(image(page)).toHaveAttribute("href", png);
    await expect(page.locator("#preview .external-image-placeholder")).toHaveCount(0);
  });
});

test("5.28 (3) should let a diagram bring no style sheet, also with a theme that follows the system", async ({ context, page }) => {
  await openPage(context, page);
  await renderMarkdown(page, doc(["stateDiagram-v2\n  [*] --> A\n  classDef c --x:a#125; body#123; display:none;;\n  class A c", init({ theme: "auto" })]));
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(2);
  await expect(page.locator("body")).toBeVisible();
  await expect(page.locator("#preview p", { hasText: "end" })).toBeVisible();
  await expect(page.locator("#preview .mermaid style")).toHaveCount(0);
});

test("5.28 (3) should open a link of a node in another tab, without a way back to GRSMD", async ({ context, page }) => {
  await openPage(context, page);
  await renderMarkdown(page, doc(['flowchart LR\n  A --> B\n  click A href "https://ok.invalid/" _self']));
  const link = page.locator("#preview .mermaid a");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
  await context.route("https://ok.invalid/", (route) => route.fulfill({ contentType: "text/html", body: "<title>Other</title>" }));
  const opened = context.waitForEvent("page");
  await link.click();
  const other = await opened;
  await expect(other).toHaveTitle("Other");
  await expect.poll(() => other.evaluate(() => window.opener)).toBeNull();
  await expect(link).toBeVisible();
});

test("5.28 (3) should show HTML in a label as text, but for the tags that mermaid draws itself", async ({ context, page }) => {
  await openPage(context, page);
  await renderMarkdown(page, doc([label("one<br>two <b>three</b> <span style='color:red'>four</span>")]));
  await expect(page.locator("#preview .mermaid .node").first()).toContainText("style='color:red'>four</span>");
  await expect(page.locator("#preview .mermaid :is(foreignObject, span, b)")).toHaveCount(0);
});

test("5.28 (9) should fit the texts of a diagram into their boxes, also in Japanese", async ({ context, page }) => {
  await openPage(context, page);
  const words = ["\u72b6\u614b\u3092\u4fdd\u5b58\u3059\u308b", "\u30c7\u30fc\u30bf\u30d9\u30fc\u30b9 DB_01", "WWWWWWWWWW", "\u65e5\u672c\u8a9e\u306e\u3001\u5c11\u3057\u9577\u3044\u30e9\u30d9\u30eb\u306f\u3001\u6298\u308a\u8fd4\u3057\u3066\u67a0\u306b\u5165\u308b"];
  await renderMarkdown(page, doc([`flowchart TD\n${words.map((word, i) => `  N${i}["${word}"]`).join("\n")}`]));
  await diagramsOnScreenDrawn(page);
  const over = await page.locator("#preview .mermaid .node").evaluateAll((nodes) =>
    nodes.map((node) => {
      const text = node.querySelector("text").getBoundingClientRect();
      const shape = node.querySelector("rect, path, polygon").getBoundingClientRect();
      return Math.max(text.right - shape.right, shape.left - text.left);
    }),
  );
  expect(over).toHaveLength(words.length);
  for (const value of over) expect(value).toBeLessThanOrEqual(0);
});

test("5.28 (8) should show the tooltip of a node as a title with its text as written, and give the page no tooltip element", async ({ context, page }) => {
  await openPage(context, page);
  await renderMarkdown(page, doc(['flowchart LR\n  A[Node_A] --> B\n  click A href "https://ok.invalid/" "one <b>two</b>"']));
  await expect(page.locator("#preview .mermaid g:has(> title)")).toContainText("Node_A");
  await expect(page.locator("#preview .mermaid g > title")).toHaveJSProperty("textContent", "one <b>two</b>");
  await page.locator("#preview .mermaid .node", { hasText: "Node_A" }).hover();
  await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no tooltip element comes.
  await expect(page.locator(".mermaidTooltip")).toHaveCount(0);
});

for (const { width, label, formula } of [1280, 800, 375].flatMap((width) => [{ width, label: "", formula: "" }, { width, label: " with formulas", formula: " $$\\frac{a}{b}$$" }])) {
  test(`5.28 (11) should draw a Gantt chart${label} as wide as its box, with no dates that overlap, in a window of ${width} px`, async ({ context, page }) => {
    await page.setViewportSize({ width, height: 720 });
    await openPage(context, page);
    await renderMarkdown(page, doc(["gantt\n  title Plan" + formula + "\n  dateFormat YYYY-MM-DD\n  section Work" + formula + "\n  A task" + formula + " :a1, 2026-01-01, 30d\n  Another task :after a1, 50d"]));
    const box = page.locator("#preview .mermaid");
    await expect(box.locator("> svg .tick text").first()).toBeVisible();
    await expect(box.locator('[role="math"]')).toHaveCount(formula === "" ? 0 : 3);
    const chart = await box.evaluate((element) => ({
      box: element.clientWidth,
      svg: element.querySelector("svg").getBoundingClientRect().width,
      dates: [...element.querySelectorAll(".tick text")].map((text) => text.getBoundingClientRect()).map(({ left, right }) => ({ left, right })),
    }));
    expect(Math.abs(chart.svg - chart.box)).toBeLessThanOrEqual(1);
    expect(chart.dates.length).toBeGreaterThan(1);
    expect(chart.dates.slice(1).filter(({ left }, at) => left < chart.dates[at].right)).toEqual([]);
  });
}

test.describe("5.28 (6)(7): errors", () => {
  // Why: One of the tests has a script in the place of mermaid's that hands nothing over.
  test.use({ allowPageProblems: { texts: [MERMAID_ERROR, /^console\.error: Library mermaid could not run: Error$/] } });

  test("5.28 (7) should leave out a color that is none, and give the next diagram the theme of the page", async ({ context, page }) => {
    await openPage(context, page);
    const broken = init({ theme: "base", themeVariables: { primaryColor: "nocolor(" } });
    await renderMarkdown(page, doc([broken, "flowchart LR\n  A --> B"]));
    await diagramsOnScreenDrawn(page);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(2);
    // Why: The diagram is drawn once, so one read is enough.
    expect(await page.locator("#preview .mermaid").first().innerHTML()).not.toContain("nocolor");
  });

  test("5.28 (6) should show a syntax error with its line and its reason, and draw the next diagram", async ({ context, page }) => {
    await openPage(context, page);
    await renderMarkdown(page, doc(["flowchart LR\n  A[x (((", "flowchart LR\n  A --> B"]));
    await diagramsOnScreenDrawn(page);
    await expect(page.locator("#preview .mermaid").first()).toContainText("line 2");
    await expect(page.locator("#preview .mermaid").nth(1).locator(".node")).toHaveCount(2);
  });

  test("5.28 (9) should draw an event modeling diagram", async ({ context, page, pageProblems }) => {
    await openPage(context, page);
    await renderMarkdown(page, doc(["eventmodeling\n\ntf 01 ui CartUI\ntf 02 cmd AddItem\ntf 03 evt ItemAdded"]));
    await expect(page.locator("#preview .mermaid > svg")).toContainText("AddItem");
    expect(pageProblems).toEqual([]);
  });

  test("5.28 (6) should leave the source and say so for a diagram without any picture, not even one of its error", async ({ context, page }) => {
    await openPage(context, page, `__grsmdBoot.provide("mermaid",{ready:Promise.resolve(),renderSync(){throw new Error("a")},renderErrorSvg(){throw new Error("b")}})`);
    await renderMarkdown(page, doc(["flowchart LR\n  A --> B"]));
    // Why: The whole text counts, with its line ends, which toHaveText would make one space.
    await expect(page.locator("#preview .mermaid")).toHaveJSProperty("textContent", "This diagram could not be drawn.\n\nflowchart LR\n  A --> B\n");
  });

  test("5.28 (6) should leave the source and say so when mermaid does not run", async ({ context, page }) => {
    await openPage(context, page, "/* hands nothing over */");
    await renderMarkdown(page, doc(["flowchart LR\n  A --> B"]));
    await expect(page.locator("#preview .mermaid")).toHaveText(/The diagram library could not be loaded\.\s+flowchart LR\s+A --> B/);
  });

  test("5.28 (2) should refuse short diagrams that would stop the page, and draw the next one", async ({ context, page }) => {
    await openPage(context, page);
    const many = (count, make, between) => Array.from({ length: count }, (_, i) => make(i)).join(between);
    const attacks = [
      `venn-beta\n${many(90, (i) => `  set S${i}`, "\n")}`,
      `swimlane-beta LR\n  ${many(22, (i) => `a${i}`, " & ")} --> ${many(22, (i) => `b${i}`, " & ")}`,
      `json\n{}\n${'"'.repeat(5000)}`,
      `flowchart LR\n  mermaid X {\n    venn-beta\n${many(90, (i) => `    set S${i}`, "\n")}\n  }`,
      `json\n{}\n${many(190, () => '"'.repeat(249), "\n")}`,
    ];
    await renderMarkdown(page, doc([...attacks, "flowchart LR\n  A --> B"]));
    await drawAllDiagrams(page);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(attacks.length + 1);
    for (let i = 0; i < attacks.length; i++) await expect(page.locator("#preview .mermaid").nth(i)).toContainText("LIMIT");
    await expect(page.locator("#preview .mermaid").last().locator(".node")).toHaveCount(2);
  });

  test("5.28 (2) should draw, or refuse, within seconds diagrams in which many parts repeat a long name", async ({ context, page }) => {
    await openPage(context, page);
    const rows = (count, make, between = "\n") => Array.from({ length: count }, (_, i) => make(i)).join(between);
    const [name, signs] = ["a".repeat(20_000), "&".repeat(20_000)];
    const folded = `json\n{"k": {"${name}": [${rows(2000, () => "[1]", ", ")}]}}\nk@{ view: collapsed }`;
    const tooLong = [
      `json\n{"${name}": [${rows(2000, () => "[1]", ", ")}]}`,
      `treeView-beta\n "${name}"\n${rows(3000, (i) => `  "${i}"`)}`,
      `packet-beta\n0-63999: "${signs}"`,
      `zenuml\n"${signs}".a() {\n${rows(450, (i) => ` b${i}()`)}\n}`,
    ];
    // Why: Chromium measures letters from right to left in a time that grows with the square of the length: measured whole, these names took a second.
    const hebrew = `treemap-beta\n${rows(9, (i) => `"${i} ${"\u05d0 ".repeat(1900)}": 1`)}`;
    await renderMarkdown(page, doc([folded, ...tooLong, hebrew]));
    const start = Date.now();
    await drawAllDiagrams(page);
    // Why: Without the repairs each of them takes 4 seconds to minutes; together they take less than a second here. The second one was slow in Chromium only, which remembers the width of each text.
    expect(Date.now() - start).toBeLessThan(10_000);
    await expect(page.locator("#preview .mermaid").first().locator(".json-box")).toHaveCount(1);
    for (let i = 1; i <= tooLong.length; i++) await expect(page.locator("#preview .mermaid").nth(i)).toContainText(/longer than the limit|too much text to draw/);
    await expect(page.locator("#preview .mermaid").last()).not.toContainText("LIMIT");
  });

  test("5.28 (2) should draw, in a simpler way, what would stop the page: many aliases and huge hand-drawn shapes", async ({ context, page }) => {
    await openPage(context, page);
    const compose = `yaml\nx-base: &base\n  restart: always\nservices:\n${Array.from({ length: 60 }, (_, i) => `  s${i}:\n    <<: *base\n    image: app${i}:1`).join("\n")}`;
    const sketched = (config, body) => init({ look: "handDrawn", ...config }, body);
    const heavy = [
      compose,
      sketched({ c4: { width: 1_000_000 } }, 'C4Context\n  Person(a, "A")'),
      sketched({ c4: { c4ShapePadding: 1_000_000 } }, 'C4Context\n  Person(a, "A")'),
      sketched({ c4: { personFontSize: 100_000 } }, 'C4Context\n  Person(a, "A")'),
      sketched({ themeVariables: { fontSize: "100000px" } }),
    ];
    await renderMarkdown(page, doc(heavy));
    await drawAllDiagrams(page);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(heavy.length);
    await expect(page.locator("#preview .mermaid").first()).toContainText("app59:1");
    await expect(page.locator("#preview")).not.toContainText("LIMIT");
  });

  test("5.28 (2) should draw the lanes of a swimlane diagram, side by side", async ({ context, page }) => {
    await openPage(context, page);
    await renderMarkdown(page, doc(["swimlane-beta LR\n  subgraph Sales\n    a --> b\n  end\n  subgraph Store\n    c --> d\n  end\n  b --> c"]));
    await diagramsOnScreenDrawn(page);
    await expect(page.locator('#preview .mermaid [class*="lane"]').first()).toBeAttached();
    const tops = await page.locator("#preview .mermaid .node").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
    // Why: Each lane of a diagram from left to right is a row of its own.
    expect(new Set(tops).size).toBe(2);
  });

  test("5.28 (7) should refuse a diagram over the limit at once, and draw the next one", async ({ context, page }) => {
    await openPage(context, page);
    const big = `flowchart LR\n${Array.from({ length: 501 }, (_, i) => `  n${i} --> n${i + 1}`).join("\n")}`;
    await renderMarkdown(page, doc([big, "flowchart LR\n  A --> B"]));
    await diagramsOnScreenDrawn(page);
    await expect(page.locator("#preview .mermaid").first()).toContainText("LIMIT");
    await expect(page.locator("#preview .mermaid").nth(1).locator(".node")).toHaveCount(2);
  });
});

test("INV-132 (6) should print every diagram drawn, also one with an image", async ({ context, page }) => {
  await openPage(context, page);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const plain = (i) => `flowchart LR\n  A${i} --> B`;
  await renderMarkdown(page, doc([...Array.from({ length: 12 }, (_, i) => plain(i)), `flowchart LR\n  A@{ img: "${png}" }`, plain(99)]));
  await settled(page);
  const boxes = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve([...document.querySelectorAll("#preview .mermaid")].slice(-3).map((box) => box.dataset.waitingSource?.slice(0, 9) ?? box.firstElementChild.localName));
        window.dispatchEvent(new Event("beforeprint"));
        channel.port2.postMessage(0);
      }),
  );
  expect(boxes).toEqual(["svg", "svg", "svg"]);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(14);
});

test.describe("5.28 (10), INV-132 (6): a file: page", () => {
  const [, url, serve] = PAGES[1];
  const MANY = Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? `sequenceDiagram\n  A->>B: m${i}` : i % 3 === 1 ? `flowchart LR\n  A[a${i}] --> B` : `flowchart LR\n  A@{ img: "${u("held")}", label: "h${i}" }`));

  /**
   * Summary: The function shall return how many diagrams still wait right after the event before a print.
   * Why: Firefox lays out the paper then, before the promise jobs of the page run.
   */
  const leftInTask = (page) =>
    page.evaluate(() => {
      window.dispatchEvent(new Event("beforeprint"));
      return document.querySelectorAll("#preview .mermaid-loading").length;
    });

  test.beforeEach(async ({ context }) => context.route((requested) => requested.href === url, serve));

  test("5.28 (10) should draw the first diagrams, and then print every diagram in the task of the print", async ({ page, pageProblems }) => {
    await page.goto(url);
    await renderMarkdown(page, doc(MANY));
    await diagramsOnScreenDrawn(page);
    await expect(page.locator("#preview .mermaid > svg").first()).toContainText("m0");
    await settled(page);
    // Why: The next check starts a print, so this is the moment before it.
    expect(await page.locator("#preview .mermaid-loading").count(), "far diagrams wait before the print").toBeGreaterThan(0);
    // Why: leftInTask starts the print itself, and the paper is laid out in that task, so a later read says nothing.
    expect(await leftInTask(page)).toBe(0);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(MANY.length);
    expect(pageProblems).toEqual([]);
  });

  test("5.28 (10) should not keep the load event waiting for a diagram drawn before it, and print every diagram in the task of a print after it", async ({ page }) => {
    // Why: An open document in a frame keeps the page loading until the test closes it.
    await page.addInitScript(() => {
      if (window !== window.top) return;
      new MutationObserver((_records, observer) => {
        if (!document.body) return;
        observer.disconnect();
        const holder = document.createElement("iframe");
        document.body.append(holder);
        holder.contentDocument.open();
        holder.contentDocument.write("<p>open</p>");
        window.__e2eEndLoading = () => {
          holder.contentDocument.close();
          holder.remove();
        };
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await renderMarkdown(page, doc(MANY));
    await diagramsOnScreenDrawn(page);
    // Why: The open document holds the load event back, so this is the moment before it.
    expect(await page.evaluate(() => document.readyState)).toBe("interactive");
    await page.evaluate(() => window.__e2eEndLoading());
    await page.waitForLoadState("load");
    await settled(page);
    // Why: leftInTask starts the print itself, and the paper is laid out in that task, so a later read says nothing.
    expect(await leftInTask(page)).toBe(0);
  });
});

test.describe("guard check", () => {
  test.use({ allowExternalRequests: true, allowPageProblems: { texts: [BLOCKED_LOAD] } });

  test("5.28, INV-19 should see a request of an image in the page itself", async ({ context, page, externalRequests }) => {
    const [, url, serve] = PAGES[0];
    await context.route((requested) => requested.href === url, serve);
    await page.goto(HTTPS_PAGE);
    await page.evaluate((src) => void (new Image().src = src), u("control"));
    await expect.poll(() => externalRequests).toEqual([u("control")]);
  });

  test("5.28, INV-19 should count a connection that Firefox makes for an SVG in a data: URL, though the route does not show it", async ({ browserName, context, page, connections, externalRequests }) => {
    test.skip(browserName !== "firefox", "the other browsers make no such connection");
    const [, url, serve] = PAGES[0];
    await context.route((requested) => requested.href === url, serve);
    await page.goto(HTTPS_PAGE);
    await page.evaluate((src) => (document.body.style.filter = `url("${src}#f")`), svgUrl('<filter id="f"><feFlood/></filter>'));
    await expect.poll(() => connections.hosts).toContain(`${HOST}:443`);
    expect(externalRequests).toEqual([]);
  });
});
