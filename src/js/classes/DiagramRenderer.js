export default class DiagramRenderer {
  /**
   * @purity pure
   * @param {string} theme
   * @param {ParentNode|ParentNode[]} [root]
   * @returns {Promise<unknown>}
   */
  async render(theme, root) {
    throw new Error("DiagramRenderer.render() must be implemented");
  }
}
