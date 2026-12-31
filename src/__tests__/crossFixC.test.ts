// Spec: AT-XFC, FS-10, INV-14 (3), INV-53 (6), INV-111, 5.11.
// Summary: The tests shall check Esc and keyboard repeat across overlapping dialogs and menus.

import { afterEach, expect, it, vi } from "vitest";
import CodeCommandPalette from "../js/classes/CodeCommandPalette.ts";
import EditPalette from "../js/classes/EditPalette.ts";
import { CONFIG } from "../js/config.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import ModalController from "../js/classes/ModalController.ts";
import { keydown, pointer } from "./helpers/editDom.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { centerOf, fakePaletteLayout, paletteElements, removePaletteElements } from "./helpers/paletteLayout.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

 /** Spec: 5.11. @purity non-pure */
function makeModal() {
  const modal = document.createElement("div");
  const close = document.createElement("button");
  close.className = "close-btn";
  modal.append(close);
  document.body.append(modal);
  const dispose = ModalController.setupModal(modal, [close]);
  cleanups.push(() => {
    ModalController.hide(modal);
    dispose();
    modal.remove();
  });
  return { modal, close };
}

it("AT-XFC-01 should close only the top dialog when it registered before Help", () => {
  const conflict = makeModal();
  const help = makeModal();
  ModalController.show(help.modal);
  ModalController.show(conflict.modal);

  expect(keydown(conflict.close, "Escape").defaultPrevented).toBe(true);
  expect(ModalController.isOpen(conflict.modal)).toBe(false);
  expect(ModalController.isOpen(help.modal)).toBe(true);
  expect(document.activeElement).toBe(help.close);

  keydown(help.close, "Escape");
  expect(ModalController.isOpen(help.modal)).toBe(false);
});

it("AT-XFC-02 should keep Help open through repeats after Esc closes More Details", () => {
  const help = makeModal();
  const guide = makeModal();
  ModalController.show(help.modal);
  ModalController.show(guide.modal);

  keydown(guide.close, "Escape");
  expect(ModalController.isOpen(guide.modal)).toBe(false);
  expect(keydown(help.close, "Escape", { repeat: true }).defaultPrevented).toBe(true);
  expect(ModalController.isOpen(help.modal)).toBe(true);
  expect(document.activeElement).toBe(help.close);

  keydown(help.close, "Escape");
  expect(ModalController.isOpen(help.modal)).toBe(false);
});

it("AT-XFC-03 should keep Esc repeats from reaching the focused input after Save as closes", () => {
  const layout = fakePaletteLayout();
  cleanups.push(() => {
    layout.restore();
    vi.restoreAllMocks();
  });
  const turn = new EventTurn();
  const palette = inTurn(new EditPalette({ turn, runCommand: vi.fn() }), turn);
  cleanups.push(() => {
    palette.hide();
    removePaletteElements();
  });

  const input = document.createElement("input");
  document.body.append(input);
  cleanups.push(() => input.remove());
  input.focus();
  const onKeydown = vi.fn();
  input.addEventListener("keydown", onKeydown);

  palette.show();
  const { root, saveAsMenu } = paletteElements();
  const opener = root.querySelector("#paletteSaveAs") as HTMLButtonElement;
  const { x, y } = centerOf(opener);
  pointer(opener, "pointerdown", { x, y });
  pointer(opener, "pointerup", { x, y });
  expect(saveAsMenu.hidden).toBe(false);

  keydown(input, "Escape");
  expect(saveAsMenu.hidden).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(keydown(input, "Escape", { repeat: true }).defaultPrevented).toBe(true);
  expect(onKeydown).not.toHaveBeenCalled();

  keydown(input, "Escape");
  expect(onKeydown).toHaveBeenCalledTimes(1);
});

/** Spec: INV-14, INV-92. @purity non-pure */
it("AT-XFC-04 should keep Commands open through Escape repeats after a modal closes", () => {
  const button = document.createElement("button");
  const box = document.createElement("div");
  document.body.append(button, box);
  const commands = new CodeCommandPalette({ button, box }, { runCommand: vi.fn() }, CONFIG.messages.codeCommands);
  /** @purity non-pure */
  cleanups.push(() => {
    commands.hide();
    button.remove();
    box.remove();
  });
  commands.show();
  const command = box.querySelector("button")!;
  const save = makeModal();
  ModalController.show(save.modal);
  keydown(save.close, "Escape");
  expect(ModalController.isOpen(save.modal)).toBe(false);
  expect(document.activeElement).toBe(command);
  expect(keydown(command, "Escape", { repeat: true }).defaultPrevented).toBe(true);
  expect(commands.isShown()).toBe(true);
  keydown(command, "Escape");
  expect(commands.isShown()).toBe(false);
});
