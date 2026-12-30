import { describe, expect, it } from 'vitest';
import { generarHTMLTicket, leerMonto, renglonesCorte, renglonesImpuesto, renglonesRetiro, restar, ventasEnEfectivo, type Corte } from './corteTicket';

// ticket real de SANTUARIOS 22-dic: 4,380 + 300 + 2,714 = 7,394
const corte: Corte = {
  name: 'CORTE-2026-00001', caja: 'Grace POS - Santuarios', estado: 'Cerrado', desde: '', hasta: '2026-12-22 15:09:00.123456',
  hecho_por: 'Luis <b>', num_ventas: 80, total_ventas: 7394, retiros: 120.5,
  nota: '', cuadra: true,
  pagos: [
    { forma: 'Efectivo', calculado: 4259.5, primer_contado: 4200, contado: 4229.5, diferencia: -30 },
    { forma: 'Transferencia', calculado: 300, primer_contado: 300, contado: 300, diferencia: 0 },
    { forma: 'Tarjeta', calculado: 2714, primer_contado: 2714, contado: 2714, diferencia: 0 }],
  categorias: [{ categoria: 'PAN DULCE', piezas: 400, total: 7000 }, { categoria: 'VELAS', piezas: 2, total: 394 }],
  impuestos: [{ impuesto: 'Tasa 0', base: 1000, ieps: 0, iva: 0, total: 1000 }, { impuesto: 'IEPS 8%', base: 5555.56, ieps: 444.44, iva: 0, total: 6000 },
    { impuesto: 'IVA 16%', base: 339.66, ieps: 0, iva: 54.34, total: 394 }],
};

describe('corte de caja', () => {
  it('vacío no es cero y la basura no pasa', () => {
    expect(leerMonto('')).toBeNull();
    expect(leerMonto('0')).toBe(0);
    expect(leerMonto('$1,234.50')).toBe(1234.5);
    for (const malo of ['-5', '1.234', '12a', '.', '1e3']) expect(leerMonto(malo)).toBeNull();
  });
  it('la resta no deja basura', () => {
    expect(restar(0.3, 0.1)).toBe(0.2);
  });
  it('ventas en efectivo: lo que debe haber más lo retirado', () => {
    expect(ventasEnEfectivo(corte)).toBe(4380);   // 4,259.50 + 120.50
  });
  it('ticket: totales por bloque, faltante con signo y categorías', () => {
    const r = renglonesCorte(corte);
    const bloque = (t: string) => { const i = r.indexOf(t); return r.slice(i + 1, i + 5); };
    expect(bloque('CONTADO')[3]).toEqual(['Total', '$7,243.50']);
    expect(bloque('DIFERENCIA')).toEqual([['Efectivo', '-$30.00'], ['Transferencia', '$0.00'], ['Tarjeta', '$0.00'], ['Total', '-$30.00']]);
    expect(r).toContainEqual(['Retiros', '-$120.50']);
    expect(JSON.stringify(r)).not.toMatch(/fondo|Había|RETIRADO|Queda en caja|Entradas/i);
    expect(JSON.stringify(renglonesCorte({ ...corte, retiros: 0 }))).not.toContain('Retiros');
    expect(r).toContainEqual(['VELAS (2)', '$394.00']);
    expect(r).not.toContain('OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL');
    expect(renglonesCorte({ ...corte, cuadra: false })).toContain('OJO: LAS CATEGORÍAS NO SUMAN EL TOTAL');
  });
  it('ticket: base e impuesto por separado y vuelven a sumar el total; un corte viejo no pinta el bloque', () => {
    const r = renglonesCorte(corte);
    const i = r.indexOf('VENTAS POR IMPUESTO');
    expect(r.slice(i + 1, i + 8)).toEqual([['Tasa 0', '$1,000.00'], ['Base IEPS 8%', '$5,555.56'], ['IEPS 8%', '$444.44'],
      ['Base IVA 16%', '$339.66'], ['IVA 16%', '$54.34'], null, ['TOTAL VENTAS', '$7,394.00']]);
    const suma = renglonesImpuesto(corte).reduce((s, [, m]) => s + Math.round(Number(m.replace(/[$,]/g, '')) * 100), 0);
    expect(suma / 100).toBe(corte.total_ventas);
    expect(renglonesCorte({ ...corte, impuestos: [] })).not.toContain('VENTAS POR IMPUESTO');
  });
  it('ticket del retiro: cuánto, quién y motivo', () => {
    const r = renglonesRetiro({ name: 'M1', caja: corte.caja, importe: 500.5, motivo: 'Agua', hecho_por: 'Eva', fecha: '2026-12-22 13:00:00' });
    expect(r).toContainEqual(['RETIRÓ', '$500.50']);
    expect(r).toContainEqual(['Retiró', 'Eva']);
    expect(r).toContainEqual(['Motivo', 'Agua']);
  });
  it('el HTML escapa lo que viene de fuera', () => {
    expect(generarHTMLTicket('CORTE DE CAJA', corte.name, renglonesCorte(corte))).toContain('Luis &lt;b&gt;');
  });
});
