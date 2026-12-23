import { describe, expect, it } from 'vitest';
import { aplicarRealizado, avisoTocaRegreso, conSigno, filaRealizado } from './realizado';
import type { PanRealizado } from './frappePedidoVivo';

const pan = (o: Partial<PanRealizado> = {}): PanRealizado => ({
  item_code: '1001', producto: 'CONCHA', seccion: 'PAN MANTECA', por_charola: 12,
  deben: 300, realizadas: null, enviado: 0, capturado_por: null, capturado_a: null, ...o,
});

describe('filaRealizado', () => {
  it('sin captura no inventa diferencia ni lo que queda', () => {
    expect(filaRealizado(pan())).toEqual({ charolas: 25, piezas: 0, diferencia: null, quedan: null });
  });
  it('salieron de más: diferencia positiva; quedan = salió − enviado', () => {
    expect(filaRealizado(pan({ realizadas: 310, enviado: 260 }))).toMatchObject({ diferencia: 10, quedan: 50 });
  });
  it('salieron de menos: negativa', () => {
    expect(filaRealizado(pan({ realizadas: 280 })).diferencia).toBe(-20);
  });
  it('0 capturado NO es lo mismo que sin capturar', () => {
    expect(filaRealizado(pan({ realizadas: 0 }))).toMatchObject({ diferencia: -300, quedan: 0 });
  });
  it('charolas y piezas de lo que deben sacar, pastel sin charola', () => {
    expect(filaRealizado(pan({ deben: 80 }))).toMatchObject({ charolas: 6, piezas: 8 });
    expect(filaRealizado(pan({ deben: 7, por_charola: 1 }))).toMatchObject({ charolas: null, piezas: 7 });
  });
});

describe('conSigno / aplicarRealizado', () => {
  it('signo', () => { expect([conSigno(5), conSigno(-3), conSigno(0)]).toEqual(['+5', '−3', '0']); });
  it('solo cambia el pan guardado', () => {
    const lista = [pan(), pan({ item_code: '1003' })];
    const otra = aplicarRealizado(lista, { fecha: 'x', item_code: '1003', realizadas: 40, enviado: 2, capturado_por: 'Héctor', capturado_a: '7:10' });
    expect(otra[0]).toBe(lista[0]);
    expect(otra[1]).toMatchObject({ realizadas: 40, enviado: 2, capturado_por: 'Héctor' });
  });
});

describe('conAvisoExistencia', () => {
  it('aplica enviado y realizadas del aviso; sin cambios, la misma lista', async () => {
    const { conAvisoExistencia } = await import('./realizado');
    const lista = [pan(), pan({ item_code: '1003', realizadas: 10 })];
    expect(conAvisoExistencia(lista, { enviado: { X: 1 } })).toBe(lista);
    const otra = conAvisoExistencia(lista, { enviado: { '1003': 7 }, realizadas: { '1001': 20 } });
    expect(otra[0]).toMatchObject({ realizadas: 20, enviado: 0 });
    expect(otra[1]).toMatchObject({ realizadas: 10, enviado: 7 });
  });
});

describe('sobrante de camioneta (22-dic)', () => {
  it('🔴 QUEDAN suma lo de ayer que no se volvió a mandar (enviado ya viene neto)', () => {
    expect(filaRealizado(pan({ realizadas: 20, enviado: 0, sin_mandar: 2 })).quedan).toBe(22);
    expect(filaRealizado(pan({ realizadas: 20, enviado: 20 })).quedan).toBe(0);
  });
  it('🔴 un aviso de ENVIADO sobre un pan con regreso de ayer pide releer; sin regreso, no', () => {
    const panes = [pan({ item_code: 'A', regreso_ayer: 5 }), pan({ item_code: 'B' })];
    expect(avisoTocaRegreso(panes, { enviado: { A: 3 } })).toBe(true);
    expect(avisoTocaRegreso(panes, { enviado: { B: 3 } })).toBe(false);
    expect(avisoTocaRegreso(panes, {})).toBe(false);
  });
});
