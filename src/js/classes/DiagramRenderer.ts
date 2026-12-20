export default class DiagramRenderer {
  /** @purity pure */
  async render(theme: string, root?: ParentNode | ParentNode[]): Promise<unknown> {
    throw new Error("DiagramRenderer.render() must be implemented");
  }
}
