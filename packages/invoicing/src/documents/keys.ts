/** Caller input never chooses an issuance protocol key. */
export function documentKey(id: string): string { return `invoice-bound:v1:${id}` }
