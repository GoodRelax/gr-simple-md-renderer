import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test as base, expect, renderMarkdown } from "./fixtures.js";

// Spec: INV-19.
// Why: The documents name another host in their CSS, and they are opened on an https: page and on a file: page, because the browsers treat images of the two pages differently.
// Why: Firefox does not show the requests of a file: page to the route in every case, so the tests also expect that no element keeps the host in a CSS attribute.
// Why: The route does not show every connection of a browser, so the browser also gets a local proxy that refuses and counts each one.
// Why: Nothing leaves this PC, because the fixtures abort every request that these tests do not serve and the proxy refuses the rest.

const BUILT_FILE = resolve("output/e2e/index.html");
const HTTPS_PAGE = "https://grsmd.test/";
const HOST = "leak.invalid";
const SETTLE_MS = 500;

// Why: Firefox asks for its own updates by itself, which is no request of the page.
const BROWSER_OWN = /(?:^|\.)(?:mozilla\.(?:org|com|net)|firefox\.com)(?::\d+)?$/;

const test = base.extend({
  connections: async ({}, use) => {
    const hosts = [];
    const count = (host) => {
      if (!BROWSER_OWN.test(host)) hosts.push(host);
    };
    const server = createServer((request, response) => {
      count(new URL(request.url).host);
      response.writeHead(403).end();
    });
    server.on("connect", (request, socket) => {
      count(request.url);
      socket.on("error", () => {});
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    await use({ hosts, proxy: { server: `http://127.0.0.1:${server.address().port}` } });
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  },
  proxy: async ({ connections }, use) => use(connections.proxy),
});

const u = (name) => `https://${HOST}/${name}.png`;
const styled = (css) => `<p style="${css.replaceAll('"', "&quot;")}">x</p>`;
const rect = (attribute, value) => `<svg width="20" height="20"><rect width="9" height="9" ${attribute}="${value.replaceAll('"', "&quot;")}"/></svg>`;

/** Summary: The function shall return a data: URL of an SVG that holds a style sheet of another host. */
const svgUrl = (name, inner) =>
  "data:image/svg+xml," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><style>@import "${u(name)}";*{background:url(${u(name)})}</style>${inner}</svg>`).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
const SVG_FILTER = `filter:url("${svgUrl("svg-filter-data", '<filter id="f"><feFlood/></filter>')}#f")`;

// Why: Each entry is one form that the CSS rule drops.
const FRAGMENTS = [
  styled(`background:url(${u("plain")})`),
  styled(`background:URL( '${u("quoted")}' )`),
  styled(`background:url(${u("unclosed")}`),
  styled(`/*url(#*/background:url(${u("comment-1")})`),
  styled(`/*url(data:*/background:url(${u("comment-2")})`),
  styled(`background:/*url("#*/url(${u("comment-3")})`),
  styled(`--a:"url(#";background:url(${u("string-1")})`),
  styled(`--a:"url('data:";background:url(${u("string-2")});--b:"')"`),
  styled(`background:url(#a),url(${u("second")})`),
  styled(`background:u\\72l(${u("escape")})`),
  styled(`background-image:image-set("${u("set")}" 1x)`),
  styled(`background-image:-webkit-image-set(url(${u("webkit-set")}) 1x)`),
  styled(`background-image:cross-fade(url(${u("fade")}),url(${u("fade")}),50%)`),
  styled(`background-image:-webkit-cross-fade(url(${u("webkit-fade")}),url(${u("webkit-fade")}),50%)`),
  styled(`background-image:src("${u("src")}")`),
  styled(`background-image:filter("${u("filter")}",blur(1px))`),
  styled(`list-style-image:url(${u("list")});display:list-item`),
  styled(`cursor:url(${u("cursor")}),auto`),
  styled(`content:url(${u("content")})`),
  rect("fill", `/*url(#*/url(${u("fill")})`),
  rect("mask", `/*url(#*/url(${u("mask")})`),
  rect("filter", `url(${u("svg-filter")}#f)`),
  styled(SVG_FILTER),
  styled(`mask:url("${svgUrl("svg-mask-data", '<mask id="f"/>')}#f")`),
  styled(`clip-path:url("${svgUrl("svg-clip-data", '<clipPath id="f"/>')}#f")`),
  styled(`background-image:url("${svgUrl("svg-background-data", "")}")`),
  rect("fill", `url(${svgUrl("svg-fill-data", '<pattern id="f"/>')}#f)`),
  rect("marker-end", `url(${svgUrl("svg-marker-data", '<marker id="f"/>')}#f)`),
  `<style>@import "${u("import")}";p{background:url(${u("sheet")})}</style>`,
  `<svg width="20" height="20"><style>rect{fill:u<g>x</g>rl(${u("split-sheet")})}</style><rect width="9" height="9"/></svg>`,
];
const DOCUMENT = `# CSS\n\n${FRAGMENTS.join("\n\n")}\n\nend\n`;

const PAGES = [
  ["an https: page", HTTPS_PAGE, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: readFileSync(BUILT_FILE) })],
  ["a file: page", pathToFileURL(BUILT_FILE).href, (route) => route.continue()],
];

/** Summary: The function shall return the attributes and style sheets of the preview that still name the host. */
const cssWithHost = (page) =>
  page.locator("#preview").evaluate(
    (preview, host) =>
      [...preview.querySelectorAll("*")].flatMap((el) =>
        [...el.attributes].map((a) => `${a.name}=${a.value}`).concat(el.localName === "style" ? [el.textContent] : []).filter((text) => text.includes(host)),
      ),
    HOST,
  );

for (const [name, url, serve] of PAGES) {
  test.describe(name, () => {
    test.beforeEach(async ({ context, page }) => {
      await context.route((requested) => requested.href === url, serve);
      await page.goto(url);
    });

    test("INV-19: a document whose CSS names another host makes no request", async ({ page, externalRequests, connections }) => {
      await renderMarkdown(page, DOCUMENT);
      await expect(page.locator("#preview")).toContainText("end");
      await page.waitForTimeout(SETTLE_MS);
      expect(externalRequests).toEqual([]);
      expect(connections.hosts).toEqual([]);
      expect(await cssWithHost(page)).toEqual([]);
    });

    test("INV-19: colors, local references, formulas and diagram arrows stay", async ({ page }) => {
      await renderMarkdown(
        page,
        '# Local\n\n<span style="color:#ff0000">red</span>\n\n' +
          '<svg width="20" height="20"><linearGradient id="g"><stop stop-color="red"/></linearGradient><rect id="r" width="9" height="9" fill="url(#g)"/></svg>\n\n' +
          "$\\sqrt{x}$\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
      );
      await expect(page.locator("#preview .mermaid svg")).toBeVisible();
      await expect(page.locator("#preview span", { hasText: /^red$/ })).toHaveCSS("color", "rgb(255, 0, 0)");
      expect(await page.locator("#preview rect[fill^='url(#']").first().getAttribute("fill")).toBe("url(#g)");
      expect(await page.locator("#preview .mermaid svg path[marker-end^='url(#']").count()).toBe(1);
      await expect(page.locator("#preview .katex [style]").first()).toBeAttached();
    });

    test.describe("guard check", () => {
      test.use({ allowExternalRequests: true, allowPageProblems: true });

      test("a request of the page's own CSS is seen", async ({ page, externalRequests }) => {
        await page.evaluate((image) => (document.body.style.backgroundImage = `url(${image})`), u("control"));
        await expect.poll(() => externalRequests).toEqual([u("control")]);
      });
    });
  });
}

test.describe("guard check", () => {
  test.use({ allowExternalRequests: true, allowPageProblems: true });

  test("the proxy counts a connection", async ({ browser, connections }) => {
    const context = await browser.newContext({ proxy: connections.proxy });
    await (await context.newPage()).goto(`https://${HOST}/`).catch(() => {});
    await context.close();
    expect(connections.hosts).toContain(`${HOST}:443`);
  });

  test("the proxy counts a connection of Firefox that the route does not show", async ({ browserName, context, page, connections, externalRequests }) => {
    test.skip(browserName !== "firefox", "the other browsers make no such connection");
    await context.route((requested) => requested.href === HTTPS_PAGE, (route) => route.fulfill({ contentType: "text/html", body: "<!DOCTYPE html><p>x</p>" }));
    await page.goto(HTTPS_PAGE);
    await page.evaluate((css) => document.querySelector("p").setAttribute("style", css), SVG_FILTER);
    await expect.poll(() => connections.hosts).toContain(`${HOST}:443`);
    expect(externalRequests).toEqual([]);
  });
});
