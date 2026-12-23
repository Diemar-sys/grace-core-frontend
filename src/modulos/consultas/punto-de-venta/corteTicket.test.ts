import { describe, expect, it } from 'vitest';
import { generarHTMLCorte, leerMonto, renglonesCorte, restar, retiroSugerido, ventasEnEfectivo, type Corte } from './corteTicket';

// ticket real de SANTUARIOS 22-dic: 4,380 + 300 + 2,714 = 7,394
const corte: Corte = {
  name: 'CORTE-2026-00001', caja: 'Grace POS - Santuarios', estado: 'Cerrado', desde: '', hasta: '2026-12-22 15:09:00.123456',
  hecho_por: 'Luis <b>', num_ventas: 80, total_ventas: 7394, fondo_anterior: 1500, entradas: 0, salidas: 120.5, queda_en_caja: 1500,
  nota: '', cuadra: true,
  pagos: [
    { forma: 'Efectivo', calculado: 5759.5, primer_contado: 5700, contado: 5729.5, diferencia: -30, retirado: 4229.5 },
    { forma: 'Transferencia', calculado: 300, primer_contado: 300, contado: 300, diferencia: 0, retirado: 300 },
    { forma: 'Tarjeta', calculado: 2714, primer_contado: 2714, contado: 2714, diferencia: 0, retirado: 2714 }],
  categorias: [{ categoria: 'PAN DULCE', piezas: 400, total: 7000 }, { categoria: 'VELAS', piezas: 2, total: 394 }],
  movimientos: [{ tipo: 'Salida', importe: 120.5, motivo: 'Garrafones' }],
};

describe('corte de caja', () => {
  it('vacío no es cero y la basura no pasa', () => {
    expect(leerMonto('')).toBeNull();
    expect(leerMonto('0')).toBe(0);
    expect(leerMonto('$1,234.50')).toBe(1234.5);
    for (const malo of ['-5', '1.234', '12a', '.', '1e3']) expect(leerMonto(malo)).toBeNull();
  });
  it('propone dejar el fondo, nunca un retiro negativo', () => {
    expect(retiroSugerido(5729.5, 1500)).toBe('4229.5');
    expect(retiroSugerido(900, 1500)).toBe('0');
    expect(restar(0.3, 0.1)).toBe(0.2);
  });
  it('ventas en efectivo: calculado sin fondo, entradas ni salidas, y vuelve a sumar', () => {
    expect(ventasEnEfectivo(corte)).toBe(4380);   // 5,759.50 − 1,500 + 120.50
    expect(ventasEnEfectivo({ ...corte, entradas: 200.3 })).toBe(4179.7);
  });
  it('ticket: totales por bloque, faltante con signo y categorías', () => {
    const r = renglonesCorte(corte);
    const bloque = (t: string) => { const i = r.indexOf(t); return r.slice(i + 1, i + 5); };
    expect(bloque('CONTADO')[3]).toEqual(['Total', '$8,743.50']);
    expect(bloque('DIFERENCIA')).toEqual([['Efectivo', '-$30.00'], ['Transferencia', '$0.00'], ['Tarjeta', '$0.00'], ['Total', '-$30.00']]);
    expect(bloque('RETIRADO')[3]).toEqual(['Total', '$7,243.50']);
    expect(r).toContainEqual(['  Garrafones', '-$120.50']);
    expect(r).toContainEqual(['VELAS (2)', '$394.00']);
    expect(r).not.toContain('OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL');
    expect(renglonesCorte({ ...corte, cuadra: false })).toContain('OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL');
  });
  it('el HTML escapa lo que viene de fuera', () => {
    expect(generarHTMLCorte(corte)).toContain('Luis &lt;b&gt;');
  });
});
