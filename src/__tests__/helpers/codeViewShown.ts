import type { CodeDrawingPort, CodeViewMeta, CodeViewShown } from "../../js/renderingPorts.ts";

type Drawn = Promise<CodeViewMeta | null>;

/** Summary: The function shall start a drawing of the code view, and give all that it told through onShown, in order, when it has ended: [] when it told nothing. */
export async function shownBy(start: (onShown: CodeViewShown) => Promise<void>): Promise<CodeViewMeta[]> {
  const shown: CodeViewMeta[] = [];
  await start((metadata) => void shown.push(metadata));
  return shown;
}

/** Summary: The function shall make a stand-in of CodeDrawingPort.render from a function that gives what the view shows, or null when it shows nothing. */
export function rendersBy(draw: (...args: Parameters<CodeDrawingPort["render"]>) => Drawn): CodeDrawingPort["render"] {
  return async (file, isCurrent, text, onShown) => {
    const metadata = await draw(file, isCurrent, text, onShown);
    if (metadata) onShown(metadata);
  };
}

/** Summary: The function shall make a stand-in of CodeDrawingPort.reload in the same way. */
export function reloadsBy(draw: (...args: Parameters<CodeDrawingPort["reload"]>) => Drawn): CodeDrawingPort["reload"] {
  return async (fileHandle, isCurrent, readText, onShown) => {
    const metadata = await draw(fileHandle, isCurrent, readText, onShown);
    if (metadata) onShown(metadata);
  };
}
