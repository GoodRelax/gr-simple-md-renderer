// Spec: INV-55, 5.16.7.
// Summary: The module shall hold the type of a reference to a file on the disk, which every layer hands on and only LocalFileAccess and the drawing of code look into.

/**
 * Summary: The type shall be a reference to a file, as the browser gives it (FileSystemFileHandle).
 * Why: The inner layers hand the reference on and compare it by identity, so the type names no method. Only kind is told, so that no other object passes for a file.
 */
export type FileReference = { readonly kind: "file" };
