// Entirely fictional data. No customer or company information.
export const requests = Object.freeze([
  { key: 'POC-1', label: 'A', request: 'Show a receipt message', dependencies: [] },
  { key: 'POC-2', label: 'B', request: 'Normalize priority labels', dependencies: [] },
  { key: 'POC-3', label: 'C', request: 'Show a delivery estimate', dependencies: [] }
]);
export function receipt(id) { return `Synthetic request ${id} received`; }
export function priority(value) { return String(value).trim().toLowerCase(); }
export function estimate(days) { if (!Number.isInteger(days) || days < 0) throw new Error('invalid_days'); return `${days} working days`; }
