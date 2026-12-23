import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  showActionToast: vi.fn(),
  waitForDOMStability: vi.fn(),
}));
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { SCREENS, destinationsOn, startPage, endPage } from "./helpers/destinations.ts";

// Why: The records in fixtures/destinations are the behavior of the page before the routing table of C4d; a change of a line is a change that a user can notice, so it needs a decision first.

const TIMEOUT_MS = 60_000;

beforeEach(startPage);
afterEach(endPage);

describe("AT-RTE where each key, button and event goes on each screen (INV-14, 5.11, 3.3)", () => {
  it.each(Object.entries(SCREENS))("AT-RTE-01 (INV-14) should send every input to the same part of the page as before on the screen: %s", async (name, openScreen) => {
    await expect(await destinationsOn(openScreen)).toMatchFileSnapshot(`fixtures/destinations/${name.replaceAll(/[, ]+/g, "-")}.txt`);
  }, TIMEOUT_MS);
});
