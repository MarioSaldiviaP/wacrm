import type { ErpProduct } from '@/lib/erp/types'

// Sample companies for the demo views. Every store, person, price,
// stock figure and sale here is made up. The repository is public: a real
// client's name never goes here, see `useDemoClient`.

export type DemoViewId = 'completa' | 'cliente'

export interface DemoShop {
  id: string
  name: string
  owner: string
  town: string
  /** Days since a salesperson came by. */
  unvisited: number
  /** Net sales of a usual month. */
  monthly: number
  permission: boolean
  usual: [code: string, quantity: number][]
  /** What the customer writes when the whole list is covered at once. */
  says: string[]
}

export interface DemoWorld {
  company: string
  erpName: string
  priceList: string
  products: ErpProduct[]
  shops: DemoShop[]
}

type Item = [code: string, name: string, unit: string, netPrice: number, stock: number]
const items = (rows: Item[]): ErpProduct[] => rows.map(([code, name, unit, netPrice, stock]) => ({ code, name, unit, netPrice, stock }))

type Shop = [name: string, owner: string, town: string, unvisited: number, monthly: number, usual: DemoShop['usual'], says: string[], permission?: boolean]
const shops = (rows: Shop[]): DemoShop[] =>
  rows.map(([name, owner, town, unvisited, monthly, usual, says, permission = true], i) => ({
    id: `t${i + 1}`, name, owner, town, unvisited, monthly, usual, says, permission,
  }))

const COMPLETA: DemoWorld = {
  company: 'Alimentos del Valle',
  erpName: 'Random ERP',
  priceList: '01P',
  products: items([
    ['ACE-900', 'Aceite vegetal 900 ml', 'caja', 18900, 140],
    ['ARR-1K', 'Arroz grado 1 · 1 kg', 'caja', 11900, 220],
    ['AZU-1K', 'Azúcar 1 kg', 'caja', 10800, 180],
    ['FID-400', 'Fideos espagueti 400 g', 'caja', 13200, 96],
    ['LEC-1L', 'Leche entera 1 L', 'caja', 11400, 160],
    ['JAM-SAN', 'Jamón sándwich', 'kg', 5900, 75],
    ['JAM-PIE', 'Jamón pierna', 'kg', 8900, 32],
    ['QUE-GAU', 'Queso gauda', 'kg', 7600, 58],
    ['TOM-200', 'Salsa de tomate 200 g', 'caja', 9800, 12],
  ]),
  shops: shops([
    ['Almacén Doña Rosa', 'Rosa', 'Talca', 12, 420000, [['ACE-900', 3], ['ARR-1K', 5], ['QUE-GAU', 4]], ['lo de siempre', 'sí, confirmo']],
    ['Minimarket El Sol', 'Luis', 'Talca', 9, 610000, [['LEC-1L', 8], ['AZU-1K', 4]], ['mándame 6 cajas de leche y 3 de azúcar', 'dale']],
    ['Provisiones Ñuble', 'Carla', 'San Carlos', 21, 380000, [['FID-400', 4], ['TOM-200', 3]], ['no gracias, todavía tengo mercadería']],
    ['Almacén San Pedro', 'Pedro', 'Linares', 15, 540000, [['JAM-SAN', 6], ['QUE-GAU', 5]], ['5 kilos de jamón', 'el sándwich', 'sí']],
    ['Rotisería La Plaza', 'Marta', 'Linares', 8, 890000, [['JAM-PIE', 8], ['QUE-GAU', 10]], ['quiero 8 kilos de jamón pierna y 10 de queso', 'confirmado']],
    ['Bazar y Almacén Lili', 'Lili', 'Curicó', 30, 210000, [['ARR-1K', 2], ['ACE-900', 1]], ['está muy caro, compro en el mayorista']],
    ['Minimarket Los Pinos', 'Jorge', 'Curicó', 11, 470000, [['LEC-1L', 6], ['FID-400', 3]], ['15 cajas de salsa de tomate', 'entonces 10 de salsa de tomate', 'ok']],
    ['Almacén El Trébol', 'Ana', 'Molina', 18, 330000, [['AZU-1K', 3], ['ARR-1K', 3]], ['lo mismo de siempre', 'sí']],
    ['Despensa Central', 'Iván', 'Molina', 25, 720000, [['ACE-900', 5], ['LEC-1L', 9]], ['prefiero que venga el vendedor']],
    ['Kiosko La Esquina', 'Sonia', 'Talca', 40, 120000, [['LEC-1L', 2]], [], false],
  ]),
}

const CLIENTE: DemoWorld = {
  company: 'Cecinas del Sur',
  erpName: 'Random ERP',
  priceList: '01P',
  products: items([
    ['ARL-3K', 'Arrollado de Lomo', 'kg', 8200, 64],
    ['ARL-300', 'Arrollado Laminado 300 g', 'unidad', 2900, 180],
    ['ARR-150', 'Arrollado Ahumado 150 g', 'unidad', 1690, 210],
    ['BUT-ORI', 'Butifarra parrillera', 'kg', 6900, 48],
    ['SAL-01', 'Salchicha', 'kg', 3900, 120],
    ['LON-01', 'Longaniza parrillera', 'kg', 5600, 70],
    ['PAT-01', 'Paté', 'unidad', 890, 300],
    ['QUE-01', 'Queso laminado', 'kg', 7800, 9],
  ]),
  shops: shops([
    ['Almacén Los Ríos', 'Rosa', 'Valdivia', 12, 340000, [['SAL-01', 8], ['ARL-300', 12], ['PAT-01', 20]], ['lo de siempre', 'sí, confirmo']],
    ['Minimarket Costanera', 'Luis', 'Valdivia', 9, 520000, [['ARL-3K', 6], ['SAL-01', 10]], ['mándame 10 kilos de salchicha y 6 de butifarra', 'dale']],
    ['Almacén El Lago', 'Carla', 'Panguipulli', 23, 280000, [['SAL-01', 6], ['PAT-01', 24]], ['no gracias, todavía me queda']],
    ['Carnicería Don Pedro', 'Pedro', 'La Unión', 15, 760000, [['LON-01', 12], ['BUT-ORI', 10]], ['10 kilos de arrollado', 'el de lomo', 'sí']],
    ['Provisiones Ranco', 'Marta', 'Futrono', 18, 310000, [['ARR-150', 24], ['PAT-01', 24]], ['quiero 24 arrollado ahumado y 12 de paté', 'confirmado']],
    ['Almacén La Aguada', 'Lili', 'Corral', 34, 190000, [['SAL-01', 5]], ['está muy caro, compro en el mayorista']],
    ['Minimarket Pilolcura', 'Jorge', 'Valdivia', 11, 430000, [['QUE-01', 6], ['ARL-300', 10]], ['12 kilos de queso', 'entonces 8 de queso', 'ok']],
    ['Almacén San José', 'Ana', 'Mariquina', 17, 260000, [['SAL-01', 7], ['LON-01', 5]], ['lo mismo de siempre', 'sí']],
    ['Despensa Paillaco', 'Iván', 'Paillaco', 26, 480000, [['ARL-3K', 8], ['QUE-01', 4]], ['prefiero que venga el vendedor']],
    ['Kiosko Los Lagos', 'Sonia', 'Los Lagos', 41, 110000, [['PAT-01', 12]], [], false],
  ]),
}

export const DEMO_WORLDS: Record<DemoViewId, DemoWorld> = { completa: COMPLETA, cliente: CLIENTE }
