import { vi } from "vitest";
import type { DiagramFormat, PlantUmlDrawingPort, SentDiagram } from "../../js/consentPorts.ts";

/** Summary: The type shall hold what stands at the place of one diagram. */
export type FakePlace = { shows: "code" | "loading" | "[Render]" | "not sent" | "encoding failed" | "sent"; code: string; press?: () => void };

/**
 * Summary: The function shall make a page without a DOM that shows these sources as code, and the port that draws on it.
 * @param log - takes the name of each method that changes the page
 */
export function fakePlantUmlPage(sources: string[], log: string[] = []) {
  const page = { places: sources.map((code): FakePlace => ({ shows: "code", code })), sent: [] as [code: string, theme: string][], isEncoderReady: true };
  const showing = (what: FakePlace["shows"]) => page.places.filter(({ shows }) => shows === what);
  const swap = (method: string, place: object, shows: FakePlace["shows"]) => {
    log.push(`plantuml.${method}`);
    const box: FakePlace = { shows, code: (place as FakePlace).code };
    page.places = page.places.map((each) => (each === place ? box : each));
    return box;
  };
  const drawing = {
    canEncode: vi.fn(() => page.isEncoderReady),
    sourcesIn: vi.fn(() => showing("code").map((place) => ({ place, code: place.code }))),
    boxesOf: vi.fn((kind: "loading" | "unsent") => showing(kind === "loading" ? "loading" : "[Render]")),
    isOnPage: vi.fn((box: object) => page.places.includes(box as FakePlace)),
    positionOf: vi.fn((place: object | null) => String(page.places.indexOf(place as FakePlace) + 1)),
    showLoading: vi.fn((place: object) => swap("showLoading", place, "loading")),
    showRenderBox: vi.fn((place: object, press: (box: object) => void) => {
      const box = swap("showRenderBox", place, "[Render]");
      box.press = () => press(box);
      return box;
    }),
    showNotSent: vi.fn((place: object) => void swap("showNotSent", place, "not sent")),
    showEncodingFailed: vi.fn((place: object) => void swap("showEncodingFailed", place, "encoding failed")),
    send: vi.fn((place: object, code: string, theme: string): SentDiagram => {
      page.sent.push([code, theme]);
      return { box: swap("send", place, "sent"), hasImage: Promise.resolve(true) };
    }),
    refetchDiagram: vi.fn(async (box: object, format: DiagramFormat) => ({ picture: (box as FakePlace).code, format })),
  } satisfies PlantUmlDrawingPort;
  return { page, drawing };
}
