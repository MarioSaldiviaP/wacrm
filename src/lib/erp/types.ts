// What the CRM needs from any ERP. One adapter per ERP implements
// `ErpAdapter`; nothing outside `src/lib/erp` knows which one is behind.

export interface ErpProduct {
  code: string
  name: string
  /** Unit the price and the quantity are in ("kg", "caja"). */
  unit: string
  /** Net price from the ERP. Never computed here. 0 = it gave none. */
  netPrice: number
  /** null = the ERP did not say. */
  stock: number | null
}

export interface ErpCustomer {
  code: string
  name: string
  taxId: string | null
  /** National phone key (`phoneKey`), null when the ERP has none usable. */
  phone: string | null
  /** Price lists the customer is on; empty = the ERP did not say. */
  priceLists: string[]
}

export interface ErpLine {
  code: string
  name: string
  unit: string
  quantity: number
  netPrice: number
}

export interface ErpOrderRequest {
  /** Our own reference. Travels in the document so a lost answer can be
   *  looked up in the ERP. */
  reference: string
  customerCode: string
  lines: ErpLine[]
}

export interface ErpCatalog {
  priceList: string | null
  products: ErpProduct[]
}

export interface ErpAdapter {
  catalog(): Promise<ErpCatalog>
  customers(): Promise<ErpCustomer[]>
  /** Asks the ERP whether it would take the order, writing nothing. */
  check(order: ErpOrderRequest): Promise<void>
  create(order: ErpOrderRequest): Promise<{ number: string }>
  /**
   * What this customer pays for one unit of each item when buying that
   * quantity, net and in the same order. 0 = no price for them.
   */
  prices?(customerCode: string, items: { code: string; quantity: number }[]): Promise<number[]>
  /** What the customer owes and how far that may go; null = no limit. */
  credit?(customerCode: string): Promise<{ used: number; limit: number | null }>
}

/** How an adapter reaches its ERP. Tests and demos hand in their own. */
export type ErpFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; redirect: 'manual'; signal: AbortSignal },
) => Promise<Response>

/**
 * rejected: the ERP answered no; nothing was written.
 * unknown:  no clear answer. On `create` the order may exist.
 */
export class ErpError extends Error {
  constructor(
    readonly kind: 'rejected' | 'unknown',
    message: string,
  ) {
    super(message)
    this.name = 'ErpError'
  }
}

export type ErpOrderStatus =
  | 'quoted' // shown to the customer, waiting for a yes
  | 'replaced' // a newer quote took its place
  | 'review' // confirmed by the customer; a person enters it in the ERP
  | 'sending' // claimed; the ERP has been or is about to be called
  | 'created'
  | 'rejected'
  | 'unknown' // the ERP never answered: a person must look before retrying

export interface ErpOrder {
  id: string
  reference: string
  status: ErpOrderStatus
  customerCode: string
  lines: ErpLine[]
  netTotal: number
  number: string | null
  /** Why the ERP said no, or what is not clear. */
  error: string | null
  createdAt: string
}
