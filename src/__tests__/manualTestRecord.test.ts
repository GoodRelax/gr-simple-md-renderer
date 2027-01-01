import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("manual test record (1.8.2)", () => {
  it("AT-MTR-01 should list each specified manual case once in order with the same title", () => {
    const specification = readFileSync("spec/gen2_prerelease_test_spec_ja.md", "utf8");
    const record = readFileSync("test-records/manual-test-record-template-ja.md", "utf8");
    const cases = Array.from(
      specification.matchAll(/^### (PRT-[A-Z]+\d+): (.+)$/gm),
      ([, id, title]) => ({ id, title: title.trim() }),
    );
    const rows = Array.from(
      record.matchAll(/^\| (PRT-[A-Z]+\d+) \| ([^|]+) \|/gm),
      ([, id, title]) => ({ id, title: title.trim() }),
    );

    expect(cases.length).toBeGreaterThan(0);
    expect(new Set(cases.map(({ id }) => id)).size).toBe(cases.length);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
    expect(rows).toEqual(cases);
  });
});
