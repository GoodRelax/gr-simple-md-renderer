// Spec: INV-147, FS-42.
// Summary: The tests shall check which link and image targets count and how they are reported.

import { describe, expect, it, vi } from "vitest";
import markedKatex from "marked-katex-extension";
import MarkedParser from "../js/classes/MarkedParser.ts";
import TellFullPathLinks from "../js/classes/TellFullPathLinks.ts";
import { CONFIG } from "../js/config.ts";
import { findFullPathLinks } from "../js/fullPathLinks.ts";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";

const parser = MarkedParser.create(lazyMath(markedKatex, KATEX_OPTIONS), CONFIG.nesting);
const find = (body: string) => findFullPathLinks(parser.lexFull(body));

describe("AT-FPL full-path targets", () => {
  it.each([
    String.raw`C:\work\a.png`,
    "d:/work/a.png",
    "file:///C:/work/a.png",
    String.raw`file:///c:\Users\Alice\document.md`,
    String.raw`\\server\share\a.png`,
    "/Users/name/a.png",
    "/home/name/a.png",
  ])("AT-FPL-101 should count %s in both a link and an image", (path) => {
    expect(find(`[link](${path}) ![image](${path})`)).toEqual({ count: 2, path });
  });

  it.each(["https://site/a.png", "mailto:me@site.test", "#anchor", "img/a.png", "../a.png", "/a.png"])(
    "AT-FPL-102 should leave %s out of the count",
    (path) => {
      expect(find(`[link](${path}) ![image](${path})`)).toBeNull();
    },
  );

  it("AT-FPL-103 should leave code blocks and code spans out of the count", () => {
    const link = String.raw`[link](C:\work\a.png)`;
    const image = String.raw`![image](C:\work\a.png)`;
    const code = ["```md", link, "```", "", `    ${image}`, "", `Before \`${link}\` after`].join("\n");
    expect(find(code)).toBeNull();
  });

  it("AT-FPL-104 should count reference uses and HTML attributes in source order", () => {
    const share = String.raw`\\server\share\my picture.png`;
    const body = [
      '<span title="<img src=C:/fake.png>">text</span>',
      "",
      "![photo][from-share] [from-share] <A HREF='C:/docs/readme.md'>read me</A>",
      "",
      "<!-- <img src=C:/fake.png> -->",
      "",
      "<div>",
      '<IMG alt="photo" SRC=/home/name/p.png>',
      "</div>",
      "",
      `[from-share]: <${share}> "Photo"`,
      "[unused]: C:/unused.png",
    ].join("\n");
    expect(find(body)).toEqual({ count: 4, path: share });
  });

  it("AT-FPL-105 should keep the spelling of a target with spaces and visit nested links and table cells", () => {
    const path = String.raw`c:\my folder\photo.png`;
    const body = [
      `> [![photo](<${path}> "Photo")](C:/outer.md)`,
      "",
      "| link |",
      "| --- |",
      "| [third](/Users/name/a.md) |",
    ].join("\n");
    expect(find(body)).toEqual({ count: 3, path });
  });

  it("AT-FPL-106 should count a blockquote image before the link in the next paragraph", () => {
    const path = "C:/Users/Alice/photo.png";
    expect(find(`> ![photo](${path})\n\n[other](/home/bob/other.md)`)).toEqual({ count: 2, path });
  });

  it("AT-FPL-107 should report a full path even when the document reaches the list nesting limit", () => {
    const path = "/home/alice/notes.md";
    const body = `[notes](${path})\n\n${"- ".repeat(5000)}x`;
    const notice = new TellFullPathLinks((text) => parser.lexFull(text));
    expect(notice.makeNoticeOfSave(1, body)).toEqual({ documentId: 1, count: 1, path });
  });

  it("AT-FPL-108 should carry raw-text state across inline HTML tokens and resume after the closing tag", () => {
    const example = 'Example: <textarea><img src="C:/Users/Alice/example.png"></textarea>';
    expect(find(example)).toBeNull();
    const path = "/home/alice/visible.png";
    expect(find(`${example} <img src="${path}">`)).toEqual({ count: 1, path });
  });

  it("AT-FPL-109 should keep the heading shortcut for table-like lines after a list", () => {
    const body = `- a\n${"a|b\n-|-\n".repeat(12500)}`;
    const start = performance.now();
    expect(find(body)).toBeNull();
    expect(performance.now() - start).toBeLessThan(4000);
  }, 30000);

  it("AT-FPL-110 should preserve escaped destinations and use the first reference definition", () => {
    const image = String.raw`![photo\]](/home/alice/a\(b\).png "Photo")`;
    expect(find(image)).toEqual({ count: 1, path: String.raw`/home/alice/a\(b\).png` });

    const path = String.raw`\\server\share\notes.md`;
    const body = `[text][ NOTES ] [notes][]\n\n[ notes ]: ${path}\n[ notes ]: C:/other.md\n[notes]: ${path}`;
    const renderedLinks = parser.documentHtml(body).match(/<a href=/g)?.length ?? 0;
    expect(find(body)).toEqual({ count: renderedLinks, path });

    const definitions = `[project   notes]: ${path}\n[project notes]: C:/other.md`;
    expect(find(`${definitions}\n\n[text][PROJECT NOTES] and [project notes][]`)).toEqual({ count: 2, path });
  });

  it.each(["textarea", "script", "style", "title"])(
    "AT-FPL-116 should skip Markdown links inside inline %s and count links after it",
    (tag) => {
      const hidden = `Before <${tag}>[hidden](C:/hidden.md)</${tag}>`;
      const path = "/home/alice/visible.md";
      expect(find(hidden)).toBeNull();
      expect(find(`${hidden} [visible](${path})`)).toEqual({ count: 1, path });
    },
  );

  it("AT-FPL-117 should match the rendered table destination and keep its path backslashes", () => {
    const written = String.raw`C:\work\q\\\|notes.md`;
    const path = String.raw`C:\work\q\|notes.md`;
    const body = ["| Link |", "| --- |", `| [notes](${written}) |`].join("\n");
    const rendered = document.createElement("template");
    rendered.innerHTML = parser.documentHtml(body);
    const href = rendered.content.querySelector("a")?.getAttribute("href");
    expect(decodeURIComponent(href ?? "")).toBe(path);
    expect(find(body)).toEqual({ count: 1, path });
  });

  it("AT-FPL-120 (CON-03) should identify the document when counting its full-path links fails", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const notice = new TellFullPathLinks(() => { throw new TypeError("private text"); });
      expect(notice.makeNoticeOfSave(17, "[notes](C:/private.md)")).toBeNull();
      expect(logged.mock.calls).toEqual([["Counting the full-path links of document 17 failed:", "TypeError"]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("AT-FPL-118 should keep the start and file name in an example of at most 80 characters", () => {
    const notice = new TellFullPathLinks((text) => parser.lexFull(text));
    const exact = `C:/${"x".repeat(77)}`;
    const directory = `C:/${"a".repeat(100)}/`;
    const longName = `${"b".repeat(100)}.md`;
    expect(notice.makeNoticeOfSave(1, `[exact](${exact})`)).toEqual({ documentId: 1, count: 1, path: exact });
    expect(notice.makeNoticeOfSave(2, `[notes](${directory}notes.md)`)).toEqual({
      documentId: 2,
      count: 1,
      path: `C:/${"a".repeat(68)}\u2026notes.md`,
    });
    expect(notice.makeNoticeOfSave(3, `[long](${directory}${longName})`)).toEqual({
      documentId: 3,
      count: 1,
      path: `C\u2026${"b".repeat(75)}.md`,
    });
  });
});
