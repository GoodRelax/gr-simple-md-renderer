import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * @param dir - the directory to walk
 * @param pattern - the file names to keep
 * @returns the absolute paths of the matching files below dir, without node_modules
 */
export function listFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : listFiles(full, pattern);
    return pattern.test(name) ? [full] : [];
  });
}
