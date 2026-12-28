// Spec: INV-143.
// Summary: The module shall tell where a picture of a document stands: in the folder of the document, in another folder of the same drive or share, or elsewhere.

/** Summary: The type shall hold where a picture stands, and the address to load it from (as written for "elsewhere"). */
export type PicturePlace = { place: "inside" | "otherFolder" | "elsewhere"; address: string };

const DRIVE_PATH = /^[a-z]:\//i;
const SHARE_PATH = /^\/\/[^/?.][^/]*\/[^/]+\//;

// Why: Windows drops a dot or a space at the end of a name, and a browser can read an encoded separator as one, so such a name can stand for another folder than the one it shows.
// Why: Windows can open a device for a name such as NUL or COM1, in whatever folder it stands.
export const UNCLEAR_NAME = /[\\/:\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i;

/** @purity pure */
function urlOrNull(address: string, baseUrl?: string): URL | null {
  try {
    return new URL(address, baseUrl);
  } catch {
    return null;
  }
}

/**
 * Summary: The function shall return the decoded names in the path of a URL, the drive or the share first, or null when one cannot be decoded.
 * @purity pure
 */
function pathNames(url: URL): string[] | null {
  try {
    return url.pathname.slice(1).split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
}

/**
 * Spec: INV-143 (1).
 * Summary: The function shall return the file: URL of the folder of a file on a drive (C:\...) or a share (\\server\share\...), with "/" at its end, or null for any other path.
 * Why: A URL drops the server name localhost and writes some others in another way (full-width letters, a number), so it would name the folder of another PC.
 * @purity pure
 */
export function folderUrlOf(fullPath: string | null): string | null {
  const path = (fullPath ?? "").replaceAll("\\", "/");
  const isShare = SHARE_PATH.test(path);
  if (!isShare && !DRIVE_PATH.test(path)) return null;
  const folder = path.slice(0, path.lastIndexOf("/") + 1).replace(/[%#?]/g, encodeURIComponent);
  const url = urlOrNull(isShare ? `file:${folder}` : `file:///${folder}`);
  const isServerKept = !isShare || url?.host === path.split("/")[2].toLowerCase();
  return url && isServerKept ? url.href : null;
}

/**
 * Spec: INV-143 (2)(3).
 * Summary: The function shall resolve the address first and compare the names of the result, so that no way of writing it ("..", "%2e%2e", "\") hides the folder it leads to.
 * Why: The names are compared with their case, because a folder of Windows can tell the case apart; an address that differs only in the case asks once more than it must.
 * @param address - as written in the document
 * @param folderUrl - from folderUrlOf(); null: the folder is not known
 * @purity pure
 */
export function picturePlaceOf(address: string, folderUrl: string | null): PicturePlace {
  const elsewhere: PicturePlace = { place: "elsewhere", address };
  if (folderUrl === null) return elsewhere;
  const folder = new URL(folderUrl);
  const url = urlOrNull(address.replace(/%5c/gi, "/"), folderUrl); // Why: marked writes the "\" of images\a.png as %5C, and no name of Windows holds one.
  if (url?.protocol !== "file:" || url.host !== folder.host) return elsewhere;
  const names = pathNames(url);
  const folderNames = pathNames(folder)?.slice(0, -1);
  const isFileOfSameRoot = names && folderNames && names.at(-1) !== "" && names[0].toLowerCase() === folderNames[0].toLowerCase();
  if (!isFileOfSameRoot) return elsewhere;
  const isClear = !names.slice(1).some((name) => UNCLEAR_NAME.test(name));
  const isInside = isClear && folderNames.every((name, at) => at === 0 || name === names[at]);
  return { place: isInside ? "inside" : "otherFolder", address: url.href };
}

/**
 * Spec: INV-143 (4).
 * Summary: The function shall return the folder of a file: URL as Windows writes it (C:\work\images), without characters that show nothing.
 * @purity pure
 */
export function shownFolderOf(fileUrl: string): string {
  const url = new URL(fileUrl);
  const names = pathNames(url) ?? url.pathname.slice(1).split("/");
  const root = url.host ? `\\\\${url.host}\\` : "";
  const folder = names.slice(0, -1).join("\\");
  const end = /^[a-z]:$/i.test(folder) ? "\\" : ""; // Why: "C:" alone names no folder.
  return `${root}${folder}${end}`.replace(/\p{C}/gu, "");
}
