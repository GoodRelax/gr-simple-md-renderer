// Summary: Fold and unfold shall work one level at a time and rewrite the text, and the root pair is never folded (NE-10, NE-21, NE-22).

/**
 * @purity pure
 * @param {string} text
 * @param {number} i - the index of the opening quote
 * @returns {number}
 */
function stringEnd(text, i) {
  for (let j = i + 1; j < text.length; j++) {
    const c = text[j];
    if (c === "\\") j++;
    else if (c === '"') return j;
  }
  return text.length;
}

/**
 * Summary: The function shall return the bracket pairs in the order they close, skipping strings, with depth 0 for the root value's pair.
 * @purity pure
 * @param {string} text - LF text
 * @returns {{open: number, close: number, openLine: number, closeLine: number, depth: number}[]}
 */
function bracketPairs(text) {
  const pairs = [];
  /** @type {{open: number, openLine: number, depth: number}[]} */
  const stack = [];
  let line = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') i = stringEnd(text, i);
    else if (c === "\n") line++;
    else if (c === "{" || c === "[") stack.push({ open: i, openLine: line, depth: stack.length });
    else if ((c === "}" || c === "]") && stack.length > 0) {
      const p = /** @type {{open: number, openLine: number, depth: number}} */ (stack.pop());
      pairs.push({ open: p.open, close: i, openLine: p.openLine, closeLine: line, depth: p.depth });
    }
  }
  return pairs;
}

/**
 * @purity pure
 * @param {string} text
 * @returns {boolean}
 */
function isValidJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Summary: The function shall trim the lines of a member, drop the empty ones and join the rest with one space, leaving text within a line as it is.
 * @purity pure
 * @param {string} member - trimmed
 * @returns {string}
 */
function oneLineMember(member) {
  if (!member.includes("\n")) return member;
  return member
    .split("\n")
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "")
    .join(" ");
}

/**
 * Summary: The function shall put each pair of the greatest depth >= 1 (never the root) whose brackets are on different lines on one line, as the open bracket, a space, the members joined with ", ", a space and the close bracket, and leave everything outside those pairs as it is.
 * @purity pure
 * @param {string} text - LF text
 * @returns {{text: string, changed: boolean, error?: undefined}|{error: "invalid", text?: undefined, changed?: undefined}}
 */
export function foldJsonOnce(text) {
  if (!isValidJson(text)) return { error: "invalid" };
  const spread = bracketPairs(text).filter((p) => p.depth >= 1 && p.openLine !== p.closeLine);
  if (spread.length === 0) return { text, changed: false };
  let deepest = 0;
  for (const p of spread) if (p.depth > deepest) deepest = p.depth;
  // Why: Pairs of one depth never nest, so they do not overlap.
  const chosen = spread.filter((p) => p.depth === deepest).sort((a, b) => a.open - b.open);

  const parts = [];
  let from = 0;
  for (const p of chosen) {
    parts.push(text.slice(from, p.open + 1), " ");
    if (!isEmptyPair(text, p.open, p.close)) {
      parts.push(pairMembers(text, p.open, p.close).map(oneLineMember).join(", "), " ");
    }
    parts.push(text[p.close]);
    from = p.close + 1;
  }
  parts.push(text.slice(from));
  return { text: parts.join(""), changed: true };
}

/**
 * Summary: The function shall return the members between the brackets of a non-empty pair, split at commas outside nested pairs and strings, each trimmed.
 * @purity pure
 * @param {string} text
 * @param {number} open - the index of the open bracket
 * @param {number} close - the index of the close bracket
 * @returns {string[]}
 */
function pairMembers(text, open, close) {
  const members = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = text[i];
    if (c === '"') i = stringEnd(text, i);
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      members.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  members.push(text.slice(from, close).trim());
  return members;
}

/**
 * @purity pure
 * @param {string} text
 * @param {number} open
 * @param {number} close
 * @returns {boolean}
 */
function isEmptyPair(text, open, close) {
  let i = open + 1;
  while (i < close && " \t\n\r".includes(text[i])) i++;
  return i === close;
}

/**
 * @purity pure
 * @param {string} text
 * @param {number} offset
 * @returns {string}
 */
function lineIndentAt(text, offset) {
  const start = offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  let i = start;
  while (text[i] === " " || text[i] === "\t") i++;
  return text.slice(start, i);
}

/**
 * Summary: The function shall spread out each pair of the smallest depth (the root included) with both brackets on one line and at least one member, the open bracket ending its line, each member on its own line at the indent plus unit with its ",", and the close bracket on its own line at the indent.
 * Why: Several pairs, even on one line, go in one call.
 * @purity pure
 * @param {string} text - LF text
 * @param {string} unit - the indent unit, e.g. "  "
 * @returns {{text: string, changed: boolean, error?: undefined}|{error: "invalid", text?: undefined, changed?: undefined}}
 */
export function unfoldJsonOnce(text, unit) {
  if (!isValidJson(text)) return { error: "invalid" };
  const candidates = bracketPairs(text).filter((p) => p.openLine === p.closeLine && !isEmptyPair(text, p.open, p.close));
  let shallowest = Infinity;
  for (const p of candidates) if (p.depth < shallowest) shallowest = p.depth;
  const chosen = candidates.filter((p) => p.depth === shallowest).sort((a, b) => a.open - b.open);
  if (chosen.length === 0) return { text, changed: false };

  const parts = [];
  let from = 0;
  for (const p of chosen) {
    const indent = lineIndentAt(text, p.open);
    const members = pairMembers(text, p.open, p.close);
    parts.push(text.slice(from, p.open + 1), "\n");
    members.forEach((m, i) => parts.push(indent, unit, m, i < members.length - 1 ? ",\n" : "\n"));
    parts.push(indent, text[p.close]);
    from = p.close + 1;
  }
  parts.push(text.slice(from));
  return { text: parts.join(""), changed: true };
}
