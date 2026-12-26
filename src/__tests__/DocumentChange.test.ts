// Spec: 5.14.11, INV-55, AT-UI-158.
import { describe, it, expect } from "vitest";
import DocumentChange from "../js/classes/DocumentChange.ts";
import EventTurn from "../js/classes/EventTurn.ts";

type Show = () => Promise<void>;

/** Summary: The function shall change the document with a drawing, one old editor to let go of, and nothing to take. */
function changeWith(show: Show): Promise<void> {
  const turn = new EventTurn();
  const change = new DocumentChange({ turn } as unknown as ConstructorParameters<typeof DocumentChange>[0]);
  return turn.run(() => change.changeDocument({ name: "a test", prepare: () => ({ next: {}, show }), leave: [() => {}] }));
}

/** Summary: The function shall return after how many jobs of the browser a promise ends and how, or "never" when it does not end within ten. */
async function endOf(promise: Promise<void>): Promise<[jobs: number, end: string]> {
  let end = "";
  promise.then(() => (end = "done"), (error: Error) => (end = error.message));
  for (let jobs = 1; jobs <= 10; jobs++) {
    await null;
    if (end) return [jobs, end];
  }
  return [10, "never"];
}

describe("AT-UI-158 (5.14.11, INV-55) the change of the document ends as its drawing does", () => {
  it.each<[name: string, show: Show, end: string]>([
    ["is done at once", async () => {}, "done"],
    ["is done two jobs later", async () => { await null; await null; }, "done"],
    ["fails at once", async () => { throw new Error("no drawing"); }, "no drawing"],
    ["fails two jobs later", async () => { await null; await null; throw new Error("no drawing"); }, "no drawing"],
  ])("AT-UI-158 should end in the same job and in the same way as a drawing that %s", async (_name, show, end) => {
    // Why: The answer of a promise that takes another one is the measure, so the test holds no number of jobs of its own.
    const [jobs] = await endOf(new Promise((settle) => settle(show())));
    expect(await endOf(changeWith(show))).toEqual([jobs, end]);
  });
});
