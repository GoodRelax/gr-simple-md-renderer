// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { contentSecurityPolicy, buildCsp, hostLookupError, hostLookupsOff } from "../../vite.config.js";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

/** Summary: The function shall run the plugin's generateBundle on one HTML asset and return the new HTML. */
function run(html: string) {
  const bundle = { "index.html": { type: "asset", fileName: "index.html", source: html } };
  const ctx = {
    error(msg: string) {
      throw new Error(msg);
    },
  };
  (contentSecurityPolicy.generateBundle as unknown as (options: object, bundle: object) => void).call(ctx, {}, bundle);
  return bundle["index.html"].source;
}

function cspOf(html: string) {
  return /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
}

describe("AT-CSP-01 content-security-policy build plugin (INV-20)", () => {
  const page = (script: string) =>
    '<!doctype html><html><head>\n<!-- <script src="//cdn.example/x.js"></script> -->\n' +
    '<meta charset="UTF-8" />\n<script type="application/ld+json">{"a":1}</script>\n' +
    `<script type="module" crossorigin>${script}</script>\n</head><body></body></html>`;

  it("should be build-only", () => {
    expect(contentSecurityPolicy.apply).toBe("build");
  });

  it("should hash the inlined module script only (not JSON-LD, not comments)", () => {
    const code = 'console.log("hi")';
    const csp = cspOf(run(page(code))) as string;
    expect(csp).toContain(`script-src 'sha256-${sha(code)}'`);
    expect(csp).not.toContain(sha('{"a":1}'));
    expect((csp.match(/'sha256-/g) as RegExpMatchArray).length).toBe(1);
  });

  it("should hash with CR LF normalized to LF, like the HTML parser", () => {
    const csp = cspOf(run(page("a();\r\nb();")));
    expect(csp).toContain(`'sha256-${sha("a();\nb();")}'`);
  });

  it("should fail the build when a script holds a NUL character, which the HTML parser would replace", () => {
    expect(() => run(page('a="\0"'))).toThrow(/index\.html: a script holds a NUL character/);
  });

  it("should fail the build when a script holds half of a surrogate pair, which the file would replace", () => {
    expect(() => run(page('a="\ud83d"'))).toThrow(/index\.html: a script holds half of a surrogate pair/);
  });

  it("should place the meta right after <meta charset>, before any script", () => {
    const html = run(page("x()"));
    const csp = html.indexOf("Content-Security-Policy");
    expect(csp).toBeGreaterThan(html.indexOf("<meta charset"));
    expect(csp).toBeLessThan(html.indexOf("<script type="));
  });

  it("should fail the build on <script src> (INV-06, INV-07)", () => {
    expect(() =>
      run('<html><head><meta charset="UTF-8"><script src="a.js"></script></head></html>'),
    ).toThrow(/script src/);
  });

  it("should have the expected directives", () => {
    const csp = buildCsp(["AAA="]);
    expect(csp).toContain("default-src 'none'");
    // Why: the PlantUML server is the only host the page may fetch (CON-14).
    expect(csp).toMatch(/(^|; )connect-src https:\/\/www\.plantuml\.com(;|$)/);
    expect(csp).not.toContain("api.github.com");
    expect(csp).toContain("img-src 'self' data: blob: https://www.plantuml.com https:");
    expect(csp).toContain("font-src data:");
    expect(csp).toMatch(/(^|; )worker-src blob:(;|$)/); // Spec: INV-129.
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
  });
});

describe("AT-CSP-02 the browser looks up no host of a link by itself (INV-02 (7))", () => {
  const OFF = '<meta http-equiv="x-dns-prefetch-control" content="off" />';
  const page = (inHead: string, inBody = "") => `<!doctype html><html><head><meta charset="UTF-8" />${inHead}<style>a{}</style></head><body>${inBody}</body></html>`;

  it("should accept one meta before the first style sheet, script, link and body", () => {
    expect(hostLookupError(page(OFF))).toBeNull();
  });

  it.each([
    ["no meta", page(""), "0 metas x-dns-prefetch-control (one expected)"],
    ["a meta in a comment only", page(`<!-- ${OFF} -->`), "0 metas x-dns-prefetch-control (one expected)"],
    ["two metas", page(OFF + OFF), "2 metas x-dns-prefetch-control (one expected)"],
    ["a meta that says on", page(OFF.replace("off", "on")), "the meta x-dns-prefetch-control is not off"],
    ["a meta after a link", page(`<link rel="canonical" href="https://a.example/">${OFF}`), "the meta x-dns-prefetch-control is not at the start of <head>"],
    ["a meta in the body", page("", OFF), "the meta x-dns-prefetch-control is not at the start of <head>"],
  ])("should fail the build for %s", (_label, html, message) => {
    expect(hostLookupError(html)).toBe(message);
    const bundle = { "index.html": { type: "asset", fileName: "index.html", source: html } };
    const ctx = {
      error(msg: string) {
        throw new Error(msg);
      },
    };
    expect(() => (hostLookupsOff.generateBundle as unknown as (options: object, bundle: object) => void).call(ctx, {}, bundle)).toThrow(`index.html: ${message}`);
  });
});
