/** Tipos, cuentas de pantalla y ticket del corte de caja. El dinero lo calcula el servidor (corte_api.py). */
import { TENANT } from '../../../compartido/config/tenant';
import { cantidad, pesos } from '../../../compartido/utils/formato';
import { escHTML } from '../../../compartido/utils/print/escHTML';
import { imprimirHTML } from '../../../compartido/utils/print/printUtils';
import { imprimirCorteTermico } from '../../../compartido/services/printService';

export const FORMAS = ['Efectivo', 'Transferencia', 'Tarjeta'] as const;
export type Forma = typeof FORMAS[number];
export type Contado = Record<Forma, string>;

export interface Caja { caja: string; desde: string | null; corto: string | null; abierto: string | null; }
export interface PagoCorte { forma: Forma; calculado: number; primer_contado: number; contado: number; diferencia: number; }
export interface Corte {
  name: string; caja: string; estado: 'Contando' | 'Cerrado'; desde: string; hasta: string; hecho_por: string;
  num_ventas: number; total_ventas: number; retiros: number;
  nota: string; cuadra: boolean; pagos: PagoCorte[];
  categorias: { categoria: string; piezas: number; total: number }[];
  impuestos: { impuesto: string; base: number; ieps: number; iva: number; total: number }[];
}
export interface Retiro { name: string; caja: string; importe: number; motivo: string; hecho_por: string; fecha: string; }
export interface CorteResumen { name: string; caja: string; hasta: string; hecho_por: string; total_ventas: number; diferencia: number; descuadre: number; }

export const CONTADO_VACIO: Contado = { Efectivo: '', Transferencia: '', Tarjeta: '' };

/** Lo tecleado → pesos, o null si falta o no es un monto. Vacío NO es cero. */
export function leerMonto(texto: string): number | null {
  const limpio = texto.replace(/[$,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(limpio) ? Number(limpio) : null;
}

/** Resta en centavos: 0.3 − 0.1 no deja basura. */
export const restar = (a: number, b: number): number => (Math.round(a * 100) - Math.round(b * 100)) / 100;

/** Efectivo de ventas (ya sin el cambio): lo que debe haber más lo que se retiró. */
export const ventasEnEfectivo = (c: Corte): number => {
  const calculado = c.pagos.find(p => p.forma === 'Efectivo')?.calculado ?? 0;
  return restar(calculado, -c.retiros);
};

/** 🔴 Forma por forma, nunca el neto: +20 en efectivo y −20 en tarjeta suman 0 y NO cuadran. */
export const noCuadran = <T extends { dif: number | null }>(filas: T[]): T[] => filas.filter(f => f.dif !== null && f.dif !== 0);

export const nombreCaja = (caja: string): string => caja.replace(/^Grace POS - /, '');

export const fechaHora = (iso: string): string => iso
  ? new Date(iso.replace(' ', 'T').slice(0, 19)).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : 'el primer día';

/** Base e impuesto de lo vendido, ya separados por el servidor. Vacío en cortes de antes del desglose. */
export const renglonesImpuesto = (c: Corte): [string, string][] => c.impuestos.flatMap((i): [string, string][] => [
  [i.ieps || i.iva ? `Base ${i.impuesto}` : i.impuesto, pesos(i.base)],
  ...(i.ieps ? [['IEPS 8%', pesos(i.ieps)] as [string, string]] : []),
  ...(i.iva ? [['IVA 16%', pesos(i.iva)] as [string, string]] : []),
]);

/** Renglones del ticket: [izquierda, derecha], un título, o null = raya. Los comparten la térmica y el navegador. */
export type Renglon = [string, string] | string | null;
export function renglonesCorte(c: Corte): Renglon[] {
  const suma = (k: 'calculado' | 'contado' | 'diferencia') =>
    c.pagos.reduce((s, p) => s + Math.round(p[k] * 100), 0) / 100;
  const bloque = (titulo: string, k: 'calculado' | 'contado' | 'diferencia'): Renglon[] =>
    [null, titulo, ...c.pagos.map((p): Renglon => [p.forma, pesos(p[k])]), ['Total', pesos(suma(k))]];
  return [
    ['Caja', nombreCaja(c.caja)], ['Hizo el corte', c.hecho_por], ['Desde', fechaHora(c.desde)], ['Hasta', fechaHora(c.hasta)],
    ['Ventas', String(c.num_ventas)],
    ...(c.retiros ? [['Retiros', pesos(-c.retiros)] as Renglon] : []),
    ...bloque('CONTADO', 'contado'), ...bloque('CALCULADO', 'calculado'), ...bloque('DIFERENCIA', 'diferencia'),
    null, 'VENTAS POR CATEGORÍA', ...c.categorias.map((k): Renglon => [`${k.categoria} (${cantidad(k.piezas)})`, pesos(k.total)]),
    ...(c.impuestos.length ? [null, 'VENTAS POR IMPUESTO', ...renglonesImpuesto(c)] : []),
    null, ['TOTAL VENTAS', pesos(c.total_ventas)],
    ...(c.cuadra ? [] : ['OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL']),
    ...(c.nota ? [null, `Nota: ${c.nota}`] : []),
  ];
}

/** El motivo sale solo aquí, no en el corte. */
export const renglonesRetiro = (r: Retiro): Renglon[] => [
  ['Caja', nombreCaja(r.caja)], ['Retiró', r.hecho_por], ['Fecha', fechaHora(r.fecha)], ['Motivo', r.motivo], null, ['RETIRÓ', pesos(r.importe)],
];

/** Respaldo del navegador cuando la térmica no contesta. */
export function generarHTMLTicket(titulo: string, folio: string, renglones: Renglon[]): string {
  const filas = renglones.map(r => r === null ? '<hr>'
    : typeof r === 'string' ? `<p>${escHTML(r)}</p>`
    : `<div><span>${escHTML(r[0])}</span><span>${escHTML(r[1])}</span></div>`).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/><title>${escHTML(folio)}</title><style>
    body{font:12px 'Courier New',monospace;color:#111;max-width:300px;margin:0 auto;padding:8px}
    h1{font-size:17px;text-align:center;margin:0}h2{font-size:13px;text-align:center;margin:4px 0}
    p{text-align:center;font-weight:bold;margin:4px 0}hr{border:0;border-top:1px dashed #111}
    div{display:flex;justify-content:space-between;gap:8px;padding:1px 0}div span:last-child{white-space:nowrap}
  </style></head><body><h1>${escHTML(TENANT.nombreFull)}</h1><h2>${escHTML(titulo)} ${escHTML(folio)}</h2><hr>${filas}</body></html>`;
}

/** Corte o retiro: a la térmica de esta computadora y, si no contesta, al navegador. */
export async function imprimirTicketCaja(titulo: string, folio: string, renglones: Renglon[]): Promise<void> {
  try { await imprimirCorteTermico(folio, renglones, titulo); }
  catch { imprimirHTML(generarHTMLTicket(titulo, folio, renglones)); }
}
