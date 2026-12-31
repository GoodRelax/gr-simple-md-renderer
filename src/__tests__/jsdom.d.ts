// Why: jsdom ships no types; the tests make a page of their own (new JSDOM) and read its window only.
declare module "jsdom" {
  export class JSDOM {
    constructor(html?: string, options?: { runScripts?: "dangerously" | "outside-only"; url?: string });
    readonly window: Window & typeof globalThis;
  }
}
