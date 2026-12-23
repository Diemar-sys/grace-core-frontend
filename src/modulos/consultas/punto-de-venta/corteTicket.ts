/** PURO: tipos, cuentas de pantalla y ticket del corte de caja. El dinero lo calcula el servidor (corte_api.py). */
import { TENANT } from '../../../compartido/config/tenant';
import { cantidad, pesos } from '../../../compartido/utils/formato';
import { escHTML } from '../../../compartido/utils/print/escHTML';

export const FORMAS = ['Efectivo', 'Transferencia', 'Tarjeta'] as const;
export type Forma = typeof FORMAS[number];
export type Contado = Record<Forma, string>;

export interface Caja { caja: string; fondo: number; desde: string | null; corto: string | null; abierto: string | null; }
export interface PagoCorte { forma: Forma; calculado: number; primer_contado: number; contado: number; diferencia: number; retirado: number; }
export interface Corte {
  name: string; caja: string; estado: 'Contando' | 'Cerrado'; desde: string; hasta: string; hecho_por: string;
  num_ventas: number; total_ventas: number; fondo_anterior: number; entradas: number; salidas: number; queda_en_caja: number;
  nota: string; cuadra: boolean; pagos: PagoCorte[];
  categorias: { categoria: string; piezas: number; total: number }[];
  movimientos: { tipo: 'Entrada' | 'Salida'; importe: number; motivo: string }[];
}
export interface CorteResumen { name: string; caja: string; hasta: string; hecho_por: string; total_ventas: number; diferencia: number; descuadre: number; }

export const CONTADO_VACIO: Contado = { Efectivo: '', Transferencia: '', Tarjeta: '' };

/** Lo tecleado → pesos, o null si falta o no es un monto. Vacío NO es cero. */
export function leerMonto(texto: string): number | null {
  const limpio = texto.replace(/[$,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(limpio) ? Number(limpio) : null;
}

/** Resta en centavos: 0.3 − 0.1 no deja basura. */
export const restar = (a: number, b: number): number => (Math.round(a * 100) - Math.round(b * 100)) / 100;

/** Cuánto del efectivo calculado es de ventas (ya sin el cambio): lo demás es fondo y movimientos. */
export const ventasEnEfectivo = (c: Corte): number => {
  const calculado = c.pagos.find(p => p.forma === 'Efectivo')?.calculado ?? 0;
  return restar(restar(restar(calculado, c.fondo_anterior), c.entradas), -c.salidas);
};

/** 🔴 Forma por forma, nunca el neto: +20 en efectivo y −20 en tarjeta suman 0 y NO cuadran. */
export const noCuadran = <T extends { dif: number | null }>(filas: T[]): T[] => filas.filter(f => f.dif !== null && f.dif !== 0);

/** Se propone retirar todo menos el fondo. */
export const retiroSugerido = (efectivo: number, fondo: number): string => String(Math.max(0, restar(efectivo, fondo)));

export const nombreCaja = (caja: string): string => caja.replace(/^Grace POS - /, '');

export const fechaHora = (iso: string): string => iso
  ? new Date(iso.replace(' ', 'T').slice(0, 19)).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : 'el primer día';

/** Renglones del ticket: [izquierda, derecha], un título, o null = raya. Los comparten la térmica y el navegador. */
export type Renglon = [string, string] | string | null;
export function renglonesCorte(c: Corte): Renglon[] {
  const suma = (k: 'calculado' | 'contado' | 'diferencia' | 'retirado') =>
    c.pagos.reduce((s, p) => s + Math.round(p[k] * 100), 0) / 100;
  const bloque = (titulo: string, k: 'calculado' | 'contado' | 'diferencia' | 'retirado'): Renglon[] =>
    [null, titulo, ...c.pagos.map((p): Renglon => [p.forma, pesos(p[k])]), ['Total', pesos(suma(k))]];
  return [
    ['Caja', nombreCaja(c.caja)], ['Hizo el corte', c.hecho_por], ['Desde', fechaHora(c.desde)], ['Hasta', fechaHora(c.hasta)],
    ['Ventas', String(c.num_ventas)],
    null, 'EFECTIVO EN CAJA', ['Había en caja', pesos(c.fondo_anterior)], ['Entradas', pesos(c.entradas)], ['Salidas', pesos(-c.salidas)],
    ...c.movimientos.map((m): Renglon => [`  ${m.motivo}`, pesos(m.tipo === 'Salida' ? -m.importe : m.importe)]),
    ...bloque('CONTADO', 'contado'), ...bloque('CALCULADO', 'calculado'), ...bloque('DIFERENCIA', 'diferencia'), ...bloque('RETIRADO', 'retirado'),
    ['Queda en caja', pesos(c.queda_en_caja)],
    null, 'VENTAS POR CATEGORÍA', ...c.categorias.map((k): Renglon => [`${k.categoria} (${cantidad(k.piezas)})`, pesos(k.total)]),
    null, ['TOTAL VENTAS', pesos(c.total_ventas)],
    ...(c.cuadra ? [] : ['OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL']),
    ...(c.nota ? [null, `Nota: ${c.nota}`] : []),
  ];
}

export function generarHTMLCorte(c: Corte): string {
  const filas = renglonesCorte(c).map(r => r === null ? '<hr>'
    : typeof r === 'string' ? `<p>${escHTML(r)}</p>`
    : `<div><span>${escHTML(r[0])}</span><span>${escHTML(r[1])}</span></div>`).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/><title>${escHTML(c.name)}</title><style>
    body{font:12px 'Courier New',monospace;color:#111;max-width:300px;margin:0 auto;padding:8px}
    h1{font-size:17px;text-align:center;margin:0}h2{font-size:13px;text-align:center;margin:4px 0}
    p{text-align:center;font-weight:bold;margin:4px 0}hr{border:0;border-top:1px dashed #111}
    div{display:flex;justify-content:space-between;gap:8px;padding:1px 0}div span:last-child{white-space:nowrap}
  </style></head><body><h1>${escHTML(TENANT.nombreFull)}</h1><h2>CORTE DE CAJA ${escHTML(c.name)}</h2><hr>${filas}</body></html>`;
}
