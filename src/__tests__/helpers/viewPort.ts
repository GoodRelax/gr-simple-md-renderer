import BlockCaretMap from "../../js/classes/BlockCaretMap.ts";
import { applyTheme, waitForDOMStability } from "../../js/utils.ts";
import type { ViewPort } from "../../js/renderingPorts.ts";

/**
 * Summary: The function shall make the view port as main.ts does, so that a test that replaces utils.ts replaces it here too.
 */
export function viewPortOf(preview: HTMLElement): ViewPort {
  return {
    applyTheme: (theme) => applyTheme(theme),
    waitForStable: () => waitForDOMStability(preview),
    placeOfLine: (line, element, source, type) => BlockCaretMap.placeOfLine(line, element as Element, source, type),
    anchorMovedToCaretLine: (anchor, element, place) => BlockCaretMap.anchorMovedToCaretLine(anchor, element as Element, place),
  };
}
