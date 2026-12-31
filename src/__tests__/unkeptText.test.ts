import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import { keepTextFromBrowser } from "../js/unkeptText.ts";

// Spec: INV-21 (18).

const PAGE = readFileSync("src/index.html", "utf8");

describe("the texts that the browser must not store", () => {
  it("AT-RTX-06 (INV-21 (18-e)) should have a page whose text fields all say so, #editor also by its form", () => {
    const { document: page } = new JSDOM(PAGE).window;
    const fields = [...page.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")].filter((field) => !field.readOnly);
    expect(fields.map(({ id }) => id)).toEqual(["editor", "findInput", "replaceInput"]);
    expect(fields.map((field) => field.getAttribute("autocomplete"))).toEqual(["off", "off", "off"]);
    expect(fields[0].form?.getAttribute("autocomplete")).toBe("off"); // Why: WebKit looks at that of the form only, for a textarea.
  });

  it("AT-RTX-07 (INV-21 (18-e)) should mark a field that the app makes in the same way", () => {
    const { document: page } = new JSDOM(PAGE).window;
    const field = page.createElement("textarea");
    keepTextFromBrowser(field);
    page.body.append(field);
    expect(field.getAttribute("autocomplete")).toBe("off");
    expect(field.form).toBe((page.getElementById("editor") as HTMLTextAreaElement).form);
  });

  it("AT-RTX-08 (INV-21 (18-e)) should mark every text field that the code makes", () => {
    const sources = readdirSync("src/js", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => readFileSync(`src/js/${name}`, "utf8"));
    const count = (pattern: RegExp) => sources.map((source) => source.match(pattern)?.length ?? 0);
    const made = count(/createElement\("(?:textarea|input)"\)/g);
    expect(made.filter((n) => n > 0)).toEqual([1, 1]); // Why: The editors of a block and of code.
    expect(count(/^ +keepTextFromBrowser\(/gm)).toEqual(made);
  });
});
