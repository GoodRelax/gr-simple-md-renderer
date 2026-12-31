// Spec: 5.13, 5.16.7.
import { marked } from "marked";
import { useLongTextRules } from "../longTextRules.ts";
import { createNestingLimiter } from "../nestingLimit.ts";
import { normalizeLineEndings } from "../textTransforms.ts";
import type { Marked, Token, TokensList } from "marked";
import type { LinkDefinitions } from "../documentTokens.ts";
import type { LazyMath } from "../lazyMath.ts";
import type { MarkdownParserPort } from "../libraryPorts.ts";
import type { NestingLimits } from "../nestingLimit.ts";

// Why: Only these members are used, so a Marked instance serves as well as the module's own marked function.
type MarkedApi = Pick<Marked, "Lexer" | "Parser" | "defaults" | "parse" | "parser" | "walkTokens">;

/** Summary: The class shall read Markdown with marked and return tokens and HTML that is not sanitized yet. */
export default class MarkedParser implements MarkdownParserPort {
  declare _marked: MarkedApi;

  /**
   * @param library - marked, set up already
   * @purity non-pure
   */
  constructor(library: MarkedApi) {
    this._marked = library;
  }

  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  lexBlocks(src: string): TokensList {
    const lexer = new this._marked.Lexer(this._marked.defaults);
    lexer.blockTokens(normalizeLineEndings(src), lexer.tokens);
    return lexer.tokens;
  }

  /** Spec: INV-147. @purity semi-pure-immutable */
  lexFull(src: string): TokensList {
    return new this._marked.Lexer(this._marked.defaults).lex(src);
  }

  /** @purity semi-pure-immutable */
  lexInline(src: string, links?: LinkDefinitions): Token[] {
    return this._lexerWith(links).inlineTokens(src);
  }

  /** @purity semi-pure-immutable */
  walkTokens(tokens: Token[], fn: (token: Token) => void) {
    this._marked.walkTokens(tokens, fn);
  }

  /** @purity semi-pure-immutable */
  documentHtml(src: string): string {
    return this._marked.parse(src) as string;
  }

  /** @purity semi-pure-immutable */
  blockHtml(raw: string, links?: LinkDefinitions): string {
    const tokens = this._lexerWith(links).lex(raw);
    this._runTokenHook(tokens);
    return this._marked.parser(tokens);
  }

  /** @purity semi-pure-immutable */
  inlineHtml(src: string, links?: LinkDefinitions): string {
    const tokens = this._lexerWith(links).inlineTokens(src);
    this._runTokenHook(tokens);
    return new this._marked.Parser(this._marked.defaults).parseInline(tokens);
  }

  /** @purity semi-pure-immutable */
  _lexerWith(links?: LinkDefinitions) {
    const lexer = new this._marked.Lexer(this._marked.defaults);
    Object.assign(lexer.tokens.links, links || {});
    return lexer;
  }

  /**
   * Why: marked.parse calls the walkTokens of the extensions by itself, but a lexer and a parser used apart do not.
   * @purity semi-pure-immutable
   */
  _runTokenHook(tokens: Token[]) {
    const walk = this._marked.defaults?.walkTokens;
    if (typeof walk === "function") this._marked.walkTokens(tokens, walk);
  }

  // Section: non-pure

  /**
   * Spec: INV-122, INV-123, INV-136.
   * Summary: The method shall set marked up as the product reads a document: with math, very long texts and the nesting limit.
   * Why: The three calls keep the order that main.ts had, and another order gives the same result, so marked asks for none.
   * @purity non-pure
   */
  static create(math: LazyMath, limits: NestingLimits): MarkedParser {
    marked.use(math.extension);
    useLongTextRules();
    marked.use(createNestingLimiter(limits));
    return new MarkedParser(marked);
  }
}
