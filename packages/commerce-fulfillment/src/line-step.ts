/** Canonical persisted per-line fulfillment claim, shared by legacy and manual allocation. */
export function fulfillmentLineStepId(lineId: string): string {
  return `fulfill:${lineId}`
}
