// The industries a demo can show, light enough for the menu to load.
// What happens in each one lives in ./worlds. `live`: orders can be
// watched coming in (./live).

export const INDUSTRIES = [
  { id: 'alimentos', erp: 'Random ERP' },
  { id: 'ferreteria', erp: 'SAP Business One', live: true },
  { id: 'clinicos', erp: 'Defontana' },
  { id: 'corredora', erp: null },
] as const

export type IndustryId = (typeof INDUSTRIES)[number]['id']

export const isIndustry = (id: unknown): id is IndustryId => INDUSTRIES.some((i) => i.id === id)

/** Where a browser keeps the account a demo was opened from: «Salir» goes back to it. */
export const DEMO_FROM = 'wsp-demo-from'
/** And the sheet, when it was opened from one by somebody with an account: their system then looks as it does to a client. */
export const DEMO_SHEET = 'wsp-demo-sheet'
