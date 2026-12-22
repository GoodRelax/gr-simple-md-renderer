import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { errorNameForLog } from "../js/textTransforms.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import { listFiles } from "./helpers/listFiles.ts";
import { isAstNode, parseRuntimeAst } from "./helpers/runtimeAst.ts";
import type { ESTree } from "vite";
import type { AstNode } from "./helpers/runtimeAst.ts";
import type { Mermaid } from "mermaid";

// Spec: CON-03, AT-ELN-01, AT-ELN-02, AT-ELN-03, AT-ELN-04.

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

  it("AT-ELN-03 CON-03 src/js uses the console only in direct calls, and each argument is a text, errorNameForLog(...) or a listed value", () => {
    const uses = listFiles(srcJs, /\.[jt]s$/).map((file) => ({ file: relative(srcJs, file).replace(/\\/g, "/"), ...consoleUses(readFileSync(file, "utf8")) }));
    const offenders = uses.flatMap(({ file, calls, others }) => [
      ...others.map((text) => `${file}: ${text}`),
      ...calls.filter((call) => !call.args.every((arg) => isSafeArgument(arg, LISTED_VALUES[file] ?? []))).map((call) => `${file}: ${call.text}`),
    ]);
    expect(offenders).toEqual([]);
    // Why: With no call found the check above would pass on nothing.
    expect(uses.flatMap(({ calls }) => calls).length).toBeGreaterThan(20);
  });

  it.each([
    ["error", 'try { f(); } catch (error) { console.error("x", error); }'],
    ["e", 'try { f(); } catch (e) { console.error("x", e); }'],
    ["reason", 'f().catch((reason) => console.warn("x:", reason));'],
    ["a message", 'try { f(); } catch (caught) { console.error("x", caught.message); }'],
    ["a template", "try { f(); } catch (e) { console.log(`x ${e}`); }"],
    ["a sum", 'try { f(); } catch (e) { console.log("x" + e); }'],
    ["a spread", 'console.log(...parts);'],
    ["a method handed over", "f().catch(console.error);"],
    ["the console under another name", "const c = console; c.log(1);"],
    ["the console of the window", "window.console.log(text);"],
    ["a computed method", 'console[level]("x");'],
  ])("AT-ELN-04 CON-03 the check of AT-ELN-03 catches %s", (_label, src) => {
    const { calls, others } = consoleUses(src);
    expect(others.length > 0 || calls.some((call) => !call.args.every((arg) => isSafeArgument(arg, [])))).toBe(true);
  });
});

/**
 * Summary: The constant shall hold per file the values that a console call may print besides fixed text: a library's name, a step's name, which of two waits ended (inserted or empty), a number of milliseconds, and the save log's line (INV-109 (4)).
 */
const LISTED_VALUES: Record<string, string[]> = {
  "classes/BlockEditController.ts": ["opened"],
  "classes/LibraryLoader.ts": ["name", "action"],
  "classes/SaveTrace.ts": ["line"],
  "utils.ts": ["timeout"],
};

type ConsoleCall = { text: string; args: ESTree.Argument[] };

/**
 * Summary: The function shall return the direct calls console.method(...) of a source and the text around every other use of the console.
 */
function consoleUses(src: string): { calls: ConsoleCall[]; others: string[] } {
  const calls: ConsoleCall[] = [];
  const others: string[] = [];
  const visit = (node: unknown, parents: AstNode[]) => {
    if (!isAstNode(node)) return;
    const [parent, grandparent] = parents;
    const isKey = parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand;
    if (node.type === "Identifier" && node.name === "console" && !isKey) {
      const isDirect = parent?.type === "MemberExpression" && parent.object === node && !parent.computed && grandparent?.type === "CallExpression" && grandparent.callee === parent;
      if (isDirect) calls.push({ text: src.slice(grandparent.start, grandparent.end), args: grandparent.arguments });
      else others.push(src.slice((parent ?? node).start, (parent ?? node).end));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => visit(child, [node, ...parents.slice(0, 1)]));
      else if (value && typeof value === "object") visit(value, [node, ...parents.slice(0, 1)]);
    }
  };
  visit(parseRuntimeAst(src), []);
  return { calls, others };
}

/**
 * @param arg - an argument of a console call
 * @param listed - the names of the file's listed values
 */
function isSafeArgument(arg: ESTree.Argument, listed: string[]): boolean {
  if (arg.type === "Literal") return true;
  if (arg.type === "TemplateLiteral") return arg.expressions.every((part) => isSafeArgument(part, listed));
  if (arg.type === "CallExpression") return arg.callee.type === "Identifier" && arg.callee.name === "errorNameForLog";
  return arg.type === "Identifier" && listed.includes(arg.name);
}
