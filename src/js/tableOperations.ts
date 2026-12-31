// Spec: INV-65.
// Summary: The module shall name the operations on a table and tell where the cell is after one.

export type TableOperation = { kind: string; value?: string | null };

/**
 * Spec: INV-65.
 * @purity pure
 */
export function cellPositionAfterOperation(op: TableOperation, at: { row: number; col: number }): { row: number; col: number } {
  switch (op.kind) {
    case "insertRow":
      return { row: at.row + 1, col: at.col };
    case "deleteRow":
      return { row: at.row - 1, col: at.col };
    case "insertColumn":
      return { row: at.row, col: at.col + 1 };
    case "deleteColumn":
      return { row: at.row, col: Math.max(at.col - 1, 0) };
    default:
      return { row: at.row, col: at.col };
  }
}
