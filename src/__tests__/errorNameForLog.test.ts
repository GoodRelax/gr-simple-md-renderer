import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { errorNameForLog } from "../js/textTransforms.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import { listFiles } from "./helpers/listFiles.ts";
import type { Mermaid } from "mermaid";

// Spec: CON-03 (the console lines hold no document text), AT-ELN-01, AT-ELN-02, AT-ELN-03.

const here = dirname(fileURLToPath(import.meta.url));
const srcJs = resolve(here, "../js");

describe("AT-ELN errorNameForLog: a console line names an error and leaves its message out (CON-03, RVF-52)", () => {
  it("AT-ELN-01 CON-03 the name of the error; for a thrown non-object its type; only letters, digits and _", () => {
    expect(errorNameForLog(new SyntaxError("Parse error on line 2: secret"))).toBe("SyntaxError");
    expect(errorNameForLog(new DOMException("a.md was changed", "NotAllowedError"))).toBe("NotAllowedError");
    expect(errorNameForLog("Parse error on line 2: secret")).toBe("string");
    expect(errorNameForLog(undefined)).toBe("undefined");
    expect(errorNameForLog(null)).toBe("object");
    expect(errorNameForLog({ name: "Bad <name> 1" })).toBe("Badname1");
    expect(errorNameForLog({ name: "!!" })).toBe("unknown");
    expect(errorNameForLog({ name: "x".repeat(100) })).toBe("x".repeat(64));
  });

  it("AT-ELN-02 CON-03 a Mermaid syntax error that quotes the diagram puts only the error's name on the console", async () => {
    const preview = document.createElement("div");
    preview.innerHTML = '<pre><code class="language-mermaid">flowchart TD\n  secret text --&gt;</code></pre>';
    const mermaid = { initialize: vi.fn(), run: vi.fn(async () => { throw new Error("Parse error on line 2: secret text -->"); }) };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await new MermaidRenderer(preview, mermaid as unknown as Mermaid).render("light");
    expect(logged.mock.calls).toEqual([["Mermaid execution error:", "Error"]]);
    logged.mockRestore();
  });

  it("AT-ELN-03 CON-03 every console call in src/js passes a caught value only through errorNameForLog", () => {
    const offenders = [];
    const files = listFiles(srcJs, /\.ts$/);
    expect(files.length).toBeGreaterThan(80);
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const call of consoleCalls(src)) {
        const rest = call.args
          .replace(/errorNameForLog\((?:[^()]|\([^()]*\))*\)/g, "")
          .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "");
        if (/\b\w*(?:[eE]rror|[eE]rr)\b/.test(rest)) offenders.push(`${relative(srcJs, file)}: console.${call.method}(${call.args})`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/** Summary: The function shall return each console call of a source with its argument text. */
function consoleCalls(src: string): { method: string; args: string }[] {
  const out = [];
  const re = /console\.(\w+)\(/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") depth--;
    }
    out.push({ method: m[1], args: src.slice(re.lastIndex, i - 1) });
  }
  return out;
}
