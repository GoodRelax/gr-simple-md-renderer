// Spec: INV-149, AT-LKD.
// Summary: The tests shall check the browser calls made for a linked document with in-memory handles.

import { describe, expect, it, vi } from "vitest";
import FolderAccess from "../js/classes/FolderAccess.ts";

function fileHandle(name: string, content = "original") {
  const file = new File([content], name);
  return {
    kind: "file",
    name,
    getFile: vi.fn(async () => file),
  } as unknown as FileSystemFileHandle;
}

function directory(handle: FileSystemFileHandle) {
  return {
    kind: "directory",
    name: "docs",
    resolve: vi.fn(async () => [handle.name]),
    getFileHandle: vi.fn(async () => handle),
    getDirectoryHandle: vi.fn(),
  } as unknown as FileSystemDirectoryHandle;
}

describe("folder access for a link", () => {
  it("AT-LKD-117 should ask for read access starting at the supplied file", async () => {
    const handle = fileHandle("a.md");
    const folder = directory(handle);
    const pick = vi.fn(async () => folder);
    const access = new FolderAccess(pick, null);
    expect(await access.pickFolder(handle)).toBe(folder);
    expect(pick).toHaveBeenCalledWith({ mode: "read", startIn: handle });
    expect(await access.pickFolder(null)).toBe(folder);
    expect(pick).toHaveBeenLastCalledWith({ mode: "read" });
    expect(new FolderAccess(null, null).isSupported).toBe(false);
  });

  it("AT-LKD-118 should distinguish a canceled picker from a denied read", async () => {
    const pick = vi.fn().mockRejectedValueOnce(new DOMException("", "AbortError")).mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    const access = new FolderAccess(pick, null);
    expect(await access.pickFolder(null)).toBeNull();
    await expect(access.pickFolder(null)).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(await access.copyFolder("C:\\docs")).toBe(false);
  });

  it("AT-LKD-146 should log only the name of the error of a refused copy", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const writeText = vi.fn().mockRejectedValue(new DOMException("C:\\docs", "NotAllowedError"));
      expect(await new FolderAccess(null, { writeText }).copyFolder("C:\\docs")).toBe(false);
      expect(logged.mock.calls).toEqual([["Copying the path of the folder failed:", "NotAllowedError"]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("AT-LKD-119 should walk only the names of the target and create nothing", async () => {
    const handle = fileHandle("b.md");
    const root = directory(handle);
    const child = directory(handle);
    vi.mocked(root.getDirectoryHandle).mockResolvedValue(child);
    const access = new FolderAccess(null, null);
    const result = await access.readTarget(root, ["docs", "b.md"]);
    expect(root.getDirectoryHandle).toHaveBeenCalledWith("docs");
    expect(child.getFileHandle).toHaveBeenCalledWith("b.md");
    expect(root.getFileHandle).not.toHaveBeenCalled();
    expect(result).toMatchObject({ handle });
    await expect(access.readTarget(root, ["..", "b.md"])).rejects.toBeInstanceOf(TypeError);
    expect(root.getDirectoryHandle).toHaveBeenCalledTimes(1);
  });

  it("AT-LKD-120 should compare the launch file byte for byte in the selected folder alone", async () => {
    const handle = fileHandle("a.md", "A\r\n");
    const root = directory(handle);
    const access = new FolderAccess(null, null);
    expect(await access.matchesLaunch(root, "a.md", new Uint8Array([65, 13, 10]))).toBe(true);
    expect(await access.matchesLaunch(root, "a.md", new Uint8Array([66, 13, 10]))).toBe(false);
    expect(await access.matchesLaunch(root, "a.md", new Uint8Array([65, 10]))).toBe(false);
    expect(root.getDirectoryHandle).not.toHaveBeenCalled();
    vi.mocked(root.getFileHandle).mockRejectedValue(new DOMException("", "NotFoundError"));
    expect(await access.matchesLaunch(root, "a.md", new Uint8Array([65]))).toBe(false);
    expect(await access.readTarget(root, ["a.md"])).toBe("notFound");
  });

  it("AT-LKD-121 should discard both handles when the receiving tab cannot read through either one", async () => {
    const handle = fileHandle("a.md");
    const folder = directory(handle);
    const place = { folder, handle, names: ["a.md"] };
    const access = new FolderAccess(null, null);
    expect(await access.readUsablePlace(place)).toEqual(place);
    vi.mocked(folder.resolve).mockResolvedValueOnce(null);
    expect(await access.readUsablePlace(place)).toBe("inconsistent");
    vi.mocked(handle.getFile).mockRejectedValue(new DOMException("", "NotAllowedError"));
    expect(await access.readUsablePlace(place)).toBeNull();
  });
});
