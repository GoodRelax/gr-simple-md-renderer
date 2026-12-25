import { inflateSync } from "node:zlib";
import { devices } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: PRT-AJ19, INV-86.
// Why: WebKit has no IME driver, so its compositions are synthetic events in Safari's order

const PAUSE_MS = 500; // Spec: PRT-AJ19.
// Why: the ink of the layer and of the textarea differ at the glyphs' soft edges only
const MAX_DIFFERING_SHARE = 0.35;
const SETTLE_MS = 300; // Why: over the 200 ms of CONFIG.codeEdit.highlightPauseMs, so the pause has come
// Why: The pause writes the layer again, and nothing tells that it did.
const pausePassed = (page) => page.waitForTimeout(SETTLE_MS);
// Why: The PRT presses a key each half second, so that the pause comes between two keys, and nothing tells that it did.
const halfSecond = (page) => page.waitForTimeout(PAUSE_MS);

const JS_TEXT = `/*
 * A sample file.
 * It has a block comment.
 */
function add(a, b) {
  const sum = a + b;
  return sum;
}

function sub(a, b) {
  return a - b;
}

const name = "text";
const count = 42;

export default function run() {
  return add(count, sub(1, 2));
}
`;

const JSON_TEXT = `${JSON.stringify(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`key${i}`, i % 2 ? i * 10 : `value${i}`])), null, 2)}\n`;

const KANA = String.fromCharCode(0x3042, 0x3044); // Why: hiragana a, i, by char code, so the file stays ASCII
const FULL_BLOCK = String.fromCharCode(0x2588);

const ITEMS = 1130;
const TOKENS = ITEMS * 4;
const ONE_LINE = `[${Array.from({ length: ITEMS }, (_, i) => `{"id":${i},"name":"item${i}"}`).join(",")}]`;
const ONE_LINE_KANA = `[${Array.from({ length: 1300 }, (_, i) => `{"id":${i},"name":"${KANA}${KANA[0]}${i}"}`).join(",")}]`;
const ONE_LINE_MOSTLY_KANA = `[${Array.from({ length: 420 }, (_, i) => `{"name":"${KANA.repeat(30)}${i}"}`).join(",")}]`;
const ONE_LINE_TABS = ONE_LINE.replaceAll(',"name"', ',\t"name"');
const DARK_STRING = [165, 214, 255];
const COLORS_OFF = "Colors are off while editing text with a very long line.";

// Section: files and the editor

async function drop(page, name, content) {
  const dataTransfer = await page.evaluateHandle(
    ({ name, content }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([content], name, { lastModified: Date.now() }));
      return dt;
    },
    { name, content },
  );
  await page.dispatchEvent("#preview", "dragover", { dataTransfer });
  await page.dispatchEvent("#preview", "drop", { dataTransfer });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
}

const editor = (page) => page.locator("#codeEditBody textarea.code-edit-input");

async function openEditor(page) {
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
}

async function leaveEditor(page) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  await expect(page.locator("#codeEditBody")).toHaveCount(0);
}

const caretAfter = (page, needle) =>
  editor(page).evaluate((ta, text) => {
    const at = ta.value.indexOf(text) + text.length;
    ta.setSelectionRange(at, at);
    return ta.value.slice(0, at).split("\n").length - 1;
  }, needle);

async function installProbes(page) {
  await page.evaluate(() => {
    const root = document.querySelector("#codeEditBody");
    const ta = root.querySelector("textarea");
    const layer = root.querySelector(".code-edit-layer");
    // Why: they float over the editor and change on their own (a fade, the saved mark), not the text
    for (const id of ["#keyHint", "#editPalette", "#toastContainer"]) document.querySelector(id).style.visibility = "hidden";
    ta.style.caretColor = "transparent"; // Why: it blinks, and WebKit's stands higher than the line's text
    const chunkTokens = () => [...layer.querySelectorAll(".code-edit-chunk")].reduce((sum, chunk) => sum + JSON.parse(chunk.getAttribute("data-tokens") ?? "[]").length, 0);
    const lines = () => [...layer.querySelectorAll(".code-edit-block")].flatMap((block) => block.innerHTML.split("\n").slice(0, -1));
    const look = () => ({
      shown: getComputedStyle(layer).visibility === "visible",
      transparent: getComputedStyle(ta).color === "rgba(0, 0, 0, 0)",
      holdsText: layer.textContent === ta.value + "\n",
    });
    const rangeOver = (start, end) => {
      const range = document.createRange();
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      let seen = 0;
      let started = false;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const next = seen + node.data.length;
        if (!started && next > start) {
          range.setStart(node, start - seen);
          started = true;
        }
        if (started && next >= end) {
          range.setEnd(node, end - seen);
          return range;
        }
        seen = next;
      }
      return null;
    };
    // Why: a CSS zoom scales a rectangle and not a scroll offset, so the move of the text a scroll unit makes is measured
    const scrollUntil = (leftOf) => {
      const preview = document.querySelector("#preview");
      const [left, from] = [leftOf(), preview.scrollLeft];
      preview.scrollLeft = from > 600 ? from - 500 : from + 500;
      const perUnit = (left - leftOf()) / (preview.scrollLeft - from) || 1;
      for (let i = 0; i < 4; i++) preview.scrollLeft += (leftOf() - 640) / perUnit;
    };
    window.__probe = {
      line: (index) => lines()[index] ?? null,
      lineWith: (needle) => lines().find((html) => new DOMParser().parseFromString(html, "text/html").body.textContent.includes(needle)) ?? null,
      lineCount: () => lines().length,
      look,
      rectOf(needle) {
        const start = (layer.textContent ?? "").indexOf(needle);
        const rect = rangeOver(start, start + needle.length).getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      },
      centerOn(offset) {
        const range = rangeOver(offset, offset + 1);
        scrollUntil(() => range.getBoundingClientRect().x);
      },
      // Why: the layer is empty while the colors are off, so a hidden copy of the one line tells the place
      centerOnPlain(offset) {
        const copy = document.createElement("span");
        copy.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:0;top:0";
        copy.style.letterSpacing = getComputedStyle(ta).letterSpacing;
        copy.textContent = ta.value;
        ta.parentElement.append(copy);
        const range = document.createRange();
        range.setStart(copy.firstChild, offset);
        range.setEnd(copy.firstChild, offset + 1);
        scrollUntil(() => range.getBoundingClientRect().x);
        copy.remove();
      },
      charWidth() {
        const sample = document.createElement("span");
        sample.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
        sample.textContent = "0".repeat(100);
        root.append(sample);
        const { width } = sample.getBoundingClientRect();
        sample.remove();
        return width / 100;
      },
      isPlain: () => root.classList.contains("code-edit-plain"),
      // Spec: INV-130.
      // Why: a rule of the page's own sheet, because the CSP refuses a new style element
      showSelectionOnly(on) {
        if (!window.__selectionRules) {
          window.__selectionRules = true;
          const sheet = document.styleSheets[0];
          for (const rule of [".code-edit-layer{visibility:hidden!important}", ".code-edit-input{color:transparent!important}", ".code-edit-input::selection{background:#ff0000!important;color:transparent!important}"]) {
            sheet.insertRule(`#codeEditBody.probe-selection ${rule}`, sheet.cssRules.length);
          }
        }
        root.classList.toggle("probe-selection", on);
      },
      colorOf(selector, text) {
        const el = [...layer.querySelectorAll(selector)].find((node) => node.textContent.includes(text));
        return el ? getComputedStyle(el).color : null;
      },
      plainColor: () => getComputedStyle(root).color,
      tokenCount: chunkTokens,
      // Spec: INV-86 (e).
      coloredTexts: (group) => [...(CSS.highlights.get(`grsmd-code-${group}`) ?? [])].map((range) => range.startContainer.data.slice(range.startOffset, range.endOffset)),
      rangeCount: () => [...(CSS.highlights ?? new Map())].reduce((sum, [name, ranges]) => sum + (name.startsWith("grsmd-code-") ? ranges.size : 0), 0),
      spanCount: (selector) => layer.querySelectorAll(selector).length,
      // Why: a chunk on the screen with tokens and no range would show white for a frame
      uncoloredOnScreen() {
        const ranged = new Set([...(CSS.highlights ?? new Map())].flatMap(([name, ranges]) => (name.startsWith("grsmd-code-") ? [...ranges].map((range) => range.startContainer) : [])));
        return [...layer.querySelectorAll(".code-edit-chunk")].filter((chunk) => {
          const rect = chunk.getBoundingClientRect();
          const onScreen = rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight;
          return onScreen && chunk.getAttribute("data-tokens") !== "[]" && !ranged.has(chunk.firstChild);
        }).length;
      },
      spacing: () => getComputedStyle(ta).letterSpacing,
      background: () => getComputedStyle(root).backgroundColor,
      underlined: () => CSS.highlights?.get("grsmd-code-composing")?.values().next().value?.toString() ?? null,
      // Spec: PRT-AJ19.
      watch({ skipLine = -1, goingLine = -1, minTokens = 0 } = {}) {
        const others = lines().filter((_, index) => index !== skipLine && index !== goingLine);
        // Why: Enter makes two inputs (the line feed and the indent; one in Firefox), so frames are counted per keydown
        const seen = { frames: 0, keys: 0, bad: [], typed: [], checkedAfterKey: [], skipped: 0 };
        const check = (where) => {
          const state = look();
          const now = new Set(lines());
          const lost = others.filter((html) => !now.has(html)).length;
          const tokens = chunkTokens();
          const uncolored = where === "frame" ? window.__probe.uncoloredOnScreen() : 0;
          if (!state.shown || !state.transparent || !state.holdsText || lost > 0 || tokens < minTokens || uncolored > 0) seen.bad.push({ where, ...state, lost, tokens, uncolored });
        };
        const onKeyDown = () => seen.checkedAfterKey.push(0);
        window.addEventListener("keydown", onKeyDown, { capture: true });
        const onInput = () => {
          seen.keys++;
          check("key");
          seen.typed.push(skipLine >= 0 ? lines()[skipLine] : null);
        };
        window.addEventListener("input", onInput);
        let running = true;
        // Why: read after the frame's callbacks, unless a scroll or a key came in between, to see what it painted
        const place = () => {
          const preview = document.querySelector("#preview");
          return `${preview.scrollLeft},${preview.scrollTop},${window.scrollX},${window.scrollY},${seen.keys}`;
        };
        let framePlace = "";
        const afterFrame = new MessageChannel();
        afterFrame.port1.onmessage = () => {
          if (!running) return;
          if (place() !== framePlace) {
            seen.skipped++;
            return;
          }
          check("frame");
          if (seen.checkedAfterKey.length > 0) seen.checkedAfterKey[seen.checkedAfterKey.length - 1]++;
        };
        const frame = () => {
          if (!running) return;
          seen.frames++;
          framePlace = place();
          afterFrame.port2.postMessage(0);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        window.__probe.stop = () => {
          running = false;
          window.removeEventListener("input", onInput);
          window.removeEventListener("keydown", onKeyDown, { capture: true });
          return seen;
        };
      },
    };
  });
}

const probe = (page, name, ...args) => page.evaluate(([name, args]) => window.__probe[name](...args), [name, args]);

/**
 * Why: a frame is skipped when a scroll or a key comes in between, so each key needs one frame read
 */
function expectCleanWatch(seen, inputs) {
  expect(seen.bad).toEqual([]);
  expect(seen.keys).toBe(inputs);
  expect(seen.checkedAfterKey.length).toBeGreaterThan(0);
  expect(seen.checkedAfterKey.every((count) => count >= 1), `frames read after each key: ${seen.checkedAfterKey}, skipped ${seen.skipped}`).toBe(true);
}

// Section: the pixels of the screen

function decodePng(png) {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const data = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    if (type === "IHDR") {
      width = png.readUInt32BE(at + 8);
      height = png.readUInt32BE(at + 12);
      channels = png[at + 17] === 6 ? 4 : 3;
    }
    if (type === "IDAT") data.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const row = new Uint8Array(stride);
  const prior = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? row[i - channels] : 0;
      const b = prior[i];
      const c = i >= channels ? prior[i - channels] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[i] = (value + predicted) & 255;
    }
    prior.set(row);
    for (let x = 0; x < width; x++) {
      out[(y * width + x) * 4] = row[x * channels];
      out[(y * width + x) * 4 + 1] = row[x * channels + 1];
      out[(y * width + x) * 4 + 2] = row[x * channels + 2];
      out[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, pixels: out };
}

const rgb = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);

async function screen(page) {
  const box = await page.locator("#codeEditBody").boundingBox();
  const size = page.viewportSize();
  const clip = { x: Math.max(0, Math.floor(box.x)), y: Math.max(0, Math.ceil(box.y)) };
  clip.width = Math.min(size.width, Math.floor(box.x + box.width)) - clip.x;
  clip.height = Math.min(size.height, Math.floor(box.y + box.height)) - clip.y;
  // Why: hiding the caret adds a style element, which the page's CSP refuses
  const image = decodePng(await page.screenshot({ clip, caret: "initial", scale: "css" }));
  return { ...image, left: clip.x, top: clip.y };
}

function changedPixels(a, b, skip) {
  let changed = 0;
  const from = skip ? Math.floor(skip.y) - a.top - 3 : -1;
  const to = skip ? Math.ceil(skip.y + skip.height) - a.top + 3 : -1;
  for (let y = 0; y < Math.min(a.height, b.height); y++) {
    if (y >= from && y <= to) continue;
    for (let x = 0; x < Math.min(a.width, b.width); x++) {
      const i = (y * a.width + x) * 4;
      const j = (y * b.width + x) * 4;
      if (a.pixels[i] !== b.pixels[j] || a.pixels[i + 1] !== b.pixels[j + 1] || a.pixels[i + 2] !== b.pixels[j + 2]) changed++;
    }
  }
  return changed;
}

function pixelsNear(image, rect, color, reach = 48) {
  let count = 0;
  const x0 = Math.max(0, Math.floor(rect.x) - image.left);
  const y0 = Math.max(0, Math.floor(rect.y) - image.top);
  const x1 = Math.min(image.width, Math.ceil(rect.x + rect.width) - image.left);
  const y1 = Math.min(image.height, Math.ceil(rect.y + rect.height) - image.top);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      if (Math.abs(image.pixels[i] - color[0]) <= reach && Math.abs(image.pixels[i + 1] - color[1]) <= reach && Math.abs(image.pixels[i + 2] - color[2]) <= reach) count++;
    }
  }
  return count;
}

async function expectWordColored(page, image, word, selector) {
  const rect = await probe(page, "rectOf", word);
  const color = await probe(page, "colorOf", selector, word);
  expect(color).not.toBeNull();
  const plain = await probe(page, "plainColor");
  expect(color).not.toBe(plain);
  expect(pixelsNear(image, rect, rgb(color))).toBeGreaterThan(3);
  expect(pixelsNear(image, rect, rgb(plain), 24)).toBe(0);
}

function hasUnderline(image, rect, background) {
  const x0 = Math.floor(rect.x) - image.left + 1;
  const x1 = Math.ceil(rect.x + rect.width) - image.left - 1;
  const bottom = Math.ceil(rect.y + rect.height) - image.top + 2;
  for (let y = Math.floor(rect.y + rect.height * 0.6) - image.top; y < Math.min(bottom, image.height); y++) {
    let ink = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      if (Math.abs(image.pixels[i] - background[0]) + Math.abs(image.pixels[i + 1] - background[1]) + Math.abs(image.pixels[i + 2] - background[2]) > 60) ink++;
    }
    if (ink >= (x1 - x0) * 0.9) return true;
  }
  return false;
}

function inkMask(image, background) {
  const mask = new Uint8Array(image.width * image.height);
  for (let i = 0; i < mask.length; i++) {
    const distance = Math.abs(image.pixels[i * 4] - background[0]) + Math.abs(image.pixels[i * 4 + 1] - background[1]) + Math.abs(image.pixels[i * 4 + 2] - background[2]);
    mask[i] = distance > 120 ? 1 : 0;
  }
  return mask;
}

/**
 * Why: the two match glyph for glyph only when they are laid out the same
 */
async function bestShift(page) {
  const background = rgb(await probe(page, "background"));
  const layered = await screen(page);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.add("code-edit-plain"));
  const plain = await screen(page);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.remove("code-edit-plain"));
  const a = inkMask(layered, background);
  const b = inkMask(plain, background);
  const [width, height] = [layered.width, layered.height];
  let best = { dx: 0, dy: 0, differing: Infinity };
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      let differing = 0;
      for (let y = 3; y < height - 3; y++) {
        for (let x = 3; x < width - 3; x++) if (a[y * width + x] !== b[(y + dy) * width + x + dx]) differing++;
      }
      if (differing < best.differing) best = { dx, dy, differing };
    }
  }
  const ink = a.reduce((sum, value) => sum + value, 0);
  expect(ink).toBeGreaterThan(100);
  return { dx: best.dx, dy: best.dy, differingShare: Number((best.differing / ink).toFixed(3)) };
}

async function expectTextInPlace(page) {
  const shift = await bestShift(page);
  expect(shift).toMatchObject({ dx: 0, dy: 0 });
  expect(shift.differingShare).toBeLessThanOrEqual(MAX_DIFFERING_SHARE);
}

// Section: IME compositions

/** Why: Chromium's real input pipeline is reached through the DevTools protocol */
async function realComposition(page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    start: async () => {},
    update: (text) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }),
    commit: (text) => cdp.send("Input.insertText", { text }),
  };
}

/** Why: WebKit has no IME driver, so synthetic events in Safari's order */
async function syntheticComposition(page) {
  const event = (kind, inputType, data) =>
    page.evaluate(
      ([kind, inputType, data]) => {
        const ta = document.querySelector("#codeEditBody textarea");
        const state = (window.__composition ??= { at: ta.selectionStart, length: 0 });
        const options = { bubbles: true, data };
        if (kind === "start") {
          ta.dispatchEvent(new CompositionEvent("compositionstart", { ...options, data: "" }));
          return;
        }
        if (kind === "end") {
          ta.dispatchEvent(new CompositionEvent("compositionend", options));
          delete window.__composition;
          return;
        }
        const input = { ...options, inputType, isComposing: true };
        ta.dispatchEvent(new InputEvent("beforeinput", input));
        ta.setRangeText(data, state.at, state.at + state.length, "end");
        state.length = data.length;
        if (kind === "update") ta.dispatchEvent(new CompositionEvent("compositionupdate", options));
        ta.dispatchEvent(new InputEvent("input", input));
      },
      [kind, inputType, data],
    );
  return {
    start: () => event("start", "", ""),
    update: (text) => event("update", "insertCompositionText", text),
    commit: async (text) => {
      await event("replace", "deleteCompositionText", "");
      await event("replace", "insertFromComposition", text);
      await event("end", "", text);
    },
  };
}

// Section: the PRT's steps

for (const round of [
  { theme: "dark", typed: "const z = 5;", digit: "5", comment: "abc" },
  { theme: "light", typed: "const w = 7;", digit: "7", comment: "def" },
]) {
  async function typeWithPauses(page, keys, skip, base) {
    for (const key of keys) {
      const began = Date.now();
      await page.keyboard.press(key);
      const now = await screen(page);
      expect(changedPixels(base, now, await skip())).toBe(0);
      await page.waitForTimeout(Math.max(0, PAUSE_MS - (Date.now() - began))); // Why: The screen took a part of the half second between two keys.
    }
  }
  const spelled = (text) => [...text].map((c) => (c === " " ? "Space" : c));

  async function typingSteps(page, browserName, { typed, digit, comment }) {
    await installProbes(page);
    const line = await caretAfter(page, "const sum = a + b;");
    const rowOf = (needle) => () => probe(page, "rectOf", needle);
    const base = await screen(page);

    // Spec: PRT-AJ19 (step 1).
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
    await typeWithPauses(page, spelled(typed), rowOf("const sum"), base);
    const keyed = await probe(page, "stop");
    expectCleanWatch(keyed, typed.length);
    const word = '<span class="hljs-keyword">const</span>';
    expect(keyed.typed[4].split(word)).toHaveLength(3);
    expect(keyed.typed[typed.length - 2]).toContain(`<span class="hljs-number">${digit}</span>`);
    await pausePassed(page);
    const number = await probe(page, "rectOf", `${typed}`);
    const numberRect = { ...number, x: number.x + (number.width * (typed.length - 2)) / typed.length, width: number.width / typed.length };
    const numberColor = rgb(await probe(page, "colorOf", ".hljs-number", digit));
    await expect.poll(async () => pixelsNear(await screen(page), numberRect, numberColor)).toBeGreaterThan(3);
    const shown = await screen(page);
    await expectWordColored(page, shown, "function", ".hljs-keyword");
    expect(pixelsNear(shown, numberRect, rgb(await probe(page, "plainColor")), 24)).toBe(0);

    // Spec: PRT-AJ19 (step 2).
    const value = await editor(page).inputValue();
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
    await page.keyboard.press("Enter");
    await halfSecond(page);
    await expect(editor(page)).toHaveValue(value.replace(`${typed}\n`, `${typed}\n  \n`)); // Spec: INV-87.
    await expect.poll(() => probe(page, "lineCount")).toBe(value.split("\n").length + 1);
    // Why: Firefox puts the line feed and the indent in with one input event, Chromium and WebKit with two; the text is the same.
    expectCleanWatch(await probe(page, "stop"), browserName === "firefox" ? 1 : 2);
    await expectTextInPlace(page);
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine, goingLine: skipLine + 1 }), line);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Backspace");
      await halfSecond(page);
    }
    await expect(editor(page)).toHaveValue(value);
    expectCleanWatch(await probe(page, "stop"), 3);
    await expectTextInPlace(page);

    // Spec: PRT-AJ19 (step 3).
    const commentLine = await caretAfter(page, "A sample file.");
    const before = await screen(page);
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), commentLine);
    await typeWithPauses(page, [...comment], rowOf("A sample file."), before);
    const inComment = await probe(page, "stop");
    expectCleanWatch(inComment, 3);
    for (const html of inComment.typed) expect(html).toContain('class="hljs-comment"');
    await pausePassed(page);
    const commentRect = await probe(page, "rectOf", `file.${comment}`);
    const commentColor = rgb(await probe(page, "colorOf", ".hljs-comment", `file.${comment}`));
    await expect.poll(async () => pixelsNear(await screen(page), commentRect, commentColor)).toBeGreaterThan(3);
    await expect.poll(async () => pixelsNear(await screen(page), commentRect, rgb(await probe(page, "plainColor")), 24)).toBe(0);
  }

  test(`INV-86, PRT-AJ19 steps 1 to 3 should color the text of a .js at once for one key each half second in the ${round.theme} theme, keep the other lines the same on every frame and on the screen, keep the characters in place at Enter and Backspace, and take the block comment's color in it`, async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.goto("/");
    await drop(page, "sample.js", JS_TEXT);
    if (round.theme === "light") {
      await page.locator("#renderLight").click();
      await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    }
    await openEditor(page);
    await typingSteps(page, browserName, round);
  });
}

test("INV-86, PRT-AJ19 step 4 should keep the text colored and the other lines unchanged for the same typing after the dark round, leaving edit mode, [Light] and [Edit]", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  await drop(page, "sample.js", JS_TEXT);
  await openEditor(page);
  await page.keyboard.type("x");
  await pausePassed(page);
  await leaveEditor(page);
  await page.locator("#renderLight").click();
  await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await page.locator("#editBtn").click();
  await expect(editor(page)).toBeFocused();
  await installProbes(page);
  const line = await caretAfter(page, "return sum;");
  const base = await screen(page);
  await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
  await page.evaluate(() => {
    const ta = document.querySelector("#codeEditBody textarea");
    const at = ta.value.indexOf("return sum;");
    ta.setSelectionRange(at, at);
  });
  for (const key of ["l", "e", "t", "Space"]) {
    await page.keyboard.press(key);
    expect(changedPixels(base, await screen(page), await probe(page, "rectOf", "return sum;"))).toBe(0);
    await halfSecond(page);
  }
  const typed = await probe(page, "stop");
  expectCleanWatch(typed, 4);
  expect(typed.typed[3]).toContain('<span class="hljs-keyword">let</span>');
  const shown = await screen(page);
  await expectWordColored(page, shown, "function", ".hljs-keyword");
  await expect.poll(() => probe(page, "lineWith", "let return sum;")).toContain('<span class="hljs-keyword">let</span>');
  await expectTextInPlace(page);
});

for (const driver of ["DevTools protocol", "synthetic events"]) {
  test(`INV-86 (c), PRT-AJ19 step 5 should underline a composition (${driver}) in a .json's string value on the screen with the other lines the same, and show it committed with no underline, in the string's color and in place`, async ({ page, browserName }) => {
    test.skip(driver === "DevTools protocol" && browserName !== "chromium", "the protocol's IME input is Chromium's");
    await page.goto("/");
    await drop(page, "data.json", JSON_TEXT);
    await openEditor(page);
    await installProbes(page);
    const line = await caretAfter(page, '"value2');
    const compose = driver === "synthetic events" ? await syntheticComposition(page) : await realComposition(page);
    const base = await screen(page);
    const background = rgb(await probe(page, "background"));
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);

    await compose.start();
    await compose.update(KANA[0]);
    await compose.update(KANA);
    await expect.poll(() => probe(page, "underlined")).toBe(KANA);
    await halfSecond(page);
    expect(await probe(page, "underlined")).toBe(KANA);
    const composing = await screen(page);
    const rect = await probe(page, "rectOf", KANA);
    expect(hasUnderline(composing, rect, background)).toBe(true);
    expect(changedPixels(base, composing, rect)).toBe(0);
    await expect.poll(() => probe(page, "lineWith", KANA)).toContain('class="hljs-string"');

    await compose.commit(KANA);
    await expect(editor(page)).toHaveValue(JSON_TEXT.replace('"value2', `"value2${KANA}`));
    await expect.poll(() => probe(page, "underlined")).toBeNull();
    await halfSecond(page);
    const seen = await probe(page, "stop");
    expect(seen.bad).toEqual([]);
    const kanaRect = await probe(page, "rectOf", KANA);
    const color = await probe(page, "colorOf", ".hljs-string", KANA);
    expect(color).not.toBe(await probe(page, "plainColor"));
    await expect.poll(async () => pixelsNear(await screen(page), kanaRect, rgb(color))).toBeGreaterThan(3);
    await expect.poll(async () => hasUnderline(await screen(page), kanaRect, background)).toBe(false);
    await expectTextInPlace(page);
  });
}

const noCssHighlights = () => {
  delete window.Highlight;
  Object.defineProperty(CSS, "highlights", { value: undefined, configurable: true });
};

test("INV-86 (c), PRT-AJ19 step 10 should show no underline and no error for a composition, and let the layer follow the text, below Safari 17.2 (no CSS highlights)", async ({ page }) => {
  await page.addInitScript(noCssHighlights);
  await page.goto("/");
  await drop(page, "data.json", JSON_TEXT);
  await openEditor(page);
  await installProbes(page);
  const line = await caretAfter(page, '"value2');
  const compose = await syntheticComposition(page);
  await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
  await compose.start();
  await compose.update(KANA);
  await pausePassed(page);
  expect(await probe(page, "underlined")).toBeNull();
  await compose.commit(KANA);
  await expect(editor(page)).toHaveValue(JSON_TEXT.replace('"value2', `"value2${KANA}`));
  await pausePassed(page);
  // Why: The probe has kept every bad key and frame, and stopping it gives the list once.
  expect((await probe(page, "stop")).bad).toEqual([]);
});

test("INV-86 (e) should keep the spans of a long line, so its colors, and write typed keys into them, below Safari 17.2", async ({ page }) => {
  await page.addInitScript(noCssHighlights);
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  await expect.poll(() => probe(page, "spanCount", ".code-edit-chunk")).toBe(0);
  await expect.poll(() => probe(page, "spanCount", ".hljs-string")).toBeGreaterThanOrEqual(ITEMS);
  const line = await caretAfter(page, '"name":"item565');
  await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
  await page.keyboard.press("a");
  await halfSecond(page);
  expectCleanWatch(await probe(page, "stop"), 1);
  await expect.poll(() => probe(page, "spanCount", ".hljs-string")).toBeGreaterThanOrEqual(ITEMS);
});

test("INV-86 (e), PRT-AJ19 steps 7 and 8 should keep a one-line JSON of 30 KB in chunks, colored on every frame and on the screen, for keys in a value in the middle, Enter and Backspace, each after a half second; give each key's character the color of its word; and give the typed text its color at the pause", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  expect(ONE_LINE.length).toBeGreaterThan(30 * 1000);
  expect(ONE_LINE.length).toBeLessThan(33 * 1000);
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  await caretAfter(page, '"name":"item565');
  await page.evaluate(() => {
    const ta = document.querySelector("#codeEditBody textarea");
    ta.setSelectionRange(ta.selectionStart - 3, ta.selectionStart - 3);
  });
  await pausePassed(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain('"item565"');
  await expect.poll(() => probe(page, "spanCount", ".hljs-string")).toBe(0);
  await page.evaluate((minTokens) => {
    window.__probe.watch({ skipLine: 0, minTokens });
    // Why: This listener runs after the app's own, so it holds the block that the key itself left in the layer.
    window.addEventListener("input", () => (window.__blockAtKey = document.querySelector("#codeEditBody .code-edit-block")));
  }, TOKENS);
  const coloredNow = async () => {
    const image = await screen(page);
    return pixelsNear(image, { x: image.left, y: image.top, width: image.width, height: image.height }, DARK_STRING);
  };
  for (const [key, word] of [
    ["a", '"itema565"'],
    ["b", '"itemab565"'],
    ["c", '"itemabc565"'],
  ]) {
    await page.keyboard.press(key);
    // Why: The key itself colors its text, and a later read would see the colors of the pause.
    expect(await probe(page, "coloredTexts", "string")).toContain(word);
    expect(await coloredNow()).toBeGreaterThan(50);
    await halfSecond(page);
  }
  await page.keyboard.press("Enter");
  await expect.poll(() => probe(page, "lineCount")).toBe(2);
  // Why: Enter itself keeps the colors, and a later read would see the colors of the pause.
  expect(await coloredNow()).toBeGreaterThan(50);
  await halfSecond(page);
  await page.keyboard.press("Backspace");
  await expect.poll(() => probe(page, "lineCount")).toBe(1);
  // Why: Backspace itself keeps the colors, and a later read would see the colors of the pause.
  expect(await coloredNow()).toBeGreaterThan(50);
  await halfSecond(page);
  const seen = await probe(page, "stop");
  expectCleanWatch(seen, 5);
  await expect(editor(page)).toHaveValue(/"itemabc565"/);
  // Why: The key colors its text already, so only a new block shows that the pause colored the line again.
  await expect.poll(() => page.evaluate(() => window.__blockAtKey.isConnected)).toBe(false);
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain('"itemabc565"');
});

test("INV-86 (e) should hold ranges only for the chunks near the screen, and show the end of the line colored after a scroll to it", async ({ page }) => {
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  await expect.poll(() => probe(page, "rangeCount")).toBeGreaterThan(0);
  // Why: A range too many is the defect at any moment, and a later read could miss it.
  expect(await probe(page, "rangeCount")).toBeLessThan(TOKENS / 4);
  await page.evaluate(() => {
    const preview = document.querySelector("#preview");
    preview.scrollLeft = preview.scrollWidth;
  });
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain(`"item${ITEMS - 1}"`);
  // Why: The scroll that colors the new place gives up the old one, and a later read could miss ranges that stay too long.
  expect(await probe(page, "coloredTexts", "string")).not.toContain('"item0"');
  expect(await probe(page, "rangeCount")).toBeLessThan(TOKENS / 4);
  const image = await screen(page);
  expect(pixelsNear(image, { x: image.left, y: image.top, width: image.width, height: image.height }, DARK_STRING)).toBeGreaterThan(50);
});

test("INV-86 (e) should show no frame with a chunk uncolored at the start and at jumps: colored in the start's task, and in the scroll's", async ({ page }) => {
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await page.evaluate(() => {
    window.__startFrames = [];
    const preview = document.querySelector("#preview");
    const uncolored = () => {
      const ranged = new Set([...CSS.highlights].flatMap(([name, ranges]) => (name.startsWith("grsmd-code-") ? [...ranges].map((range) => range.startContainer) : [])));
      return [...document.querySelectorAll("#codeEditBody .code-edit-chunk")].filter((chunk) => {
        const rect = chunk.getBoundingClientRect();
        return rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight && !ranged.has(chunk.firstChild);
      }).length;
    };
    const frame = () => {
      if (preview.querySelector("#codeEditBody")) window.__startFrames.push(uncolored());
      if (window.__startFrames.length < 10) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await openEditor(page);
  await expect.poll(() => page.evaluate(() => window.__startFrames.length)).toBe(10);
  await expect.poll(() => page.evaluate(() => window.__startFrames)).toEqual(Array(10).fill(0));
  await installProbes(page);
  await page.evaluate(() => window.__probe.watch());
  for (const place of [1, 0, 0.5, 0.25, 1]) {
    await page.evaluate((place) => {
      const preview = document.querySelector("#preview");
      preview.scrollLeft = (preview.scrollWidth - preview.clientWidth) * place;
    }, place);
    await page.waitForTimeout(150); // Why: The probe reads each frame after the jump, and an uncolored one would come within these.
  }
  expect((await probe(page, "stop")).bad).toEqual([]);
});

test("INV-86 (e) should hold the text in the layer on every key and frame, with no tag among it, for Enter in a long line and keys before the pause, and write it colored at the pause", async ({ page }) => {
  // Why: a loaded machine takes over 200 ms between two keys; the held timer keeps every key before the pause, and the frames stay real
  await page.addInitScript((delay) => {
    const realSet = window.setTimeout;
    const realClear = window.clearTimeout;
    const held = new Map();
    let next = -1;
    window.__holdPause = false;
    window.setTimeout = (callback, ms, ...args) => {
      if (!window.__holdPause || ms !== delay) return realSet(callback, ms, ...args);
      held.set(next, callback);
      return next--;
    };
    window.clearTimeout = (id) => (held.delete(id) ? undefined : realClear(id));
    window.__releasePause = () => {
      window.__holdPause = false;
      const callbacks = [...held.values()];
      held.clear();
      for (const callback of callbacks) callback();
    };
  }, CONFIG.codeEdit.highlightPauseMs);
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  const at = ONE_LINE.length - 1500;
  await editor(page).evaluate((ta, at) => {
    ta.blur();
    ta.setSelectionRange(at, at);
    ta.focus();
  }, at);
  await pausePassed(page);
  // Why: no other line to keep, so every bad key and frame counts
  await page.evaluate(() => {
    window.__holdPause = true;
    window.__probe.watch({ skipLine: 0 });
    // Why: a key writes no gutter, so each key before the pause sees one line
    const gutter = document.querySelector("#codeEditBody .code-edit-gutter");
    window.__gutterAtKey = [];
    window.addEventListener("input", () => {
      window.__gutterAtKey.push(gutter.textContent.split("\n").filter(Boolean).length);
      window.__blockAtKey = document.querySelector("#codeEditBody .code-edit-block");
    });
  });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Zy");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  // Why: The test holds the pause, and its release below writes the layer again.
  expect(await page.evaluate(() => document.querySelector("#codeEditBody .code-edit-layer").textContent)).not.toContain("code-edit-chunk");
  expect(await page.evaluate(() => window.__gutterAtKey), "every key came before the pause").toEqual([1, 1, 1, 1, 1]);
  await page.evaluate(() => window.__releasePause());
  await halfSecond(page);
  const seen = await probe(page, "stop");
  expect(seen.keys).toBe(5);
  expect(seen.bad).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__blockAtKey.isConnected)).toBe(false);
  await expect.poll(() => page.evaluate(() => document.querySelector("#codeEditBody .code-edit-gutter").textContent.split("\n").filter(Boolean).length)).toBe(3);
  await expect.poll(async () => (await probe(page, "coloredTexts", "string")).length).toBeGreaterThan(0);
  await expect(editor(page)).toHaveValue(`${ONE_LINE.slice(0, at)}\nZy\nx${ONE_LINE.slice(at)}`);
  await expect.poll(() => probe(page, "lineCount")).toBe(3);
});

test("INV-86 (e) should color the new chunk from its key, on every frame and on the screen, when keys within the pause take a line over CONFIG.codeEdit.longLineChars", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  const head = `{\n  "a": 1,\n  "b": "${"w".repeat(240)}`;
  await drop(page, "near.json", `${head}",\n  "c": 2\n}\n`);
  await openEditor(page);
  await installProbes(page);
  // Why: at the string's start the caret stays on the screen, so no scroll colors the line
  const line = await caretAfter(page, '"b": "');
  await expect.poll(() => probe(page, "spanCount", ".code-edit-chunk")).toBe(0);
  await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
  for (const key of [..."abcdefghijklmnop"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(PAUSE_MS / 5); // Why: keys within the pause, so no pause colors the line
  }
  const seen = await probe(page, "stop");
  expectCleanWatch(seen, 16);
  // Why: The keys make the chunk, and a later read would see the one of the pause.
  expect(await probe(page, "spanCount", ".code-edit-chunk")).toBe(1);
  const image = await screen(page);
  expect(pixelsNear(image, { x: image.left, y: image.top, width: image.width, height: image.height }, DARK_STRING)).toBeGreaterThan(50);
});

test("INV-86 (e) should color a long line far below the screen on every frame when removed lines above bring it up with no scroll", async ({ page }) => {
  await page.goto("/");
  const short = '  "x": 1,\n';
  await drop(page, "far.json", `{\n${short.repeat(60)}  "y": "${"w".repeat(600)}"\n}\n`);
  await openEditor(page);
  await installProbes(page);
  await expect.poll(() => probe(page, "rangeCount")).toBe(0);
  await editor(page).evaluate((ta, end) => {
    ta.blur();
    ta.setSelectionRange(2, end);
    ta.focus();
  }, 2 + short.length * 50);
  await page.evaluate(() => window.__probe.watch());
  await page.keyboard.press("Delete");
  await halfSecond(page);
  const seen = await probe(page, "stop");
  expect(seen.bad).toEqual([]);
  expect(seen.checkedAfterKey[0]).toBeGreaterThanOrEqual(1);
  await expect.poll(() => probe(page, "rangeCount")).toBeGreaterThan(0);
});

// Spec: INV-86 (b-1)
test("INV-86 (b-1) should let the layer follow with no error when 46,000 empty lines are pasted into a long line and an edit runs over two blocks before the pause", async ({ page }) => {
  test.slow(); // Why: the browser lays out 46,000 lines of the layer, seconds each time
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await drop(page, "paste.json", `{\n"a": 1,\n"b": "${"w".repeat(3000)}"\n}\n`);
  await openEditor(page);
  const seen = await editor(page).evaluate((ta) => {
    const layer = document.querySelector("#codeEditBody .code-edit-layer");
    const edit = (text, from, to) => {
      ta.setRangeText(text, from, to, "end");
      ta.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
      return layer.textContent === `${ta.value}\n`;
    };
    const longLine = ta.value.indexOf('"b"');
    const pasted = edit("\n".repeat(46000), longLine + 2500, longLine + 2500);
    const overBlocks = edit("", longLine - 1, longLine);
    return { pasted, overBlocks };
  });
  expect(seen).toEqual({ pasted: true, overBlocks: true });
  // Why: the cut leaves an empty part for each empty line; the pause writes those lines with no part
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("#codeEditBody .code-edit-chunk")].filter((chunk) => chunk.textContent === "").length), { timeout: 30000 }).toBe(0);
  await expect.poll(() => page.evaluate(() => document.querySelector("#codeEditBody .code-edit-layer").textContent === `${document.querySelector("#codeEditBody textarea").value}\n`)).toBe(true);
  expect(errors).toEqual([]);
});

test("INV-86 (e) should color a long line on every frame while the mouse wheel scrolls along it", async ({ page }) => {
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  const box = await page.locator("#codeEditBody").boundingBox();
  await page.mouse.move(box.x + 300, box.y + 40);
  await page.evaluate(() => window.__probe.watch());
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(2500, 0);
    await page.waitForTimeout(100); // Why: The probe reads the frames between two turns of the wheel, as a hand makes them.
  }
  const seen = await probe(page, "stop");
  expect(seen.bad).toEqual([]);
  await expect.poll(() => page.evaluate(() => document.querySelector("#preview").scrollLeft)).toBeGreaterThan(10000);
  const image = await screen(page);
  expect(pixelsNear(image, { x: image.left, y: image.top, width: image.width, height: image.height }, DARK_STRING)).toBeGreaterThan(50);
});

test("INV-86 (e) should keep the chunks colored for a key in a short line beside a long line (the long line has a block of its own), and for Search in the long line", async ({ page }) => {
  await page.goto("/");
  await drop(page, "mixed.json", `{\n"a": 1,\n"b": ${ONE_LINE.slice(0, 2000).replace(/,[^,]*$/, "")}}]\n}\n`);
  await openEditor(page);
  await installProbes(page);
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain('"item1"');
  const line = await caretAfter(page, '"a": 1');
  await page.evaluate((skipLine) => {
    window.__probe.watch({ skipLine });
    // Why: read before any frame, so only the handler's work counts
    window.addEventListener("input", () => (window.__coloredAtKey = window.__probe.coloredTexts("string")), { once: true });
  }, line);
  await page.keyboard.press("7");
  await expect.poll(() => page.evaluate(() => window.__coloredAtKey)).toContain('"item1"');
  await halfSecond(page);
  // Why: The probe has kept every bad key and frame, and stopping it gives the list once.
  expect((await probe(page, "stop")).bad).toEqual([]);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("item12");
  await expect(page.locator("#findCount")).toHaveText(/1 \/ \d+/);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("grsmd-find-current")?.size ?? 0)).toBe(1);
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain('"item1"');
});

test("INV-86 (c)(e) should underline a composition in a long line there, and give its text the string's color when it is committed", async ({ page }) => {
  await page.goto("/");
  await drop(page, "min.json", ONE_LINE);
  await openEditor(page);
  await installProbes(page);
  await caretAfter(page, '"name":"item3');
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain('"item3"');
  const compose = await syntheticComposition(page);
  await compose.start();
  await compose.update(KANA);
  await expect.poll(() => probe(page, "underlined")).toBe(KANA);
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain(`"item3${KANA}"`);
  await compose.commit(KANA);
  await expect.poll(() => probe(page, "underlined")).toBeNull();
  await expect.poll(() => probe(page, "coloredTexts", "string")).toContain(`"item3${KANA}"`);
});

/** Spec: INV-86. */
async function clockKeys(page) {
  await page.evaluate(() => {
    window.__keys = [];
    let key = null;
    let inExec = 0;
    let inside = 0;
    const exec = document.execCommand.bind(document);
    document.execCommand = (...args) => {
      const began = performance.now();
      inExec++;
      inside = 0;
      const result = exec(...args);
      inExec--;
      if (key) key.browser += performance.now() - began - inside;
      return result;
    };
    const span = (type) => {
      let began = 0;
      window.addEventListener(type, () => (began = performance.now()), { capture: true });
      window.addEventListener(type, () => {
        const took = performance.now() - began;
        if (!key) return;
        if (type !== "keydown" && inExec) inside += took;
        else key.handlers += took;
      });
    };
    for (const type of ["beforeinput", "input", "keydown"]) span(type);
    window.addEventListener(
      "keydown",
      () => {
        const mine = { at: performance.now(), handlers: 0, browser: 0 };
        key = mine;
        window.__keys.push(mine);
        requestAnimationFrame(() => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => (mine.frame = performance.now() - mine.at);
          channel.port2.postMessage(0);
        });
      },
      { capture: true },
    );
  });
}

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
// Why: about 3.5 times (Chromium) and 2 times (WebKit) the highest 95th percentile measured alone (spec 5.19.12)
const KEY_TO_FRAME_MS = { chromium: 50, webkit: 250 };

const CODE_LINE = "const value = 1234567890; // a line of a big file\n";
const LONG_URL_LINE = `const u = "https://example.com/${"a/b/".repeat(100)}";\n`;
const JSON_LINE = (i) => `{"id":${i},"name":"item${i}","tags":["a","b","c","d"],"size":{"w":${i},"h":${i}},"text":"${"word ".repeat(30)}","on":true,"off":false,"none":null},\n`;

for (const [label, name, text, needle] of [
  ["a one-line JSON of 30 KB", "min.json", ONE_LINE, '"name":"item565'],
  ["40 KB of lines, typed far from one long line", "url.js", `${CODE_LINE.repeat(400)}${LONG_URL_LINE}${CODE_LINE.repeat(400)}`, "const value = 12"],
  ["40 KB of lines, typed right above one long line", "near.js", `${CODE_LINE.repeat(400)}const near = 1;\n${LONG_URL_LINE}${CODE_LINE.repeat(400)}`, "const near = 1"],
  ["45 KB, 150 lines of 300 characters", "lines.json", Array.from({ length: 150 }, (_, i) => JSON_LINE(i)).join(""), '"id":0,'],
  ["40 KB of lines, typed right above a line of 3 KB of tokens", "nearjson.json", `${'"value": 12345,\n'.repeat(1200)}"near": 1,\n${ONE_LINE.slice(0, 3000)}\n${'"value": 12345,\n'.repeat(1200)}`, '"near": 1'],
]) {
  test(`INV-86 (performance), PRT-AJ19 step 8 should keep the app's work of a key at 4 ms (median) and its way to the frame within the limit, with a frame for every key, in ${label}, alone on the machine (npm run test:e2e:perf)`, async ({ page, browserName }) => {
    // Why: a loaded machine says nothing of these times, and the test holds a worker for seconds; tools/e2ePerf.mjs sets GRSMD_PERF=1
    test.skip(process.env.GRSMD_PERF !== "1", "the time of keys runs alone: npm run test:e2e:perf");
    test.setTimeout(60000);
    await page.goto("/");
    await drop(page, name, text);
    await openEditor(page);
    await pausePassed(page);
    await editor(page).evaluate((ta, needle) => {
      const at = ta.value.indexOf(needle) + needle.length;
      ta.setSelectionRange(at, at);
      ta.blur();
      ta.focus();
    }, needle);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await pausePassed(page);
    await clockKeys(page);
    const ranges = await page.evaluate(() => [...CSS.highlights].reduce((sum, [name, set]) => sum + (name.startsWith("grsmd-code-") ? set.size : 0), 0));
    const keys = ["a", "Enter", "Backspace", "b", "Enter", "Backspace"];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press(keys[i % keys.length]);
      await page.waitForTimeout(SETTLE_MS + 50); // Why: The work of the pause must not run into the time of the next key.
    }
    const seen = await page.evaluate(() => window.__keys.map((key) => ({ app: key.handlers - key.browser, frame: key.frame })));
    expect(seen).toHaveLength(18);
    const app = seen.map((key) => key.app);
    const frames = seen.map((key) => key.frame);
    expect(frames.every(Number.isFinite), `a frame after each key: ${frames}`).toBe(true);
    // Why: The first key can pay for work that no other key does, and a median hides it.
    const [firstApp, ...restApp] = app;
    const [firstFrame, ...restFrames] = frames;
    const shown = (first, rest) => `first key ${first.toFixed(1)}, the others ${median(rest).toFixed(1)} (slowest ${Math.max(...rest).toFixed(1)})`;
    console.log(`PRT-AJ19 ${browserName} ${label}, ${ranges} ranges, ms: the app: ${shown(firstApp, restApp)}; to the frame: ${shown(firstFrame, restFrames)}`);
    expect(median(restApp)).toBeLessThanOrEqual(4);
    expect(median(restFrames)).toBeLessThanOrEqual(KEY_TO_FRAME_MS[browserName]);
  });
}

function blockMiddle(image, background, minHeight = 12, minWidth = 5) {
  const mask = inkMask(image, background);
  const tall = new Uint8Array(image.width);
  for (let x = 0; x < image.width; x++) {
    let run = 0;
    for (let y = 0; y < image.height; y++) {
      run = mask[y * image.width + x] ? run + 1 : 0;
      if (run >= minHeight) tall[x] = 1;
    }
  }
  for (let x = 0; x + minWidth < image.width; x++) {
    if (!tall.subarray(x, x + minWidth).every(Boolean)) continue;
    let end = x;
    while (end + 1 < image.width && tall[end + 1]) end++;
    return (x + end) / 2;
  }
  return null;
}

async function driftAt(page, at, background, minHeight) {
  await editor(page).evaluate((ta, at) => {
    ta.blur();
    ta.setSelectionRange(at + 1, at + 1);
    ta.focus();
  }, at);
  await pausePassed(page);
  await probe(page, "centerOn", at);
  await probe(page, "centerOn", at); // Why: the first move may stop short at a zoom
  const layered = blockMiddle(await screen(page), background, minHeight);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.add("code-edit-plain"));
  const plain = blockMiddle(await screen(page), background, minHeight);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.remove("code-edit-plain"));
  expect(layered, `the mark at ${at} on the layer`).toEqual(expect.any(Number));
  expect(plain, `the mark at ${at} in the textarea`).toEqual(expect.any(Number));
  return layered - plain;
}

// Spec: INV-130.
// Summary: The function shall return how far the character shown stands from where the caret goes: the mark on the screen minus the textarea's selection box of the same character.
async function markOffCaret(page, at, background, minHeight) {
  const center = (await probe(page, "isPlain")) ? "centerOnPlain" : "centerOn";
  const select = (start) =>
    editor(page).evaluate((ta, [start, end]) => {
      ta.blur();
      ta.setSelectionRange(start, end);
      ta.focus({ preventScroll: true });
    }, [start, at + 1]);
  await select(at);
  await probe(page, center, at);
  await probe(page, "showSelectionOnly", true);
  // Why: the box is one character wide in whole px, so at a zoom of 0.67 (4.8 px) it is 4 or 5 px by its place
  const boxWidth = Math.min(5, Math.floor(await probe(page, "charWidth")));
  const box = blockMiddle(await screen(page), background, minHeight, boxWidth);
  await probe(page, "showSelectionOnly", false);
  await select(at + 1);
  const mark = blockMiddle(await screen(page), background, minHeight);
  expect(box, `the selection at ${at}`).toEqual(expect.any(Number));
  expect(mark, `the mark at ${at}`).toEqual(expect.any(Number));
  return mark - box;
}

const PLACES = [200, 500, 1000, 2000, 5000, 15000, 29000];
const marked = (text, places = PLACES) => places.reduce((line, at) => `${line.slice(0, at)}${FULL_BLOCK}${line.slice(at + 1)}`, text);

async function driftsOf(page, text, minHeight, places = PLACES) {
  await drop(page, "min.json", marked(text, places));
  await openEditor(page);
  await installProbes(page);
  const background = rgb(await probe(page, "background"));
  const drifts = {};
  for (const at of places) drifts[at] = await driftAt(page, at, background, minHeight);
  return { drifts, background };
}

// Spec: INV-130.
// Summary: The function shall open a one-line file, check that its colors are on or off as expected, and check that the characters shown stand at the caret's places.
async function expectCharactersAtCaret(page, browserName, label, text, isOff, places, minHeight, fileName = "min.json") {
  await drop(page, fileName, marked(text, places));
  await openEditor(page);
  await installProbes(page);
  const toasts = page.locator("#toastContainer .toast", { hasText: COLORS_OFF });
  await expect(toasts).toHaveCount(isOff && fileName.endsWith(".json") ? 1 : 0); // Spec: INV-130 (5) (7).
  await expect.poll(() => probe(page, "isPlain"), "the colors are off").toBe(isOff);
  const background = rgb(await probe(page, "background"));
  const offsets = {};
  for (const at of places) offsets[at] = await markOffCaret(page, at, background, minHeight);
  console.log(`INV-130 ${browserName} ${label}, colors ${isOff ? "off" : "on"}, the character shown minus the caret's place, px: ${JSON.stringify(offsets)}`);
  // Why: the colors may stand half a half-width character off, and a text with no colors stands at the caret
  const limit = isOff ? 1 : (await probe(page, "charWidth")) / 2 + 1;
  for (const at of places) expect(Math.abs(offsets[at]), `at ${at}`).toBeLessThanOrEqual(limit);
}

for (const [label, text] of [
  ["ASCII", ONE_LINE],
  ["tabs", ONE_LINE_TABS],
]) {
  test(`INV-86 (e), PRT-AJ19 step 9 should keep the colored layer over the textarea's text all along a one-line JSON of 30 KB (${label}), and after typing, Enter and Backspace`, async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.goto("/");
    const { drifts, background } = await driftsOf(page, text);
    console.log(`PRT-AJ19 ${browserName} ${label}, layer minus textarea, px, at a place in the line: ${JSON.stringify(drifts)}`);
    for (const at of PLACES) expect(Math.abs(drifts[at]), `at ${at}`).toBeLessThanOrEqual(1);
    await editor(page).evaluate((ta) => {
      ta.blur();
      ta.setSelectionRange(14995, 14995);
      ta.focus();
    });
    await page.keyboard.press("a");
    await page.keyboard.press("b");
    // Why: driftAt waits for the pause itself, and after it the text stands still.
    expect(Math.abs(await driftAt(page, 15002, background)), "after two keys").toBeLessThanOrEqual(1);
    await editor(page).evaluate((ta) => {
      ta.blur();
      ta.setSelectionRange(14997, 14997);
      ta.focus();
    });
    await page.keyboard.press("Enter");
    await pausePassed(page);
    await editor(page).evaluate((ta) => {
      ta.blur();
      ta.setSelectionRange(14998, 14998);
      ta.focus();
    });
    await page.keyboard.press("Backspace");
    // Why: driftAt waits for the pause itself, and after it the text stands still.
    expect(Math.abs(await driftAt(page, 15002, background)), "after Enter and Backspace").toBeLessThanOrEqual(1);
  });
}

const ONE_LINE_48K = (() => {
  let items = ITEMS;
  const of = (count) => `[${Array.from({ length: count }, (_, i) => `{"id":${i},"name":"item${i}"}`).join(",")}]`;
  while (of(items + 1).length <= 48 * 1024) items++;
  return of(items);
})();
const ONE_LINE_KANA_48K = ONE_LINE_KANA.repeat(2).slice(0, ONE_LINE_48K.length);
const PLACES_48K = [...PLACES, 40000, 48000];

// Spec: INV-130 (1) (2).
for (const [label, text, places, offIn] of [
  ["48 KB, half-width, the longest colored text", ONE_LINE_48K, PLACES_48K, []],
  ["35 KB with kana", ONE_LINE_KANA, PLACES, ["webkit"]],
  ["mostly kana", ONE_LINE_MOSTLY_KANA, PLACES, ["webkit"]],
]) {
  test(`INV-130, INV-86 (e), PRT-AJ19 step 9 should show the characters at the caret's places all along a one-line JSON of ${label}, with the colors off only where they stand off`, async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.goto("/");
    await expectCharactersAtCaret(page, browserName, label, text, offIn.includes(browserName), places);
  });
}

test("INV-86 (e), PRT-AJ19 step 9 should keep the layer over the textarea's text while keys go on, before the pause", async ({ page }) => {
  test.setTimeout(60000);
  // Why: Playwright's clock, paused before the keys: two screenshots can take over 200 ms in WebKit, and the pause's timer must not come
  await page.clock.install();
  await page.goto("/");
  await drop(page, "min.json", marked(ONE_LINE));
  await openEditor(page);
  await installProbes(page);
  const background = rgb(await probe(page, "background"));
  await pausePassed(page);
  await editor(page).evaluate((ta) => {
    ta.blur();
    ta.setSelectionRange(14990, 14990);
    ta.focus();
  });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  // Why: the block the pause would write again; it must still be in the layer after the screens
  await page.evaluate(() => (window.__chunkBefore = document.querySelector("#codeEditBody .code-edit-block")));
  await page.keyboard.press("a");
  await page.keyboard.press("b");
  await probe(page, "centerOn", 15002);
  const layered = blockMiddle(await screen(page), background);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.add("code-edit-plain"));
  const plain = blockMiddle(await screen(page), background);
  await page.evaluate(() => document.querySelector("#codeEditBody").classList.remove("code-edit-plain"));
  // Why: The clock stands before the pause, and this read proves that the two screens came before it.
  expect(await page.evaluate(() => window.__chunkBefore.isConnected), "read before the pause").toBe(true);
  expect(layered).toEqual(expect.any(Number));
  expect(plain).toEqual(expect.any(Number));
  expect(Math.abs(layered - plain)).toBeLessThanOrEqual(1);
  await page.clock.runFor(SETTLE_MS);
  await expect.poll(() => page.evaluate(() => window.__chunkBefore.isConnected), "the pause comes after it").toBe(false);
});

test("INV-86 (e), PRT-AJ19 step 9 should have no spacing before, and keep the end of the line over the textarea's text after the pause, when keys take a line over CONFIG.codeEdit.snapLineChars", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  const length = 2995;
  const at = length - 2;
  await drop(page, "min.json", `${ONE_LINE.slice(0, at)}${FULL_BLOCK}${ONE_LINE.slice(at + 1, length)}`);
  await openEditor(page);
  await installProbes(page);
  const background = rgb(await probe(page, "background"));
  await expect.poll(() => probe(page, "spacing")).toBe("normal");
  await editor(page).evaluate((ta) => {
    ta.blur();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.focus();
  });
  await page.keyboard.type("0123456789");
  await pausePassed(page);
  // Why: The pause has come, and after it the text stands still.
  expect(Math.abs(await driftAt(page, at, background))).toBeLessThanOrEqual(1);
});

for (const length of [2999, 3001]) {
  test(`INV-86 (e), PRT-AJ19 step 9 should keep the end of a line of ${length} characters over the textarea's text, by CONFIG.codeEdit.snapLineChars`, async ({ page }) => {
    await page.goto("/");
    const at = length - 2;
    await drop(page, "min.json", `${ONE_LINE.slice(0, at)}${FULL_BLOCK}${ONE_LINE.slice(at + 1, length)}`);
    await openEditor(page);
    await installProbes(page);
    const background = rgb(await probe(page, "background"));
    // Why: driftAt waits for the pause itself, and after it the text stands still.
    expect(Math.abs(await driftAt(page, at, background))).toBeLessThanOrEqual(1);
  });
}

for (const zoom of [0.67, 1.1, 1.125, 1.25, 1.5, 2]) {
  test(`INV-130, INV-86 (e), PRT-AJ19 step 9 should show the characters at the caret's places in a one-line JSON of 30 KB at CSS zoom ${zoom}, which lays the page out in Chromium as its zoom does`, async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.goto("/");
    await page.evaluate((zoom) => (document.documentElement.style.zoom = String(zoom)), zoom);
    const isOff = browserName === "webkit";
    await expectCharactersAtCaret(page, browserName, `zoom ${zoom}`, ONE_LINE, isOff, PLACES, Math.floor(12 * Math.min(1, zoom)));
  });
}

// Spec: INV-130 (7).
for (const [label, text, places, offIn] of [
  ["48 KB, half-width", ONE_LINE_48K, PLACES_48K, []],
  ["48 KB with kana", ONE_LINE_KANA_48K, PLACES_48K, ["webkit"]],
]) {
  test(`INV-130 (7) should show the characters at the caret's places all along a .txt of one line, ${label}, which has no colors, with no toast`, async ({ page, browserName }) => {
    test.setTimeout(60000);
    await page.goto("/");
    await expectCharactersAtCaret(page, browserName, `.txt, ${label}`, text, offIn.includes(browserName), places, undefined, "notes.txt");
  });
}

// Spec: INV-130 (6).
test("INV-130 (6) should put the Search's mark on its characters all along a very long line, with the colors on or off", async ({ page, browserName }) => {
  test.setTimeout(60000);
  const places = [1000, 15000, 29000];
  const word = (index) => `QQ${index}QQ`;
  const text = places.reduce((line, at, index) => `${line.slice(0, at)}${word(index)}${line.slice(at + 5)}`, ONE_LINE_KANA);
  await page.goto("/");
  await drop(page, "min.json", text);
  await openEditor(page);
  await installProbes(page);
  await expect.poll(() => probe(page, "isPlain")).toBe(browserName === "webkit");
  const background = rgb(await probe(page, "background"));
  const boxWidth = Math.floor((await probe(page, "charWidth")) * 5) - 2;
  await page.locator("#findBtn").click();
  for (const [index, at] of places.entries()) {
    await page.locator("#findInput").fill(word(index));
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get("grsmd-find-current") ?? [])].map(String))).toEqual([word(index)]);
    await probe(page, (await probe(page, "isPlain")) ? "centerOnPlain" : "centerOn", at);
    const mark = blockMiddle(await screen(page), background, 12, boxWidth);
    await editor(page).evaluate((ta, at) => {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(at, at + 5);
    }, at);
    await probe(page, "showSelectionOnly", true);
    const box = blockMiddle(await screen(page), background, 12, boxWidth);
    await probe(page, "showSelectionOnly", false);
    expect(mark, `the mark at ${at}`).toEqual(expect.any(Number));
    expect(box, `the selection at ${at}`).toEqual(expect.any(Number));
    expect(Math.abs(mark - box), `the mark at ${at}`).toBeLessThanOrEqual(1);
  }
});

// Summary: The function shall tell the current match's color, in the light and the dark theme (style.css).
const isSearchMark = (red, green, blue) => [[255, 166, 87], [189, 86, 29]].some((color) => [red, green, blue].every((value, channel) => Math.abs(value - color[channel]) < 12));
// Why: WebKit mixes the red of showSelectionOnly with the background, and Chromium's smoothed line numbers have faint reddish edges, so only a strong red counts.
const isSelection = (red, green, blue) => red > 200 && green < 60 && blue < 60;

// Summary: The function shall return the box around every pixel that isInside takes, or null.
function boxOf({ width, height, pixels }, isInside) {
  const box = { left: width, right: 0, top: height, bottom: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (!isInside(pixels[at], pixels[at + 1], pixels[at + 2])) continue;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x + 1);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y + 1);
    }
  }
  return box.right > 0 ? box : null;
}

const MANY_LINES = Array.from({ length: 30000 }, (_, i) => `x${i} = 1;`);
// Why: At the CSS zoom of 1.5 below, the view reaches under the edge of the window, and the last 10 lines stay there however far one scrolls.
const FAR_LINES = [100, 15000, 29950];
const FAR_PLACES = [1000, 30000, 60000, 95000];
const FIND = (index) => `QQ${index}QQ`;

// Spec: INV-80 (5), INV-86 (2).
for (const [label, text, places] of [
  ["100 KB in one line with kana", FAR_PLACES.reduce((line, at, index) => `${line.slice(0, at)}${FIND(index)}${line.slice(at + 5)}`, ONE_LINE_KANA.repeat(4).slice(0, 100000)), FAR_PLACES],
  ["30,000 lines", MANY_LINES.map((line, i) => (FAR_LINES.includes(i) ? `\t${FIND(FAR_LINES.indexOf(i))} = 1;` : line)).join("\n"), FAR_LINES],
]) {
  test(`INV-80 (5), INV-86 (2) should mark the current match of Search on its characters in a text over 48 KB, ${label}, at a new zoom too, keep only that match in the layer, and take the mark away at a key`, async ({ page }) => {
    test.setTimeout(90000);
    await page.goto("/");
    await drop(page, "big.js", text);
    await openEditor(page);
    await installProbes(page);
    await expect.poll(() => probe(page, "isPlain")).toBe(true);
    await page.locator("#findBtn").click();
    const expectMarkOnSelection = async (index, at) => {
      // Why: a textarea with the focus paints its selection over the mark; while one searches, the focus is in the panel
      await page.locator("#findInput").evaluate((input) => input.focus({ preventScroll: true }));
      if (!text.includes("\n")) await probe(page, "centerOnPlain", at);
      await expect.poll(async () => boxOf(await screen(page), isSearchMark), `the mark of match ${index} is on the screen`).not.toBeNull();
      const mark = boxOf(await screen(page), isSearchMark);
      await editor(page).evaluate((ta, at) => {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(at, at + 5);
      }, at);
      await probe(page, "showSelectionOnly", true);
      const box = boxOf(await screen(page), isSelection);
      await probe(page, "showSelectionOnly", false);
      expect(box, `the selection of match ${index}`).not.toBeNull();
      // Why: A mark cut by the edge of the screen would pass the lines below by a rim of it.
      expect(mark.bottom - mark.top, `the height of the mark of match ${index}`).toBeGreaterThan(12);
      expect([Math.abs(mark.left - box.left) <= 2, Math.abs(mark.right - box.right) <= 2, mark.top >= box.top - 1, mark.bottom <= box.bottom + 1], `match ${index}: ${JSON.stringify({ mark, box })}`).toEqual([true, true, true, true]);
    };
    for (const index of places.keys()) {
      await page.locator("#findInput").fill(FIND(index));
      await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get("grsmd-find-current") ?? [])].map(String))).toEqual([FIND(index)]);
      await expectMarkOnSelection(index, text.indexOf(FIND(index)));
    }
    // Why: a zoom lays the lines out anew, and no key or pause comes after it (INV-130 (4))
    await page.evaluate(async (settleMs) => {
      document.documentElement.style.zoom = "1.5";
      window.dispatchEvent(new Event("resize"));
      await new Promise((done) => setTimeout(done, settleMs));
      const match = [...CSS.highlights.get("grsmd-find-current")][0];
      const preview = document.querySelector("#preview");
      for (let i = 0; i < 5; i++) preview.scrollTop += (match.getBoundingClientRect().top - 300) / 1.5;
    }, SETTLE_MS);
    await expectMarkOnSelection(places.length - 1, text.indexOf(FIND(places.length - 1)));
    // Why: The text of every other match is the defect at any moment, and a later read could miss it.
    expect(await page.evaluate(() => document.querySelector(".code-edit-layer").textContent.length)).toBeLessThan(100);
    await editor(page).press("ArrowRight");
    await page.keyboard.press("y");
    // Why: The key itself takes the mark away, and a later read would hide a mark that goes only at the pause.
    expect(boxOf(await screen(page), isSearchMark)).toBeNull();
  });
}

test("INV-130 (3)(4)(5) should turn the colors off at the pause after a paste makes a long line stand off, and on when it is gone, keep the caret, the selection, the Undo and the view's place, and show one toast a file", async ({ page, browserName }) => {
  test.skip(browserName !== "webkit", "the colors stand off in WebKit only");
  test.setTimeout(60000);
  await page.goto("/");
  await drop(page, "min.json", JSON_TEXT);
  await openEditor(page);
  await installProbes(page);
  await page.evaluate((text) => {
    window.offToasts = 0;
    new MutationObserver((records) => {
      for (const { addedNodes } of records) for (const node of addedNodes) if (node.textContent === text) window.offToasts++;
    }).observe(document.getElementById("toastContainer"), { childList: true });
  }, COLORS_OFF);
  const standsOff = ONE_LINE_KANA;
  const state = () => editor(page).evaluate((ta) => ({ value: ta.value, start: ta.selectionStart, end: ta.selectionEnd, focused: document.activeElement === ta }));
  await editor(page).evaluate((ta) => ta.setSelectionRange(0, 0));
  await editor(page).evaluate((ta, text) => document.execCommand("insertText", false, text), standsOff);
  await expect.poll(() => probe(page, "isPlain")).toBe(true);
  // Why: The colors have just gone, and that must not move the caret even for a moment.
  expect(await state()).toEqual({ value: standsOff + JSON_TEXT, start: standsOff.length, end: standsOff.length, focused: true });
  await page.keyboard.type("1"); // Why: the first key brings the caret into view, so the place is read after it
  await pausePassed(page);
  const left = await page.evaluate(() => document.querySelector("#preview").scrollLeft);
  expect(left).toBeGreaterThan(1000);
  await page.keyboard.type("2");
  await pausePassed(page);
  // Why: The pause has come, and a view that comes back to its place later would show only here.
  expect(Math.abs((await page.evaluate(() => document.querySelector("#preview").scrollLeft)) - left), "the view's place sideways").toBeLessThan(40);
  const k = await page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
  for (let i = 0; i < 4 && (await state()).value !== JSON_TEXT; i++) await page.keyboard.press(`${k}+z`);
  await expect.poll(() => probe(page, "isPlain")).toBe(false);
  await expect(editor(page)).toHaveValue(JSON_TEXT);
  await expectTextInPlace(page);
  for (let i = 0; i < 2; i++) await page.keyboard.press(`${k}+Shift+z`);
  await expect.poll(() => probe(page, "isPlain")).toBe(true);
  // Why: The observer counts each toast of the file, and the colors have gone off for the second time by now.
  expect(await page.evaluate(() => window.offToasts)).toBe(1);
});

test.describe("INV-86 (e), a touch screen (any-pointer: coarse): the body scrolls, not #preview", () => {
  test.use({ hasTouch: true, viewport: { width: 1194, height: 834 } });

  test("should color the end of a long line when the page is scrolled there", async ({ page }) => {
    await page.goto("/");
    await expect.poll(() => page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);
    await drop(page, "min.json", ONE_LINE);
    await openEditor(page);
    await installProbes(page);
    await expect(page.locator("#preview")).toHaveCSS("overflow-x", "visible");
    await page.evaluate(() => window.__probe.watch());
    await page.evaluate(() => window.scrollTo(document.documentElement.scrollWidth, 0));
    await expect.poll(() => probe(page, "coloredTexts", "string")).toContain(`"item${ITEMS - 1}"`);
    await page.waitForTimeout(200); // Why: The probe reads the frames after the scroll, and an uncolored one would come within these.
    expect((await probe(page, "stop")).bad).toEqual([]);
    // Why: The scroll that colors the new place gives up the old one, and a later read could miss ranges that stay too long.
    expect(await probe(page, "coloredTexts", "string")).not.toContain('"item0"');
    const image = await screen(page);
    expect(pixelsNear(image, { x: image.left, y: image.top, width: image.width, height: image.height }, DARK_STRING)).toBeGreaterThan(50);
  });
});

test.describe("INV-86, PRT-AJ19 step 9, the iPad's screen and touch (WebKit, emulated)", () => {
  // Why: portrait lays the page out wider than the screen and shrinks it, and a tap misses
  const { defaultBrowserType: _ignored, ...iPad } = devices["iPad Pro 11 landscape"];
  test.use(iPad);

  test("should keep the layer shown and in place, and the other lines the same, for [Edit] by a tap and a key after each half second", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "the emulation stands for Safari on an iPad");
    await page.goto("/");
    await drop(page, "sample.js", JS_TEXT);
    await page.locator("#editBtn").tap();
    await expect(editor(page)).toBeFocused();
    await installProbes(page);
    const line = await caretAfter(page, "const sum = a + b;");
    const base = await screen(page);
    await page.evaluate((skipLine) => window.__probe.watch({ skipLine }), line);
    for (const key of ["l", "e", "t"]) {
      await page.keyboard.press(key);
      expect(changedPixels(base, await screen(page), await probe(page, "rectOf", "const sum"))).toBe(0);
      await halfSecond(page);
    }
    expectCleanWatch(await probe(page, "stop"), 3);
    await expectTextInPlace(page);
  });
});
