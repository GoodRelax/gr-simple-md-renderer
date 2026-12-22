import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test as base } from "./fixtures.js";

// Spec: INV-19, 5.28.
// Why: The documents of these tests name another host, and they are opened on an https: page and on a file: page, because the browsers treat images of the two pages differently.
// Why: The route does not show every connection of a browser, so the browser also gets a local proxy that refuses and counts each one.
// Why: Nothing leaves this PC, because the fixtures abort every request that these tests do not serve and the proxy refuses the rest.

export const BUILT_FILE = resolve("output/e2e/index.html");
export const HTTPS_PAGE = "https://grsmd.test/";
export const HOST = "leak.invalid";
export const SETTLE_MS = 500;

// Why: Firefox asks for its own updates by itself, which is no request of the page.
const BROWSER_OWN = /(?:^|\.)(?:mozilla\.(?:org|com|net)|firefox\.com)(?::\d+)?$/;

/** Summary: The test shall give its browser a proxy, whose connections.hosts holds each host the browser asked it for. */
export const test = base.extend({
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

/** Summary: The function shall return the URL of the built page as the pages see it, a route handler that serves this text there, and its name. */
export const httpsPage = (html = () => readFileSync(BUILT_FILE)) => ["an https: page", HTTPS_PAGE, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html() })];

export const PAGES = [httpsPage(), ["a file: page", pathToFileURL(BUILT_FILE).href, (route) => route.continue()]];

/**
 * Spec: 5.28.
 * Summary: The function shall return the built page with another script in the place of mermaid's, which its policy lets run.
 */
export function pageWithMermaid(script) {
  const html = readFileSync(BUILT_FILE, "utf8");
  const [, before, code] = /(<script type="text\/plain" id="grsmd-lib-mermaid">)([\s\S]*?)<\/script>/.exec(html);
  const hashOf = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
  return html.replace(hashOf(code), () => hashOf(script)).replace(before + code, () => before + script);
}
