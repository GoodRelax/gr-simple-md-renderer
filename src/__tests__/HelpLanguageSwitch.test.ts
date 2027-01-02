import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import HelpLanguageSwitch from "../js/classes/HelpLanguageSwitch.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { initialLanguage } from "../js/helpLanguage.ts";
import { CONFIG } from "../js/config.ts";
import { blockRangeIcons, indexEdgeIcons } from "../js/controlIcons.ts";

// Spec: SC-16, FS-10.

const here = dirname(fileURLToPath(import.meta.url));
// Why: The help lives in src/help (one file per language); the page as the build sees it has it back (AT-MRO-09).
const INDEX_HTML = readExpandedIndexHtml(resolve(here, "../.."));
const DOWNLOAD_URL =
  "https://github.com/GoodRelax/gr-simple-md-renderer/releases/latest/download/GRSMD.html";
const SAMPLE_URLS = [
  "https://goodrelax.github.io/gr-simple-md-renderer/sample-data.txt",
  "https://goodrelax.github.io/gr-simple-md-renderer/sample-data-2.txt",
];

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
    expect(sections(bodies[0])).toEqual(["usage", "privacy", "download"]);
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

  it("AT-HLP-05d should put the latest release link and one version slot beside the guide entry in each language", () => {
    const modal = helpModal() as Element;
    for (const lang of ["en", "ja"]) {
      const box = body(modal, lang).querySelector(':scope > .help-download[data-help-section="download"]') as HTMLElement;
      expect(box.querySelectorAll(".help-guide-btn[data-open-guide]")).toHaveLength(1);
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

  it("AT-HLP-06a should open the download and both samples in a new tab without opener or referrer in each language", () => {
    const modal = helpModal();
    const guide = guideModal();
    for (const lang of ["en", "ja"]) {
      const downloads = [...body(modal, lang).querySelectorAll<HTMLAnchorElement>("a")];
      const samples = [...body(guide, lang).querySelectorAll<HTMLAnchorElement>('[data-help-section="samples"] a')];
      expect(downloads.map((a) => a.href), lang).toEqual([DOWNLOAD_URL]);
      expect(samples.map((a) => a.href), lang).toEqual(SAMPLE_URLS);
      for (const a of [...downloads, ...samples]) {
        expect(a.getAttribute("target"), a.href).toBe("_blank");
        expect(a.getAttribute("rel"), a.href).toBe("noopener noreferrer");
      }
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

  it("AT-HLP-14 (INV-85, INV-127) should document the large file warning and the coloring timeout in both README languages", () => {
    const readme = readFileSync(resolve(here, "../../README.md"), "utf8");
    expect(readme).toContain("A file of 200 KB or more may take time to show and edit.");
    expect(readme).toContain("If coloring takes more than 10 seconds, the file stays without colors and a toast says so.");
    expect(readme).toContain("200 KB \u4ee5\u4e0a\u306e\u30d5\u30a1\u30a4\u30eb\u306f\u3001\u8868\u793a\u3084\u7de8\u96c6\u306b\u6642\u9593\u304c\u304b\u304b\u308a\u307e\u3059\u3002");
    expect(readme).toContain("10 \u79d2\u3092\u8d85\u3048\u308b\u3068\u3001\u8272\u306a\u3057\u3067\u8868\u793a");
  });

  it.each([
    ["en", "downloads a copy"],
    ["ja", "\u30c0\u30a6\u30f3\u30ed\u30fc\u30c9\u306b\u306a\u308b"],
  ])("AT-HLP-20 (INV-105) should explain how to save and when it downloads a copy in %s", (lang, fallback) => {
    const modal = guideModal();
    const save = body(modal, lang).querySelector('[data-guide-section="save"] li') as HTMLLIElement;
    expect(save.textContent).toContain("[Save]");
    expect(save.textContent).toContain("Ctrl+S");
    expect(save.textContent).toContain(fallback);
  });

  it.each([
    ["en", "The file may have changed elsewhere.", "Press [Cancel] to leave it as it is."],
    ["ja", "\u307b\u304b\u3067\u5909\u308f\u3063\u305f\u304b\u3082\u3057\u308c\u306a\u3044", "\u4e0a\u66f8\u304d\u3057\u306a\u3044\u306a\u3089 [Cancel]"],
  ])("AT-HLP-27 (INV-111) should explain the overwrite check and how to cancel in %s", (lang, reason, action) => {
    const modal = guideModal();
    const items = [...body(modal, lang).querySelectorAll('[data-guide-section="save"] li')];
    const conflict = items.find((li) => li.textContent.includes("[Cancel]"));
    expect(conflict?.textContent).toContain(reason);
    expect(conflict?.textContent).toContain(action);
  });
});

describe("the short help and More details in src/index.html (AT-HLP-21, AT-HLP-22)", () => {
  const text = (el: Element) => el.textContent.replace(/\s+/g, " ").trim();
  // Why: The word is "kuwashii tsukaikata" (More details; HT-3).
  const JA_ENTRY = "\u8a73\u3057\u3044\u4f7f\u3044\u65b9";

  it("AT-HLP-21a should show three named actions, one consent notice and the guide and download controls in each short help", () => {
    const modal = helpModal();
    const privacy: Record<string, string> = {
      en: "Your document stays on your device. GRSMD contacts other sites for PlantUML diagrams and external images only if you allow it.",
      ja: "\u6587\u66f8\u306f\u3001\u5916\u90e8\u3078\u9001\u308a\u307e\u305b\u3093\u3002PlantUML \u306e\u56f3\u3068\u5916\u90e8\u306e\u753b\u50cf\u306f\u3001\u8a31\u53ef\u3057\u305f\u6642\u3060\u3051\u901a\u4fe1\u3057\u307e\u3059\u3002",
    };
    for (const lang of ["en", "ja"]) {
      const shortHelp = body(modal, lang);
      const actions = [...shortHelp.querySelectorAll('[data-help-section="usage"] li')];
      expect(actions.map((row) => row.firstElementChild?.tagName), lang).toEqual(["STRONG", "STRONG", "STRONG"]);
      expect(actions[0].textContent).toContain("Ctrl+V");
      expect(actions[1].textContent).toContain("[Edit]");
      expect(actions[2].textContent).toContain("[Save]");
      expect(actions[2].textContent).toContain("Ctrl+S");
      const notices = [...shortHelp.querySelectorAll('[data-help-section="privacy"] li')];
      expect(notices.map(text), lang).toEqual([privacy[lang]]);
      const entries = [...shortHelp.querySelectorAll('button[type="button"].help-guide-btn[data-open-guide]')];
      expect(entries.map(text), lang).toEqual([lang === "en" ? "More Details" : JA_ENTRY]);
      expect(entries[0].nextElementSibling?.matches("a.help-download-btn"), lang).toBe(true);
    }
  });

  it("AT-HLP-21b should fold only the last guide section and keep a license notice and list slot in each language", () => {
    const guide = guideModal();
    expect(helpModal().querySelectorAll("details")).toHaveLength(0);
    expect(guide.querySelectorAll("details")).toHaveLength(2);
    for (const lang of ["en", "ja"]) {
      const licenses = body(guide, lang).lastElementChild as HTMLElement;
      expect(licenses.dataset.guideSection, lang).toBe("licenses");
      const fold = licenses.querySelector(":scope > details.help-fold") as HTMLDetailsElement;
      expect(fold.open, lang).toBe(false);
      expect(fold.querySelector(":scope > summary > h3"), lang).not.toBeNull();
      expect(fold.querySelectorAll("p[data-third-party-list]"), lang).toHaveLength(1);
      expect(fold.querySelector("p")?.textContent, lang).toContain("GRSMD");
      expect(fold.querySelector("p")?.textContent, lang).toContain("Apache License 2.0");
      expect(fold.querySelector("p")?.textContent, lang).toContain(lang === "en"
        ? "the end of the page source"
        : "\u30da\u30fc\u30b8\u306e\u30bd\u30fc\u30b9\u306e\u672b\u5c3e");
    }
  });

  it("AT-HLP-22 should give the guide parallel sections with matching row counts, local contents links and accessible edit marks", () => {
    const guide = guideModal() as Element;
    expect(guide.classList.contains("modal")).toBe(true);
    expect((guide.querySelector(".help-head h2") as Element).textContent).toBe("More Details");
    expect([...guide.querySelectorAll("[data-help-lang]")].map((el) => (el as HTMLElement).dataset.helpLang)).toEqual(["en", "ja"]);
    expect(guide.querySelectorAll(".help-head .close-btn")).toHaveLength(1);
    expect([...guide.querySelectorAll(".help-body")].map((el) => [(el as HTMLElement).lang, (el as HTMLElement).hidden])).toEqual([
      ["en", false],
      ["ja", true],
    ]);
    const sectionNames = ["usage", "details", "selection", "tables", "diagrams", "find", "view", "save", "privacy", "ai", "licenses"];
    const namesByLanguage: Record<string, string> = { en: "Edit mode only", ja: "\u7de8\u96c6\u4e2d\u3060\u3051" };
    for (const lang of ["en", "ja"]) {
      const guideBody = body(guide, lang);
      const sections = [...guideBody.querySelectorAll<HTMLElement>(":scope > section[data-guide-section]")];
      expect(sections.map((section) => section.dataset.guideSection), lang).toEqual(sectionNames);
      expect(sections.map((section) => section.className), lang).toEqual(sectionNames.map(() => "modal-section"));
      expect(sections.map((section) => section.querySelectorAll("li").length), lang).toEqual([6, 9, 5, 9, 4, 3, 4, 5, 6, 1, 0]);
      expect(guideBody.firstElementChild?.tagName, lang).toBe("NAV");
      const links = [...guideBody.querySelectorAll("nav a")];
      expect(links.map((link) => link.getAttribute("href")), lang).toEqual(sectionNames.map((name) => `#guide-${lang}-${name}`));
      expect(links.map(text), lang).toEqual(sections.map((section) => text(section.querySelector("h3") as Element)));
      for (const [index, section] of sections.entries()) {
        expect(links[index].getAttribute("href")).toBe(`#${section.id}`);
        expect(guide.querySelectorAll(`#${section.id}`)).toHaveLength(1);
        for (const row of section.querySelectorAll("li")) expect(row.firstElementChild?.tagName).toBe("STRONG");
      }
      const markersBySection = sections.map((section) => [...section.querySelectorAll('span[role="img"]')]
        .filter((mark) => mark.textContent === "\u270e"));
      expect(markersBySection.map((markers) => markers.length), lang).toEqual([0, 8, 4, 9, 1, 1, 0, 2, 0, 0, 0]);
      for (const mark of markersBySection.flat()) expect(mark.getAttribute("aria-label"), lang).toBe(namesByLanguage[lang]);
      expect(guideBody.querySelectorAll("a"), lang).toHaveLength(sectionNames.length + SAMPLE_URLS.length);
    }
    expect(guide.querySelectorAll("img, video, audio, iframe, object, embed, script, link")).toHaveLength(0);
    expect(guide.querySelectorAll("svg:not(.help-icon > svg), .help-icon :is(use, image, foreignObject, [href], [xlink\\:href])")).toHaveLength(0);
  });

  it("AT-HLP-29a (FS-10) should render the same named control icons in order in both guides", () => {
    const guide = guideModal();
    const { blockRange, index, palette } = CONFIG.messages;
    const mod = palette.modifier.other;
    const expected = [
      ["bold", palette.bold(mod)],
      ["rangeCopy", blockRange.copy(mod)],
      ["rangeCut", blockRange.cut(mod)],
      ["rangeDelete", blockRange.delete],
      ["table", palette.table],
      ["tableInsert", palette.insertTable],
      ["table", palette.table],
      ["row", palette.insertRow],
      ["col", palette.insertColumn],
      ["table", palette.table],
      ["rowDelete", palette.rowDelete],
      ["colDelete", palette.columnDelete],
      ["indexTop", index.topOfDocument],
      ["indexBottom", index.bottomOfDocument],
      ["saveas", palette.saveAsMenu],
      ["saveas", palette.saveAsMenu],
      ["format", palette.format],
      ["linkPaste", palette.linkPaste],
    ];
    const icons = (lang: string) => [...body(guide, lang).querySelectorAll<HTMLElement>(".help-icon")];
    for (const lang of ["en", "ja"]) {
      const marks = icons(lang);
      expect(marks.map((icon) => [icon.dataset.helpIcon, icon.getAttribute("aria-label")]), lang).toEqual(expected);
      for (const icon of marks) {
        expect(icon.getAttribute("role")).toBe("img");
        expect(icon.title).toBe(icon.getAttribute("aria-label"));
        expect(icon.querySelectorAll(":scope > svg:not(.edit-palette-submenu)")).toHaveLength(1);
      }
    }
    expect(icons("ja").map((icon) => icon.innerHTML)).toEqual(icons("en").map((icon) => icon.innerHTML));

    const controls = document.createElement("div");
    controls.innerHTML = [blockRangeIcons.copy, blockRangeIcons.cut, blockRangeIcons.delete, indexEdgeIcons.top, indexEdgeIcons.bottom].join("");
    const keys = ["rangeCopy", "rangeCut", "rangeDelete", "indexTop", "indexBottom"];
    expect(keys.map((key) => guide.querySelector(`[data-help-icon="${key}"] > svg`)?.outerHTML))
      .toEqual([...controls.children].map((svg) => svg.outerHTML));
  });

  it("AT-HLP-22a (CON-12, INV-02, INV-69, INV-147) should explain what can leave the device and how to revoke permission in both guides", () => {
    const guide = guideModal();
    const facts = {
      en: [
        ["If you allow it", "diagram source", "official PlantUML server", "sends it again"],
        ["placeholder", "all external images", "IP address", "[Clear]", "ends that permission"],
        ["paste a copied link", "ask for permission", "other pages of the same site", "revoke it", "site settings"],
        ["opens GitHub", "only when you press it"],
        ["blocks them", "external video and audio"],
        ["double-clicking", "with images", "folder path"],
      ],
      ja: [
        ["\u8a31\u53ef", "\u539f\u6587", "\u516c\u5f0f\u30b5\u30fc\u30d0\u30fc", "\u30b3\u30d4\u30fc\u306e\u6642\u306b\u3082\u9001\u308b"],
        ["\u67a0", "\u753b\u50cf\u3092\u5168\u90e8\u8aad\u3080", "IP \u30a2\u30c9\u30ec\u30b9", "[Clear]", "\u8a31\u53ef\u304c\u5207\u308c\u308b"],
        ["\u30b3\u30d4\u30fc\u3057\u305f\u30ea\u30f3\u30af\u3092\u8cbc\u308b", "\u8a31\u53ef\u3092\u6c42\u3081", "\u540c\u3058\u30b5\u30a4\u30c8\u306e\u307b\u304b\u306e\u30da\u30fc\u30b8", "\u30b5\u30a4\u30c8\u306e\u8a2d\u5b9a", "\u53d6\u308a\u6d88\u305b\u308b"],
        ["\u62bc\u3057\u305f\u6642\u3060\u3051", "GitHub"],
        ["\u52d5\u304b\u3055\u306a\u3044", "\u52d5\u753b\u3084\u97f3\u58f0\u3082\u8aad\u307e\u306a\u3044"],
        ["\u30c0\u30d6\u30eb\u30af\u30ea\u30c3\u30af", "\u753b\u50cf\u3054\u3068", "\u30d5\u30a9\u30eb\u30c0\u30fc"],
      ],
    };
    for (const lang of ["en", "ja"] as const) {
      const rows = [...body(guide, lang).querySelectorAll('[data-guide-section="privacy"] li')];
      expect(rows, lang).toHaveLength(facts[lang].length);
      for (const [index, words] of facts[lang].entries()) {
        for (const word of words) expect(text(rows[index]), lang).toContain(word);
      }
    }
    const readme = readFileSync(resolve(here, "../../README.md"), "utf8");
    expect(readme).toContain("other pages on goodrelax.github.io can also read your clipboard without asking");
    expect(readme).toContain("set Clipboard to Ask or Block");
    expect(readme).toContain("goodrelax.github.io \u306e\u4ed6\u306e\u30da\u30fc\u30b8\u3082\u78ba\u8a8d\u306a\u3057\u306b\u30af\u30ea\u30c3\u30d7\u30dc\u30fc\u30c9\u3092\u8aad\u3081\u308b");
+    expect(readme).toContain("\u300c\u30af\u30ea\u30c3\u30d7\u30dc\u30fc\u30c9\u300d\u3092\u300c\u78ba\u8a8d\u3059\u308b\u300d\u304b\u300c\u30d6\u30ed\u30c3\u30af\u300d");
  });
});

describe("the page's description (AT-HLP-28)", () => {
  it("AT-HLP-28 should promise in the page's description no request unless the user allows PlantUML or external images", () => {
    const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
    const description = (doc.querySelector('meta[name="description"]') as Element).getAttribute("content");
    expect(description).toContain("unless you explicitly allow PlantUML rendering or external images.");
  });
});
