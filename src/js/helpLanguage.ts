// Spec: SC-16.
// Summary: The module shall choose the first language of the help.

/** @purity pure */
export function initialLanguage(browserLanguage: string): "en" | "ja" {
  const tag = String(browserLanguage ?? "").toLowerCase();
  return tag === "ja" || tag.startsWith("ja-") ? "ja" : "en";
}
