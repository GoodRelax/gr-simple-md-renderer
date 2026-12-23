// Spec: AT-MRO-09, AT-MRO-10.
// Why: The upstream review standard (NDD machine-readable sources) lets a long document on the screen, such as the help, live in one file per language with the English file as the original; src/index.html keeps a mark where each part goes, and the build puts the parts back, so the built page holds the help as before.
//
// A help file holds parts, each after a line "<!-- help-part: NAME -->"; a mark in src/index.html is one line
// "<!-- help: LANGUAGE NAME -->" (with its indent), which the part replaces as it is written (its own indent kept).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { originalProblems } from "./originals.mjs";
import { withUiTexts } from "./uiTexts.mjs";

export const HELP_DIR = "src/help";
// Summary: The original (English) shall come first.
export const HELP_LANGUAGES = Object.freeze(["en", "ja"]);
// Summary: A help file shall hold the body of the help modal and the body of the More details layer.
export const HELP_PARTS = Object.freeze(["modal", "guide"]);

const PART_LINE = /^<!-- help-part: ([a-z]+) -->$/;
const MARK_LINE = /^[ \t]*<!-- help: ([a-z]{2}) ([a-z]+) -->$/;

/**
 * Summary: The function shall return the path of the help file of a language, from the repository root.
 * @param {string} language
 * @returns {string}
 * @purity pure
 */
export function helpFileOf(language) {
  return `${HELP_DIR}/help-${language}.html`;
}

/**
 * Summary: The function shall split a help file into its parts (name to text, without the part lines) and throw on a part that is missing, repeated or unknown.
 * @param {string} text the help file (LF line endings)
 * @param {string} [name] the file's name, for the messages
 * @returns {Map<string, string>}
 * @purity pure
 */
export function helpPartsOf(text, name = "help file") {
  const parts = new Map();
  /** @type {string|null} */
  let current = null;
  /** @type {string[]} */
  let lines = [];
  /** @purity non-pure */
  const close = () => {
    if (current !== null) parts.set(current, lines.join("\n"));
  };
  for (const line of text.replace(/\n$/, "").split("\n")) {
    const part = PART_LINE.exec(line);
    if (part) {
      close();
      if (!HELP_PARTS.includes(part[1])) throw new Error(`${name}: unknown part "${part[1]}"`);
      if (parts.has(part[1]) || current === part[1]) throw new Error(`${name}: part "${part[1]}" twice`);
      current = part[1];
      lines = [];
    } else if (current !== null) {
      lines.push(line);
    }
  }
  close();
  for (const part of HELP_PARTS) if (!parts.has(part)) throw new Error(`${name}: no part "${part}"`);
  return parts;
}

/**
 * Summary: The function shall return the page with each help mark replaced by its part, keeping the page's line endings, and throw unless every language and part has exactly one mark.
 * @param {string} html src/index.html
 * @param {(language: string) => string} readHelp the text of a language's help file
 * @returns {string}
 * @purity semi-pure-immutable
 */
export function expandHelp(html, readHelp) {
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  const files = new Map(HELP_LANGUAGES.map((lang) => [lang, helpPartsOf(readHelp(lang).replace(/\r\n/g, "\n"), helpFileOf(lang))]));
  const seen = new Set();
  /** @purity non-pure */
  const lines = html.split(eol).map((line) => {
    const mark = MARK_LINE.exec(line);
    if (!mark) return line;
    const [, lang, part] = mark;
    const key = `${lang} ${part}`;
    if (!files.has(lang) || !HELP_PARTS.includes(part)) throw new Error(`src/index.html: unknown help mark "${key}"`);
    if (seen.has(key)) throw new Error(`src/index.html: help mark "${key}" twice`);
    seen.add(key);
    return /** @type {string} */ (files.get(lang)?.get(part)).split("\n").join(eol);
  });
  for (const lang of HELP_LANGUAGES) for (const part of HELP_PARTS) if (!seen.has(`${lang} ${part}`)) throw new Error(`src/index.html: no help mark "${lang} ${part}"`);
  return lines.join(eol);
}

/**
 * Summary: The function shall return the page with the help put back and each mark of a screen text (spec 5.2.1) replaced by its words.
 * @param {string} root the repository folder
 * @param {string} html src/index.html
 * @returns {string}
 * @purity non-pure
 */
function pageOf(root, html) {
  return withUiTexts(root, expandHelp(html, (lang) => readFileSync(join(root, helpFileOf(lang)), "utf8")));
}

/**
 * Summary: The function shall return src/index.html as the build sees it: with the help and the screen texts.
 * @param {string} root the repository folder
 * @returns {string}
 * @purity non-pure
 */
export function readExpandedIndexHtml(root) {
  return pageOf(root, readFileSync(join(root, "src/index.html"), "utf8"));
}

/**
 * Summary: The function shall return the Vite plugin that puts the help files and the screen texts into the page before any other plugin reads it, and stops the build when an original of spec/data is broken or an output of one is old.
 * @param {string} root the repository folder
 * @purity non-pure
 */
export function helpFiles(root) {
  return /** @type {import("vite").Plugin} */ ({
    name: "help-files",
    transformIndexHtml: {
      order: "pre",
      /**
       * @param {string} html
       * @returns {string}
       * @purity non-pure
       */
      handler(html) {
        try {
          const problems = originalProblems(root);
          if (problems.length > 0) throw new Error(problems.join("\n"));
          return pageOf(root, html);
        } catch (error) {
          throw new Error(`help-files: ${/** @type {Error} */ (error).message}`);
        }
      },
    },
  });
}
