import { pesos } from '../../utils/formato';
export const DEPT_COLORS: Record<string, string> = {
  'PAN BLANCO':  '#f59e0b',
  'PAN DULCE':   '#f97316',
  'PANQUELERIA': '#ec4899',
  'REPOSTERIA':  '#8b5cf6',
  'PIZZERIA':    '#ef4444',
  'ABARROTES':   '#0e7490',
  'VELAS':       '#16a34a',
};

export const deptColor = (dept = ''): string => {
  const key = Object.keys(DEPT_COLORS).find((k) => dept.toUpperCase().includes(k));
  return key ? DEPT_COLORS[key] : '#7a3f0a';
};

// Antes: `$${toFixed(2)}` — un corte de caja de $12,345.67 salía "$12345.67".
export const fmt = (n: number | string | null | undefined): string => pesos(n);

export const horaActual = (): string =>
  new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

export const fechaActual = (): string =>
  new Date().toLocaleDateString('es-MX', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

/** Traduce el nombre interno de ERPNext al label en español para mostrar en UI */
export const MODOS_PAGO_DISPLAY: Record<string, string> = {
  'Cash':          'Efectivo',
  'Bank Draft':    'Tarjeta',
  'Wire Transfer': 'Transferencia',
};

export const fmtModoPago = (modo = ''): string =>
  MODOS_PAGO_DISPLAY[modo] || modo;

interface TicketLinea { qty: number | string; precio: number | string; }
type Pagos = Record<string, string | number>;
interface Cobro {
  total: number; totalQty: number; totalPagado: number;
  pendiente: number; cambio: number; importeOk: boolean;
}

// Redondeo a centavos ANTES de comparar, no al mostrar. Sin esto,
// `pendiente === 0` es una igualdad exacta de flotantes sobre qty*precio:
// con cantidades fraccionarias (pan por kilo) el pago exacto deja residuo
// tipo 5.5e-17, la pantalla pinta "$0.00 pendiente" y el botón Confirmar
// queda muerto — el clásico "a veces no me deja cobrar".
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Calcula los totales de un cobro de POS. Función pura — sin estado ni efectos. */
export const calcularCobro = (ticket: TicketLinea[] = [], pagos: Pagos = {}): Cobro => {
  const total       = round2(ticket.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.precio) || 0), 0));
  const totalQty    = ticket.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const totalPagado = round2(Object.values(pagos).reduce<number>((s, v) => s + (parseFloat(String(v)) || 0), 0));
  const pendiente   = round2(Math.max(0, total - totalPagado));
  const cambio      = round2(Math.max(0, totalPagado - total));
  const importeOk   = pendiente === 0 && totalPagado > 0;
  return { total, totalQty, totalPagado, pendiente, cambio, importeOk };
};

interface ConCodigo { item_code: string; 'custom_código_interno'?: string | null; custom_codigo_barras?: string | null; }

/** Producto cuyo código es EXACTAMENTE el tecleado o escaneado. Manda item_code (único); el código interno puede
 *  repetirse entre panes: si hay dos, no se adivina (null). «300» no agrega el 3001. */
export function buscarPorCodigo<T extends ConCodigo>(productos: T[], tecleado: string): T | null {
  const codigo = tecleado.trim().toLowerCase();
  if (!codigo) return null;
  const igual = (c?: string | null) => (c || '').trim().toLowerCase() === codigo;
  const directo = productos.find(p => igual(p.item_code));
  if (directo) return directo;
  // las velas Mi Alegría traen el MISMO código de barras en azul y rosa: con dos, la persona elige de la lista
  const internos = productos.filter(p => igual(p['custom_código_interno']) || igual(p.custom_codigo_barras));
  return internos.length === 1 ? internos[0] : null;
}

export const MAX_PIEZAS_CODIGO = 999;

/** «30*3001» → 30 piezas del 3001; «3001» → 1. Una cantidad de 0 o absurda da piezas 0: se avisa, no se agrega. */
export function leerCodigo(tecleado: string): { piezas: number; codigo: string } {
  const m = /^(\d+)\s*\*\s*(.*)$/.exec(tecleado.trim());
  if (!m) return { piezas: 1, codigo: tecleado.trim() };
  const piezas = Number(m[1]);
  return { piezas: piezas <= MAX_PIEZAS_CODIGO ? piezas : 0, codigo: m[2].trim() };
}

export interface PagosPOS { Efectivo: string; Tarjeta: string; Transferencia: string; }
export const PAGOS_VACIOS: PagosPOS = { Efectivo: '', Tarjeta: '', Transferencia: '' };

const aTexto = (n: number): string => (n > 0 ? String(round2(n)) : '');

/** Todo el total con una sola forma. Efectivo es como abre la ventana de cobro (igual que SICAR). */
export const pagarTodoCon = (metodo: keyof PagosPOS, total: number): PagosPOS => ({ ...PAGOS_VACIOS, [metodo]: aTexto(total) });

type MetodoPOS = keyof PagosPOS;
/** `saldo`: la forma que se llena sola con lo que falta (null = todas tecleadas). `antes`: de quién tomó el saldo. */
export interface RepartoPOS { pagos: PagosPOS; saldo: MetodoPOS | null; antes: MetodoPOS | null; }

const loQueFalta = (pagos: PagosPOS, total: number, sin: MetodoPOS | null): number =>
  total - (Object.keys(pagos) as MetodoPOS[]).reduce((s, m) => s + (m === sin ? 0 : parseFloat(pagos[m]) || 0), 0);

/** Botón de la forma de pago: todo ahí y las demás en 0. */
export const todoCon = (metodo: MetodoPOS, total: number): RepartoPOS =>
  ({ pagos: pagarTodoCon(metodo, total), saldo: metodo, antes: metodo === 'Efectivo' ? null : 'Efectivo' });

/** Clic en una casilla vacía: se lleva el saldo y la que lo tenía queda en 0; lo tecleado no se toca.
 *  Si lo tecleado ya cubre el total (billete de $200) es un cambio de forma: todo pasa a la nueva. */
export function pasarSaldo(r: RepartoPOS, metodo: MetodoPOS, total: number): RepartoPOS {
  if (parseFloat(r.pagos[metodo]) > 0) return r;
  const falta = round2(loQueFalta(r.pagos, total, r.saldo));
  if (falta <= 0) return todoCon(metodo, total);
  const pagos = { ...r.pagos, ...(r.saldo && { [r.saldo]: '' }), [metodo]: aTexto(falta) };
  return { pagos, saldo: metodo, antes: r.saldo };
}

/** Teclear una parte: el resto se va a la forma que lleva el saldo. 🔴 Sin esto, $50 con tarjeta sobre los $50
 *  prellenados de efectivo pediría dar $50 de cambio. */
export function teclearPago(r: RepartoPOS, metodo: MetodoPOS, valor: string, total: number): RepartoPOS {
  const pagos = { ...r.pagos, [metodo]: valor };
  const saldo = r.saldo === metodo ? r.antes : r.saldo;
  if (!saldo) return { pagos, saldo: null, antes: null };
  return { pagos: { ...pagos, [saldo]: aTexto(loQueFalta(pagos, total, saldo)) }, saldo, antes: r.saldo === metodo ? null : r.antes };
}

interface ProductoPOS extends ConCodigo { item_name: string; custom_departamento?: string | null; }

const sinAcentos = (s?: string | null): string => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Qué tanto le pega al nombre: 0 idéntico, 1 empieza así, 2 alguna palabra empieza así, 3 lo trae en medio. */
const parecido = (nombre: string, texto: string): number =>
  nombre === texto ? 0 : nombre.startsWith(texto) ? 1 : nombre.includes(` ${texto}`) ? 2 : 3;

/** El catálogo que se pinta: cada palabra debe salir en el nombre o en un código. Con texto, el que más le pega va primero
 *  («negr» → NEGRITOS antes que PASTEL SELVA NEGRA); empate: el nombre más corto. */
export function buscarProductos<T extends ProductoPOS>(productos: T[], tecleado: string, departamento = ''): T[] {
  const texto = sinAcentos(tecleado).replace(/\s+/g, ' ');
  const palabras = texto.split(' ').filter(Boolean);
  const encontrados = productos
    .filter(p => !departamento || (p.custom_departamento || '').toLowerCase().includes(departamento.toLowerCase()))
    .map(p => ({ p, nombre: sinAcentos(p.item_name) }))
    .filter(({ p, nombre }) => {
      const donde = `${nombre} ${sinAcentos(p.item_code)} ${sinAcentos(p['custom_código_interno'])} ${sinAcentos(p.custom_codigo_barras)}`;
      return palabras.every(w => donde.includes(w));
    });
  if (!texto) return encontrados.map(x => x.p);
  return encontrados
    .map(x => ({ ...x, puntos: sinAcentos(x.p.item_code) === texto ? -1 : parecido(x.nombre, texto) }))
    .sort((a, b) => a.puntos - b.puntos || a.nombre.length - b.nombre.length || a.nombre.localeCompare(b.nombre))
    .map(x => x.p);
}

/** Lo que agrega el Enter (y lo que se resalta). Código exacto primero; con letras, el que más le pega.
 *  🔴 Puros números = código: o es exacto o no se agrega nada. Un código mal leído no cobra otro pan. */
export function elegirProducto<T extends ProductoPOS>(productos: T[], tecleado: string, departamento = ''): T | null {
  const exacto = buscarPorCodigo(productos, tecleado);
  if (exacto) return exacto;
  if (!/\p{L}.*\p{L}/u.test(tecleado)) return null;   // al menos dos letras
  return buscarProductos(productos, tecleado, departamento)[0] ?? null;
}
