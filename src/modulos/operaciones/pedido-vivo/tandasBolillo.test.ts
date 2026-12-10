import { describe, expect, it } from 'vitest';
import { aplicarTanda, casillasDeTandas, enCharolas, etiquetaTanda, piezasDeCharolas, sumaDestino, totalesPorTipo } from './tandasBolillo';
import type { BolilloVivo } from './frappePedidoVivo';

const items = [
  { item_code: '3001', nombre: 'BOLILLO', por_charola: 16 }, { item_code: '3002', nombre: 'TELERA', por_charola: 12 },
  { item_code: '3003', nombre: 'MINI BOLIL', por_charola: 30 }, { item_code: '3004', nombre: 'BAGUETS', por_charola: 4 },
];
const t = (tanda: number, total: string, piezas: Record<string, number> = {}) =>
  ({ tanda, tipo: 'X', segundo: '', horario: '', total, piezas });
const bol = (): BolilloVivo => ({
  items, totales: ['HORNEADO', 'CRECIDO', 'CRECIDO T', 'FRIO'],
  destinos: [
    { destino: 'P.REAL', tandas: [t(1, 'HORNEADO', { 3001: 48 }), t(2, 'CRECIDO', { 3003: 30 }), t(3, 'CRECIDO T', { 3001: 8 })] },
    { destino: 'MARTIN', tandas: [t(1, 'HORNEADO'), t(2, 'CRECIDO T', { 3001: 64, 3002: 48 })] },
  ],
});

describe('bolillo en vivo (10-dic)', () => {
  it('charolas → piezas: espejo del servidor (½ telera sí, ⅓ bolillo no, 0–999)', () => {
    expect(piezasDeCharolas('3', 16)).toBe(48);
    expect(piezasDeCharolas('1.5', 16)).toBe(24);
    expect(piezasDeCharolas('0.5', 12)).toBe(6);
    expect(piezasDeCharolas('1', 30)).toBe(30);
    expect(piezasDeCharolas('', 16)).toBe(0);
    for (const malo of ['0.3', '-1', 'abc', '1000', '1/3', '1.555']) expect(piezasDeCharolas(malo, 16)).toBeNull();
    expect(piezasDeCharolas('1', 0)).toBeNull();
  });

  it('piezas → charolas para enseñar', () => {
    expect(enCharolas(48, 16)).toBe('3');
    expect(enCharolas(24, 16)).toBe('1.5');
    expect(enCharolas(0, 16)).toBe('');
  });

  it('las casillas de bolillo de los destinos con tandas no se teclean en la rejilla; otro pan u OTROS sí', () => {
    const b = bol();
    const c = casillasDeTandas(b.destinos.map(d => d.destino).join(','), b.items.map(i => i.item_code).join(','));
    expect(c.size).toBe(2 * 4);
    expect(c.has('P.REAL|3001') && c.has('MARTIN|3004')).toBe(true);
    expect(c.has('P.REAL|1001') || c.has('OTROS|3001')).toBe(false);
    expect(casillasDeTandas('', '').size).toBe(0);
  });

  it('totales por tipo por el TOTAL de la tanda (no por la palabra) y G.TOTAL con todo', () => {
    const tt = totalesPorTipo(bol());
    expect(tt.HORNEADO).toEqual({ 3001: 48 });
    expect(tt.CRECIDO).toEqual({ 3003: 30 });
    expect(tt['CRECIDO T']).toEqual({ 3001: 72, 3002: 48 });
    expect(tt.FRIO).toEqual({});
    expect(tt['G.TOTAL']).toEqual({ 3001: 120, 3002: 48, 3003: 30 });
  });

  it('aplicarTanda cambia SOLO esa tanda de ese destino; 0 la borra; no muta', () => {
    const b = bol();
    const b2 = aplicarTanda(b, { destino: 'P.REAL', tanda: 1, item_code: '3002', piezas: 12 });
    expect(b2.destinos[0].tandas[0].piezas).toEqual({ 3001: 48, 3002: 12 });
    expect(b2.destinos[1]).toBe(b.destinos[1]);
    expect(b.destinos[0].tandas[0].piezas).toEqual({ 3001: 48 });
    const b3 = aplicarTanda(b2, { destino: 'P.REAL', tanda: 1, item_code: '3001', piezas: 0 });
    expect(b3.destinos[0].tandas[0].piezas).toEqual({ 3002: 12 });
    expect(sumaDestino(b3.destinos[0].tandas)).toEqual({ 3002: 12, 3003: 30, 3001: 8 });
  });

  it('etiqueta de la tanda', () => {
    expect(etiquetaTanda({ tipo: 'TABLA', segundo: 'CRECIDO', horario: '09:00' })).toBe('TABLA · CRECIDO 09:00');
    expect(etiquetaTanda({ tipo: 'HORNEADO', segundo: '', horario: '07:00' })).toBe('HORNEADO · 07:00');
    expect(etiquetaTanda({ tipo: '', segundo: '', horario: '' })).toBe('—');
  });
});
