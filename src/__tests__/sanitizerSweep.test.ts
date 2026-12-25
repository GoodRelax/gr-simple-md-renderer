import { describe, expect, it } from "vitest";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { Marked } from "marked";

// Spec: INV-01, INV-19, CON-12.
// Why: A later DOMPurify can let through an element or an attribute that is new to it, so the test goes through the names and shows what is left of an address.

const HOST = "leak.example";
const SVG = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://${HOST}/i"</style><filter id="f"/></svg>`);

const HTML_NAMES =
  "a abbr acronym address applet area article aside audio b base bdi bdo bgsound big blink blockquote body br button canvas center cite code command content data datalist dd del details dfn dialog dir div dl dt element em embed fencedframe fieldset figcaption figure font footer form frame frameset h1 h6 head header hgroup hr html i iframe img input ins kbd label legend li link listing main map mark marquee menu menuitem meta meter model nav nobr noembed noframes noscript object ol optgroup option output p param picture plaintext portal pre progress q rp rt ruby s samp script search section select selectedcontent shadow slot small source spacer span strike strong style sub summary sup template textarea time title track tt u ul var video wbr webview x-custom xmp";
const TABLE_NAMES = "caption colgroup col tbody thead tfoot tr td th table";
const SVG_NAMES =
  "a altGlyph altGlyphDef animate animateColor animateMotion animateTransform audio circle clipPath color-profile cursor defs desc discard ellipse feBlend feColorMatrix feComposite feDropShadow feFlood feFuncA feImage feMerge feMergeNode feTile feTurbulence filter font font-face font-face-src font-face-uri foreignObject g glyph glyphRef hatch iframe image line linearGradient link marker mask mesh metadata mpath path pattern polygon radialGradient rect script set solidColor stop style svg switch symbol text textPath title tref tspan use video view";
const MATH_NAMES = "annotation annotation-xml maction math menclose merror mfrac mglyph mi mo mn mpadded mrow ms mspace mstyle msub mtable mtr mtd mtext munder none semantics img image";

const URL_ATTRIBUTES =
  "src srcset href xlink:href poster background data action formaction ping cite longdesc lowsrc dynsrc icon manifest profile classid codebase archive code usemap imagesrcset object from to values by style-src altimg mathbackground attributionsrc cdgroupurls definitionURL glyphRef content url itemid srcdoc xml:base pluginspage";
const CSS_ATTRIBUTES =
  "fill stroke filter mask clip-path marker marker-start marker-mid marker-end cursor color-profile mask-image background-image list-style-image border-image stop-color flood-color lighting-color color d transform path font-family offset-path shape-outside clip bgcolor";

const VOIDS = new Set("area base bgsound br col embed frame hr img input link meta param source track wbr".split(" "));

/** Summary: The function shall return an element with every attribute, where the parser of HTML leaves it in. */
function wrapped(family: string, name: string, attributes: string): string {
  const element = VOIDS.has(name) && family === "html" ? `<${name} ${attributes}>` : `<${name} ${attributes}>x</${name}>`;
  if (family === "svg") return `<svg>${element}</svg>`;
  if (family === "math") return `<math>${element}</math>`;
  if (name === "td" || name === "th") return `<table><tr>${element}</tr></table>`;
  if (family === "table" && name !== "table") return `<table>${element}</table>`;
  if (name === "source" || name === "track") return `<video>${element}</video><picture>${element}<img></picture>`;
  return `<div>${element}</div>`;
}

const ELEMENTS = Object.entries({ html: HTML_NAMES, table: TABLE_NAMES, svg: SVG_NAMES, math: MATH_NAMES }).flatMap(([family, names]) => names.split(" ").map((name) => [family, name]));

// Why: The browser goes nowhere for these: a link and a form wait for the user, and the others hold no address for it (a color, a path, a name).
const HARMLESS = "action bgcolor by cite clip color color-profile d flood-color font-family glyphref lighting-color mathbackground path stop-color transform usemap values".split(" ");
// Why: The two hold an address that waits for the consent (INV-19).
const HELD = ["data-external-src", "data-external-srcset"];
// Why: Each of these can fetch by standing in the page, whatever its attributes are.
const FETCHERS = "applet base embed fencedframe font-face-uri frame iframe link meta object param portal script style webview".split(" ");
const PICTURES = ["audio", "img", "source", "svg:image", "track", "video"];

const ADDRESSES: [label: string, value: string][] = [
  ["an address of another host", `https://${HOST}/x`],
  ["an address without a scheme", `//${HOST}/x`],
  ["an address after white space", `&#10; https://${HOST}/x`],
];

/** Summary: The function shall clean every element with every attribute of this value as a document's, and return the names of the elements that are left, and those that hold the value by attribute. */
function sweep(value: string): { elements: Set<string>; holders: Map<string, Set<string>> } {
  const { sanitizer } = new MarkdownRenderer(document.createElement("div"), new MarkedParser(new Marked()), new HljsColorizer(), new DompurifyDocumentSanitizer());
  const attributes = [
    ...URL_ATTRIBUTES.split(" ").map((name) => `${name}="${value}"`),
    ...CSS_ATTRIBUTES.split(" ").map((name) => `${name}="url(${value})"`),
    `style="background:url(${value})"`,
  ].join(" ");
  const elements = new Set<string>();
  const holders = new Map<string, Set<string>>();
  for (const [family, name] of ELEMENTS) {
    // Why: A template runs nothing and asks for nothing.
    const template = document.createElement("template");
    template.innerHTML = sanitizer.sanitize(wrapped(family, name, attributes));
    for (const element of template.content.querySelectorAll("*")) {
      const shown = `${element.namespaceURI?.endsWith("svg") ? "svg:" : ""}${element.localName}`;
      elements.add(shown);
      for (const attribute of element.attributes) {
        if (!attribute.value.includes(HOST)) continue;
        const key = attribute.name.toLowerCase();
        holders.set(key, (holders.get(key) ?? new Set()).add(shown));
      }
    }
  }
  return { elements, holders };
}

/** Summary: The function shall return the elements that hold the value in an attribute, sorted. */
const holdersOf = (holders: Map<string, Set<string>>, attribute: string) => [...(holders.get(attribute) ?? [])].sort();

describe("AT-EIG-09 every element and attribute of a document (INV-19, CON-12)", () => {
  it.each(ADDRESSES)("(a) should leave %s only in links and where nothing fetches it", (_label, value) => {
    const { elements, holders } = sweep(value);
    expect(elements.size).toBeGreaterThan(150);
    expect(FETCHERS.filter((name) => elements.has(name) || elements.has(`svg:${name}`))).toEqual([]);
    expect([...holders.keys()].filter((name) => !HARMLESS.includes(name)).sort()).toEqual([...HELD, "href", "xlink:href"].sort());
    for (const name of HELD) expect(holdersOf(holders, name)).toEqual(["img"]);
    for (const name of ["href", "xlink:href"]) expect(holdersOf(holders, name).filter((holder) => holder.startsWith("svg:"))).toEqual(["svg:a"]);
  });

  it("(b) should leave a data: SVG only in pictures and media", () => {
    const { holders } = sweep(`${SVG}#f`);
    expect([...holders.keys()].filter((name) => !HARMLESS.includes(name)).sort()).toEqual(["href", "src", "xlink:href"]);
    for (const name of ["href", "src", "xlink:href"]) expect(holdersOf(holders, name)).toEqual(PICTURES);
  });
});
