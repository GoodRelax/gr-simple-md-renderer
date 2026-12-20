/**
 * Spec: INV-19, INV-110 (2).
 * Why: URL parsing in the browser strips only C0 controls and SPACE, so stripping another space, such as U+00A0, would change where the URL points.
 * @purity pure
 * @param {string} url
 * @returns {string}
 */
export function stripUrlEnds(url) {
  let start = 0;
  let end = url.length;
  while (start < end && url.charCodeAt(start) <= 0x20) start++;
  while (end > start && url.charCodeAt(end - 1) <= 0x20) end--;
  return url.slice(start, end);
}
