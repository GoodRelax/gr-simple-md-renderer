// Spec: INV-110.
// Summary: The module shall add the reload mark to eligible image URLs and srcset candidates.
// Why: The reload mark on external image URLs is owner ruling JGQA W1, W2 = a, 2026-11-13.
import { srcsetCandidates } from "./srcset.ts";
import { trimUrlWhitespace } from "./urlEnds.ts";

/** Spec: INV-110 (2). */
export const RELOAD_MARK_PARAM = "grsmd";

/**
 * Spec: INV-110 (3).
 * Summary: The set shall hold the names in lower case, and the comment above each group says which service uses them in its signed or temporary URLs.
 * Why: A signature may cover the whole query, so an added parameter can make the host refuse the image
 */
const SIGNED_URL_PARAMS = new Set([
  // Summary: An Azure Blob Storage shared access signature (SAS) shall be known by these names.
  "sig",
  "se",
  // Summary: An Amazon CloudFront signed URL shall be known by these names, where signature is also used by Amazon S3 (Signature Version 2), Google Cloud Storage (V2) and Alibaba Cloud OSS (V1).
  "signature",
  "key-pair-id",
  "policy",
  // Summary: An Amazon S3 presigned URL (Signature Version 4) shall be known by these names.
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  // Summary: A Google Cloud Storage signed URL (V4) shall be known by these names.
  "x-goog-signature",
  "x-goog-credential",
  // Summary: An Alibaba Cloud OSS signed URL (V4) shall be known by this name.
  "x-oss-signature",
  // Summary: A Tencent Cloud COS signed URL shall be known by this name.
  "q-signature",
  // Summary: An Akamai token shall be known by these names.
  "hdnts",
  "hdnea",
  "__token__",
  // Summary: A SharePoint or OneDrive download URL shall be known by this name.
  "tempauth",
  // Summary: A GitHub raw file URL of a private repository shall be known by this name.
  "token",
]);

const RELOADABLE_PROTOCOLS = new Set(["http:", "https:", "file:"]);

/**
 * Spec: INV-110 (2).
 * @purity pure
 */
function splitFragment(url: string): { head: string; fragment: string } {
  const at = url.indexOf("#");
  return at < 0 ? { head: url, fragment: "" } : { head: url.slice(0, at), fragment: url.slice(at) };
}

/**
 * Spec: INV-110 (3).
 * @purity pure
 * @param name - one query parameter name as written
 * @returns the name decoded and in lower case, or as written in lower case when it cannot be decoded
 */
function paramKey(name: string): string {
  try {
    return decodeURIComponent(name.replace(/\+/g, " ")).toLowerCase();
  } catch (_) {
    return name.toLowerCase();
  }
}

/**
 * Spec: INV-110 (3).
 * @purity pure
 * @param url - as written in the document
 * @returns true when the query has a parameter of SIGNED_URL_PARAMS
 */
export function isSignedUrl(url: string): boolean {
  const { head } = splitFragment(trimUrlWhitespace(url));
  const at = head.indexOf("?");
  if (at < 0) return false;
  return head
    .slice(at + 1)
    .split("&")
    .some((pair) => SIGNED_URL_PARAMS.has(paramKey(pair.split("=")[0])));
}

/**
 * Spec: INV-110 (2)(3).
 * @purity pure
 * @param url - as written in the document
 * @param baseUrl - what a relative URL resolves against (document.baseURI)
 * @returns true when the URL resolves to http:, https:, or file: and is not signed
 */
export function isReloadable(url: string, baseUrl: string): boolean {
  let protocol;
  try {
    protocol = new URL(trimUrlWhitespace(url), baseUrl).protocol;
  } catch (_) {
    return false;
  }
  return RELOADABLE_PROTOCOLS.has(protocol) && !isSignedUrl(url);
}

/**
 * Spec: INV-110 (2)(3).
 * @purity pure
 * @param url - as written in the document
 * @param mark - the reload mark, or null for none
 * @param baseUrl - what a relative URL resolves against (document.baseURI)
 */
export function markUrlForReload(url: string, mark: string | null, baseUrl: string): string {
  if (mark === null || !isReloadable(url, baseUrl)) return url;
  const { head, fragment } = splitFragment(trimUrlWhitespace(url));
  const pair = `${RELOAD_MARK_PARAM}=${encodeURIComponent(mark)}`;
  if (!head.includes("?")) return `${head}?${pair}${fragment}`;
  const joiner = head.endsWith("?") || head.endsWith("&") ? "" : "&";
  return `${head}${joiner}${pair}${fragment}`;
}

/**
 * Spec: INV-110 (4).
 * @purity pure
 * @param mark - the reload mark, or null for none
 * @param baseUrl - what a relative URL resolves against (document.baseURI)
 */
export function markSrcsetForReload(srcset: string, mark: string | null, baseUrl: string): string {
  if (mark === null) return srcset;
  return srcsetCandidates(srcset)
    .map(
      /** @purity pure */
      ({ url, descriptors }) => {
        const marked = markUrlForReload(url, mark, baseUrl);
        return descriptors ? `${marked} ${descriptors}` : marked;
      },
    )
    .join(", ");
}
