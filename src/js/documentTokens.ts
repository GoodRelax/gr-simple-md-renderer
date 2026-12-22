// Spec: 3.2, 5.16.7.
// Summary: The module shall hold the shapes of the Markdown tokens as the inner layers read them, types only.
// Why: The inner layers read a few fields of the lexer's tokens, so they name those here and know no library; documentTokens.test.ts holds the shapes against what marked gives.

/**
 * Summary: The type shall hold one token of a text, a block or an inline part, where raw is the source it covers.
 * Why: The fields after raw depend on the kind of token (type), and a kind that the inner layers do not know has type and raw only.
 */
export type DocumentToken = {
  type: string;
  raw: string;
  text?: string;
  /** Summary: The field shall hold the tokens inside a paragraph, a quote, a list item or a format. */
  tokens?: DocumentToken[];
  /** Summary: The field shall hold the items of a list. */
  items?: DocumentToken[];
  /** Summary: The field shall hold the cells of the first row of a table. */
  header?: CellToken[];
  /** Summary: The field shall hold the rows of a table after the first one. */
  rows?: CellToken[][];
  /** Summary: The field shall hold the target of a link. */
  href?: string;
  title?: string | null;
};

export type CellToken = { tokens: DocumentToken[] };

/** Summary: The type shall hold a link in a text. */
export type LinkToken = DocumentToken & { href: string; text: string; tokens: DocumentToken[] };

/** Summary: The type shall map the label of a reference link to its definition. */
export type LinkDefinitions = Record<string, { href: string; title?: string | null }>;

/** Summary: The type shall hold the tokens of a whole text with the link definitions found in it. */
export type DocumentTokens = DocumentToken[] & { links: LinkDefinitions };
