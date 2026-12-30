import { describe, it, expect } from "vitest";
import { cell, row, choice, selectCell, inputOf, UNEXPECTED } from "../js/stateTable.ts";

// Spec: 11-b.
// Why: Guards are tried in order.

describe("stateTable", () => {
  it("should build frozen values with cell and row, with null for a missing cell", () => {
    const c = cell("b", ["x"], "isReady");
    expect(c).toEqual({ to: "b", actions: ["x"], guard: "isReady" });
    expect(Object.isFrozen(c)).toBe(true);
    expect(Object.isFrozen(c.actions)).toBe(true);
    expect(cell("b", [])).not.toHaveProperty("guard");
    const r = row(["s1", "s2", "s3"], [c]);
    expect(r).toEqual({ s1: c, s2: null, s3: null });
    expect(Object.isFrozen(r)).toBe(true);
  });

  it("should keep an unexpected event apart from an ignored one, and find no transition for either", () => {
    const { missing, wrong } = row(["missing", "wrong"], [null, UNEXPECTED]);
    expect([missing, wrong]).toEqual([null, UNEXPECTED]);
    expect([selectCell(missing, () => true), selectCell(wrong, () => true)]).toEqual([null, null]);
  });

  it("should give an action the input of its event only, and throw for the input of another event", () => {
    const input = { event: "moved", steps: 2 } as { event: "moved"; steps: number } | { event: "closed" };
    expect(inputOf(input, "moved").steps).toBe(2);
    expect(() => inputOf(input, "closed")).toThrow("An action of closed ran for moved");
  });

  it("should keep the order in choice and freeze it", () => {
    const a = cell("x", [], "isA");
    const b = cell("y", []);
    const ch = choice(a, b);
    expect(ch).toEqual([a, b]);
    expect(Object.isFrozen(ch)).toBe(true);
  });

  it("should give with selectCell null for a null entry, always match an unguarded cell, and need the guard of a guarded single cell", () => {
    const yes = () => true;
    const no = () => false;
    expect(selectCell(null, yes)).toBeNull();
    const plain = cell("x", []);
    expect(selectCell(plain, no)).toBe(plain);
    const guarded = cell("x", [], "isA");
    expect(selectCell(guarded, yes)).toBe(guarded);
    expect(selectCell(guarded, no)).toBeNull();
  });

  it("should let the first true guard win in selectCell, in order, else the last, and give null without else when none matches", () => {
    const a = cell("a", [], "isA");
    const b = cell("b", [], "isB");
    const otherwise = cell("c", []);
    const seen: string[] = [];
    const only = (name: string) => (g: string) => {
      seen.push(g);
      return g === name;
    };
    expect(selectCell(choice(a, b, otherwise), only("isB"))).toBe(b);
    expect(seen).toEqual(["isA", "isB"]);
    expect(selectCell(choice(a, b, otherwise), () => true)).toBe(a);
    expect(selectCell(choice(a, b, otherwise), () => false)).toBe(otherwise);
    expect(selectCell(choice(a, b), () => false)).toBeNull();
  });
});
