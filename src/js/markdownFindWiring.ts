import type { DrawingSide } from "./drawingSide.ts";

/** Spec: INV-80, INV-151 (4). @purity semi-pure-mutable */
export function markdownFindDocuments(drawing: Pick<DrawingSide, "body" | "editing" | "place" | "diagrams">) {
  return {
    getBody: () => drawing.body.getBody(),
    getBodyRevision: () => drawing.body.getBodyRevision(),
    pictureRanges: () => drawing.body.getModel()?.pictureRanges ?? [],
    replaceBody: (body: string, offset: number, newOffset?: number) => drawing.editing.replaceBody(body, offset, newOffset),
    offsetsToHold: (offset: number) => drawing.place.offsetsToHold(offset),
    drawDiagramsIn: (element: Element) => drawing.diagrams.drawDiagramsIn(element),
  };
}
