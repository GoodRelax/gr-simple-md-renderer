import { describe, it, expect, vi, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import HelpLanguageSwitch from "../js/classes/HelpLanguageSwitch.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { initialLanguage } from "../js/helpLanguage.ts";

// Spec: SC-16, FS-10.

const here = dirname(fileURLToPath(import.meta.url));
// Why: The help lives in src/help (one file per language); the page as the build sees it has it back (AT-MRO-09).
const INDEX_HTML = readExpandedIndexHtml(resolve(here, "../.."));
const DOWNLOAD_URL =
  "https://github.com/GoodRelax/gr-simple-md-renderer/releases/latest/download/GRSMD.html";

/** Summary: The function shall attach the real #helpModal of src/index.html to the document and return it. */
function helpModal() {
  const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
  const modal = document.importNode(doc.getElementById("helpModal") as HTMLElement, true);
  document.body.appendChild(modal);
  return modal;
}

const body = (modal: Node, lang: string) => (modal as Element).querySelector(`.help-body[lang="${lang}"]`) as HTMLElement;

/** Summary: The function shall attach the real #guideModal (More details, HT-3) of src/index.html to the document and return it. */
function guideModal() {
  const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
  const modal = document.importNode(doc.getElementById("guideModal") as HTMLElement, true);
  document.body.appendChild(modal);
  return modal;
}
const button = (modal: Node, lang: string) => (modal as Element).querySelector(`[data-help-lang="${lang}"]`) as HTMLElement;

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("HelpLanguageSwitch (AT-HLP-01..04)", () => {
  it.each([
    ["ja", "ja"],
    ["ja-JP", "ja"],
    ["JA-jp", "ja"],
    ["en-US", "en"],
    ["en", "en"],
    ["fr-FR", "en"],
    ["jv", "en"],
    ["jaa", "en"],
    ["", "en"],
    [undefined, "en"],
  ])("AT-HLP-01 should give for the browser language %j the first language %s", (tag, lang) => {
    expect(initialLanguage(tag as string)).toBe(lang);
  });

  it.each([
    ["en-US", "en", "ja"],
    ["ja-JP", "ja", "en"],
  ])("AT-HLP-02a should show, with %s, only the %s body and press its button", (tag, shown, other) => {
    const modal = helpModal() as HTMLElement;
    const sw = new HelpLanguageSwitch(modal, tag);
    expect(sw.language).toBe(shown);
    expect(body(modal, shown).hidden).toBe(false);
    expect(body(modal, other).hidden).toBe(true);
    expect(button(modal, shown).getAttribute("aria-pressed")).toBe("true");
    expect(button(modal, other).getAttribute("aria-pressed")).toBe("false");
  });

  it("AT-HLP-02b should show only the other body on a press, and change nothing on pressing the shown one again", () => {
    const modal = helpModal() as HTMLElement;
    const sw = new HelpLanguageSwitch(modal, "en-US");
    button(modal, "ja").click();
    expect(sw.language).toBe("ja");
    expect(body(modal, "ja").hidden).toBe(false);
    expect(body(modal, "en").hidden).toBe(true);
    expect(button(modal, "ja").getAttribute("aria-pressed")).toBe("true");
    expect(button(modal, "en").getAttribute("aria-pressed")).toBe("false");
    button(modal, "ja").click();
    expect(sw.language).toBe("ja");
    expect(body(modal, "en").hidden).toBe(true);
    button(modal, "en").click();
    expect(sw.language).toBe("en");
    expect(body(modal, "ja").hidden).toBe(true);
  });

  it("AT-HLP-02c should ignore an unknown language", () => {
    const modal = helpModal() as HTMLElement;
    const sw = new HelpLanguageSwitch(modal, "ja");
    sw.setLanguage("fr" as "en");
    expect(sw.language).toBe("ja");
    expect(body(modal, "ja").hidden).toBe(false);
  });

  it("AT-HLP-03 should keep the choice in memory only, with no storage and no cookie (CON-03)", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const cookie = vi.spyOn(document, "cookie", "set");
    const modal = helpModal() as HTMLElement;
    new HelpLanguageSwitch(modal, "en");
    button(modal, "ja").click();
    button(modal, "en").click();
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
  });

  it("AT-HLP-04 should refuse markup without one body and one button per language in the constructor", () => {
    const modal = helpModal() as HTMLElement;
    body(modal, "ja").remove();
    expect(() => new HelpLanguageSwitch(modal, "en")).toThrow(/"ja"/);
    const other = helpModal() as HTMLElement;
    button(other, "en").remove();
    expect(() => new HelpLanguageSwitch(other, "en")).toThrow(/"en"/);
  });
});

describe("help markup in src/index.html (AT-HLP-05, AT-HLP-06, AT-HLP-14)", () => {
  it("AT-HLP-05a should hold two bodies (en, ja) with the same sections in the same order, English being the default before the script runs", () => {
    const modal = helpModal() as Element;
    const bodies = [...modal.querySelectorAll(".help-body")];
    expect(bodies.map((b) => b.getAttribute("lang"))).toEqual(["en", "ja"]);
    const sections = (b: Element) => [...b.querySelectorAll(":scope > [data-help-section]")].map((s) => (s as HTMLElement).dataset.helpSection);
    expect(sections(bodies[0])).toEqual(["download", "about", "usage", "details", "privacy", "samples", "licenses"]);
    expect(sections(bodies[1])).toEqual(sections(bodies[0]));
    expect((bodies[0] as HTMLElement).hidden).toBe(false);
    expect((bodies[1] as HTMLElement).hidden).toBe(true);
    // Why: Each section holds the same number of items and sub-headings in both bodies.
    for (const name of sections(bodies[0])) {
      const count = (b: Element, sel: string) => b.querySelectorAll(`[data-help-section="${name}"] ${sel}`).length;
      for (const sel of ["li", "h4", "a"]) {
        expect(count(bodies[1], sel), `${name} ${sel}`).toBe(count(bodies[0], sel));
      }
    }
    // Why: The headings hold no "(Japanese)" any more.
    expect(modal.textContent).not.toContain("(Japanese)");
  });

  it("AT-HLP-05b should hold the new name, the English | Japanese switch and a close button in the title row", () => {
    const modal = helpModal() as Element;
    const head = modal.querySelector(".help-head") as Element;
    expect((head.querySelector("h2") as HTMLHeadingElement).textContent.trim()).toBe("GR Simple Markdown");
    const group = head.querySelector(".help-lang") as Element;
    expect(group.getAttribute("role")).toBe("group");
    expect([...group.querySelectorAll("button")].map((b) => [b.type, b.dataset.helpLang, b.textContent])).toEqual([
      ["button", "en", "English"],
      ["button", "ja", "Japanese"],
    ]);
    const close = head.querySelector(".close-btn") as HTMLButtonElement;
    expect(close.tagName).toBe("BUTTON");
    expect(close.type).toBe("button");
    expect(close.getAttribute("aria-label")).toBe("Close");
  });

  it("AT-HLP-05c should make the prompt modal's close control a button too", () => {
    const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
    const close = doc.querySelector("#promptModal .prompt-close") as Element;
    expect(close.tagName).toBe("BUTTON");
    expect(close.getAttribute("type")).toBe("button");
    expect(close.getAttribute("aria-label")).toBe("Close");
  });

  it("AT-HLP-05d should start each body with the download box holding the latest release's GRSMD.html, a new tab, no opener or referrer and one version slot", () => {
    const modal = helpModal() as Element;
    for (const lang of ["en", "ja"]) {
      const box = body(modal, lang).firstElementChild as HTMLElement;
      expect(box.dataset.helpSection).toBe("download");
      const links = box.querySelectorAll("a");
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute("href")).toBe(DOWNLOAD_URL);
      expect(links[0].getAttribute("target")).toBe("_blank");
      expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
      expect(links[0].hasAttribute("download")).toBe(false);
      const slots = box.querySelectorAll("[data-build-version]");
      expect(slots).toHaveLength(1);
      expect(slots[0].querySelectorAll('[data-build-kind="release"]')).toHaveLength(1);
      expect(slots[0].querySelectorAll('[data-build-kind="dev"]')).toHaveLength(1);
      expect((slots[0].querySelector("time") as HTMLTimeElement).textContent).toBe(""); // Why: The build fills it (buildVersion).
    }
    expect(modal.querySelectorAll("[data-build-version]")).toHaveLength(2);
  });

  it("AT-HLP-06a should open every link in the help in a new tab without opener or referrer", () => {
    const modal = helpModal() as Element;
    const links = [...modal.querySelectorAll("a")];
    expect(links.length).toBe(6); // Why: The count is download x2 and samples x2 x2.
    for (const a of links) {
      expect(a.getAttribute("target"), a.href).toBe("_blank");
      expect(a.getAttribute("rel"), a.href).toBe("noopener noreferrer");
    }
  });

  it("AT-HLP-06b should carry the new name in the header logo and the page title (R5, R6)", () => {
    const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
    expect((doc.querySelector("#title") as Element).textContent.trim()).toBe("GR Simple Markdown");
    expect(doc.title).toContain("GR Simple Markdown");
    const ld = JSON.parse((doc.querySelector('script[type="application/ld+json"]') as Element).textContent);
    expect(ld.name).toBe("GR Simple Markdown");
    expect(ld.alternateName).toEqual(["GR Simple MD Renderer & Viewer", "GRSMD"]);
    for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[property="twitter:description"]']) {
      const content = (doc.querySelector(sel) as Element).getAttribute("content");
      expect(content, sel).toContain("formerly GR Simple MD Renderer & Viewer");
      // Why: This is the intent of the rename (R6; coordinator ruling M2 (c): the titles stay short).
      expect(content, sel).toContain("Renamed because it now edits documents, not just renders them.");
    }
    // Why: With no viewport meta phones lay the page out 980 px wide (N6).
    expect(doc.querySelector('meta[name="viewport"]')).toBeNull();
  });

  it("AT-HLP-14 INV-85 should say in the code view item of More details, in both languages, that a file of 200 KB or more takes time to show and edit (NE-32, HT-3)", () => {
    const modal = guideModal();
    const codeItem = (lang: string) => [...body(modal, lang).querySelectorAll("li")].find((li) => li.textContent.includes("Cmd+Option+[")) as HTMLLIElement;
    const en = codeItem("en").textContent.replace(/\s+/g, " ");
    expect(en).toContain("A file of 200 KB or more may take time to show and edit (a toast says so when you start editing).");
    // Why: The Japanese words are "200 KB <ijou>" (200 KB or more) and "<jikan ga kakarimasu>" (takes time), as in the owner's words (NE-32).
    const ja = codeItem("ja").textContent.replace(/\s+/g, " ");
    expect(ja).toContain("200 KB \u4ee5\u4e0a");
    expect(ja).toContain("\u6642\u9593\u304c\u304b\u304b\u308a\u307e\u3059");
  });

  it("AT-HLP-20 (INV-105, INV-150) should explain the save dialog and direct saving after the start of editing in More details", () => {
    const modal = guideModal();
    const dialogCondition: Record<string, string> = {
      en: "When the save dialog opens, paste it with Ctrl+V",
      ja: "\u4fdd\u5b58\u306e\u753b\u9762\u304c\u958b\u3044\u305f\u3068\u304d\u306f",
    };
    const directSave: Record<string, string> = {
      en: "built during registration.",
      ja: "\u767b\u9332\u306e\u3068\u304d\u306b\u4f5c\u3063\u305f\u5c0f\u3055\u306a\u30d7\u30ed\u30b0\u30e9\u30e0",
    };
    for (const lang of ["en", "ja"]) {
      const items = [...body(modal, lang).querySelectorAll('[data-guide-section="details"] li')];
      const at = items.findIndex((li) => li.textContent.trim().startsWith("[Save]"));
      expect(at, lang).toBeGreaterThan(0);
      expect(items[at - 1].textContent, lang).toContain("[Edit]"); // Why: The start of editing stays right after [Edit] (the help scenario of SC-16).
      const text = items[at].textContent.replace(/\s+/g, " ");
      expect(text, lang).toContain("Ctrl+S");
      expect(text, lang).toContain("Ctrl+V");
      expect(text, lang).toContain("GRSMD");
      expect(text, lang).toContain(dialogCondition[lang]);
      expect(text, lang).toContain(directSave[lang]);
    }
  });

  it("AT-HLP-27 INV-111 should hold in More details the line on the check before a save right after the [Save] line, one line in each language (JGQA F7 = a)", () => {
    const modal = guideModal();
    const lines: Record<string, string> = {
      en: "Before it saves, GRSMD checks whether another app or tab changed the file. If so, it asks before it overwrites.",
      // Why: the Japanese line as the owner ruled it ("before a save, GRSMD checks whether the file changed in another app or tab; if so, it asks before it overwrites")
      ja: "\u4fdd\u5b58\u306e\u524d\u306b\u3001GRSMD \u306f\u30d5\u30a1\u30a4\u30eb\u304c\u307b\u304b\u306e\u30a2\u30d7\u30ea\u3084\u30bf\u30d6\u3067\u5909\u308f\u3063\u305f\u304b\u3092\u78ba\u304b\u3081\u307e\u3059\u3002\u5909\u308f\u3063\u3066\u3044\u308c\u3070\u3001\u4e0a\u66f8\u304d\u306e\u524d\u306b\u805e\u304d\u307e\u3059\u3002",
    };
    for (const lang of ["en", "ja"]) {
      const items = [...body(modal, lang).querySelectorAll('[data-guide-section="details"] li')];
      const at = items.findIndex((li) => li.textContent.trim().startsWith("[Save]"));
      expect(items[at + 1].textContent.replace(/\s+/g, " ").trim(), lang).toBe(lines[lang]);
    }
  });
});

describe("the short help and More details in src/index.html (AT-HLP-21, AT-HLP-22)", () => {
  const text = (el: Element) => el.textContent.replace(/\s+/g, " ").trim();
  // Why: The word is "kuwashii tsukaikata" (More details; HT-3).
  const JA_ENTRY = "\u8a73\u3057\u3044\u4f7f\u3044\u65b9";

  it("AT-HLP-21a should give the short help 4 ways to start, 13 lines of buttons and keys with the entry to More details last, and 5 privacy lines (HT-1, HT-4, D40)", () => {
    const modal = helpModal();
    for (const lang of ["en", "ja"]) {
      const section = (name: string) => body(modal, lang).querySelector(`[data-help-section="${name}"]`) as Element;
      expect(section("usage").querySelectorAll("ol > li"), lang).toHaveLength(4);
      const keys = [...section("details").querySelectorAll("ul > li")].map((li) => text(li).split(" : ")[0]);
      expect(keys, lang).toEqual([
        "[Index] / I",
        "[Find] / F",
        "[Spelling]",
        "[Light] / L, [Dark] / D".replace(", ", lang === "ja" ? "\u3001" : ", "),
        "[Reload] / R",
        "[New Tab] / N",
        "[Edit] / E",
        "[Save] / Ctrl+S",
        "[Clear] / C",
        "[?]",
        "Enter",
        "Esc",
        "Ctrl+Z / Ctrl+Y",
      ]);
      const entry = section("details").lastElementChild as Element;
      expect(entry.matches("button[type='button'][data-open-guide]"), lang).toBe(true);
      expect(text(entry), lang).toBe(lang === "en" ? "More Details" : JA_ENTRY);
      expect(section("privacy").querySelectorAll("ul > li"), lang).toHaveLength(5);
      // Why: The privacy lines name each place GRSMD may send to or open.
      for (const word of ["PlantUML", "github.com", "DOMPurify", "CSP"]) {
        expect(text(section("privacy")), `${lang} ${word}`).toContain(word);
      }
    }
    // Why: The owner's ruling HT-4 settled the English lines.
    const en = text(body(modal, "en"));
    expect(en).toContain("GRSMD sends what you edit outside only when you allow it.");
  });

  it("AT-HLP-21b should fold only Licenses into a closed <details> with the heading as its summary, holding the list slot (HT-1)", () => {
    const modal = helpModal() as Element;
    expect(modal.querySelectorAll("details")).toHaveLength(2);
    for (const lang of ["en", "ja"]) {
      const fold = body(modal, lang).querySelector('[data-help-section="licenses"] > details.help-fold') as HTMLDetailsElement;
      expect(fold, lang).not.toBeNull();
      expect(fold.open, lang).toBe(false);
      expect(fold.querySelector(":scope > summary > h3"), lang).not.toBeNull();
      expect(fold.querySelectorAll("[data-third-party-list]"), lang).toHaveLength(1);
    }
  });

  it("AT-HLP-22 should give More details a layer with the title row and two bodies holding the same sections, moved from the help (HT-3)", () => {
    const guide = guideModal() as Element;
    expect(guide.classList.contains("modal")).toBe(true);
    expect((guide.querySelector(".help-head h2") as Element).textContent).toBe("More Details");
    expect([...guide.querySelectorAll("[data-help-lang]")].map((el) => (el as HTMLElement).dataset.helpLang)).toEqual(["en", "ja"]);
    expect(guide.querySelectorAll(".help-head .close-btn")).toHaveLength(1);
    expect([...guide.querySelectorAll(".help-body")].map((el) => [(el as HTMLElement).lang, (el as HTMLElement).hidden])).toEqual([
      ["en", false],
      ["ja", true],
    ]);
    const sections = (lang: string) => [...body(guide, lang).querySelectorAll(":scope > [data-guide-section]")];
    expect(sections("en").map((el) => (el as HTMLElement).dataset.guideSection)).toEqual(["usage", "details", "privacy"]);
    expect(sections("ja").map((el) => (el as HTMLElement).dataset.guideSection)).toEqual(["usage", "details", "privacy"]);
    for (const [i, el] of sections("en").entries()) {
      expect(sections("ja")[i].querySelectorAll("li").length, (el as HTMLElement).dataset.guideSection).toBe(el.querySelectorAll("li").length);
    }
    // Spec: 5.19.13, CON-12, INV-02, INV-80, INV-127, INV-128.
    // Summary: The detailed text shall keep what the spec asks the help to say.
    const en = text(body(guide, "en"));
    expect(en).toContain("Copy SVG / PNG of such a diagram fetches it again without asking.");
    expect(en).toContain("To withdraw it, open the site settings for goodrelax.github.io");
    expect(en).toContain("A dropped file can be up to 5 MB.");
    expect(en).toContain("A regular expression that takes over 2 seconds (such as nested repeats on a long line) is stopped, and the box says so.");
    expect(en).toContain("When coloring a file takes over 10 seconds, it stays without colors (a toast says so).");
    expect(en).not.toMatch(/can freeze the page/);
    // Why: The layer is text only, with nothing to fetch and no links.
    expect(guide.querySelectorAll("a, img, svg, iframe, object, embed, script, link")).toHaveLength(0);
  });
});

describe("the page's description (AT-HLP-28)", () => {
  it("AT-HLP-28 should promise in the page's description no request unless the user allows PlantUML or external images", () => {
    const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
    const description = (doc.querySelector('meta[name="description"]') as Element).getAttribute("content");
    expect(description).toContain("unless you explicitly allow PlantUML rendering or external images.");
  });
});
