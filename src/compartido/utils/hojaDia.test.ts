import { describe, it, expect } from 'vitest';
import { bloquesDeHoja, cambiosEnviado, columnasDeHoja, conDescuento, conExistencia, conPedidoVivo, quedanDe, totalCapturado } from './hojaDia';
import type { Hoja, RenglonHoja } from '../services/frappeHoja';

const r = (item_code: string, categoria: string, enviado: number, precio: number): RenglonHoja => ({
  item_code, producto: item_code, departamento: 'PAN DULCE', categoria, impuesto: 'ieps',
  pedido: enviado, enviado, merma: 0, precio, importe: enviado * precio,
});

describe('hojaDia — la hoja con el acomodo del Excel', () => {
  it('agrupa por categoría en el orden del servidor, con subtotal', () => {
    const b = bloquesDeHoja([r('A', 'PAN MANTECA', 2, 10), r('B', 'PAN MANTECA', 1, 5), r('C', 'GALLETA', 3, 1)]);
    expect(b.map(x => [x.categoria, x.renglones.length, x.subtotal])).toEqual([['PAN MANTECA', 2, 25], ['GALLETA', 1, 3]]);
  });
  it('🔴 el total usa lo tecleado, no lo guardado', () => {
    expect(totalCapturado([r('A', 'X', 2, 14)], { A: '30' })).toBe(420);
  });
  it('lo vacío o basura cuenta 0, no NaN', () => {
    expect(totalCapturado([r('A', 'X', 2, 14)], { A: 'abc' })).toBe(0);
  });
  it('🔴 solo manda lo que cambió y nunca un precio', () => {
    const c = cambiosEnviado([r('A', 'X', 2, 14), r('B', 'X', 5, 3)], { A: '2', B: '7' });
    expect(c).toEqual([{ item_code: 'B', enviado: 7 }]);
    expect(Object.keys(c[0])).not.toContain('precio');
  });
  it('centavos half-up', () => {
    expect(totalCapturado([r('A', 'X', 0, 3.335)], { A: '3' })).toBe(10.01);
  });
  // 23-sep: el acomodo del dibujo de Diemar, no el orden en que llegan
  it('🔴 reparte en las 4 columnas del Excel, sin importar el orden de llegada', () => {
    const b = ['PAN CONCHA', 'PASTELES', 'PIZZERIA', 'PAN MANTECA', 'PAN RELLENO', 'GALLETAS', 'PAN BLANCO']
      .map(categoria => ({ categoria, renglones: [] }));
    expect(columnasDeHoja(b).map(col => col.map(x => x.categoria))).toEqual([
      ['PAN MANTECA', 'PAN CONCHA'],
      ['PIZZERIA', 'PAN RELLENO'],
      ['GALLETAS'],
      ['PASTELES', 'PAN BLANCO'],
    ]);
  });
  it('🔴 una categoría fuera del acomodo no se esconde: va al final de la última columna', () => {
    const cols = columnasDeHoja([{ categoria: 'PAN NUEVO', renglones: [] }, { categoria: 'PASTELES', renglones: [] }]);
    expect(cols[3].map(x => x.categoria)).toEqual(['PASTELES', 'PAN NUEVO']);
  });
  // 23-sep: la camioneta casi nunca lleva pizza — fuera, salvo que ese día sí lleve
  it('🔴 camioneta sin pizza; con pizza pedida o enviada, sí sale', () => {
    const b = (categoria: string, ...rs: RenglonHoja[]) => ({ categoria, renglones: rs });
    const cats = (cols: { categoria: string }[][]) => cols.flat().map(x => x.categoria);
    const sinPizza = [b('PAN FEITE', r('A', 'PAN FEITE', 1, 1)), b('PIZZERIA', r('P', 'PIZZERIA', 0, 90))];
    expect(cats(columnasDeHoja(sinPizza, true))).toEqual(['PAN FEITE']);
    expect(cats(columnasDeHoja(sinPizza))).toEqual(['PAN FEITE', 'PIZZERIA']);   // destino normal: sí
    const enviada = [b('PIZZERIA', r('P', 'PIZZERIA', 2, 90))];
    expect(cats(columnasDeHoja(enviada, true))).toEqual(['PIZZERIA']);
    const pedida = [b('PIZZERIA', { ...r('P', 'PIZZERIA', 0, 90), pedido: 1 })];
    expect(cats(columnasDeHoja(pedida, true))).toEqual(['PIZZERIA']);
  });
});

// 23-sep: semana del estado de cuenta, lunes a domingo, en fecha LOCAL
import { semanaDe } from './hojaDia';
describe('semanaDe', () => {
  it('🔴 miércoles, domingo y lunes caen en la misma semana (lunes a domingo)', () => {
    expect(semanaDe('2026-09-23')).toEqual({ desde: '2026-09-21', hasta: '2026-09-27' });
    expect(semanaDe('2026-09-27')).toEqual({ desde: '2026-09-21', hasta: '2026-09-27' });
    expect(semanaDe('2026-09-21')).toEqual({ desde: '2026-09-21', hasta: '2026-09-27' });
  });
  it('🔴 moverse una semana atrás y adelante, cruzando mes y año', () => {
    expect(semanaDe('2026-09-21', -1)).toEqual({ desde: '2026-09-14', hasta: '2026-09-20' });
    expect(semanaDe('2026-09-28', 1)).toEqual({ desde: '2026-10-05', hasta: '2026-10-11' });
    expect(semanaDe('2026-12-30')).toEqual({ desde: '2026-12-28', hasta: '2027-01-03' });
  });
});

import { conTecleado, sinTecleado } from './hojaDia';
describe('borrador de la hoja (lo tecleado sin guardar)', () => {
  it('guarda por fecha y destino sin pisar al vecino', () => {
    let b = conTecleado({}, '2026-09-25', 'DELI', 'enviado', '1047', '30');
    b = conTecleado(b, '2026-09-25', 'ZAKIA', 'enviado', '1047', '5');
    b = conTecleado(b, '2026-09-25', 'DELI', 'enviado', '1016', '2');
    expect(b).toEqual({ '2026-09-25': { DELI: { enviado: { 1047: '30', 1016: '2' } }, ZAKIA: { enviado: { 1047: '5' } } } });
  });

  it('quitar poda hasta dejar {} (el hook borra el renglón de IndexedDB con null)', () => {
    const b = conTecleado({}, '2026-09-25', 'DELI', 'enviado', '1047', '30');
    expect(sinTecleado(b, '2026-09-25', 'DELI', ['enviado'])).toEqual({});
  });

  it('quitar un campo deja el otro', () => {
    let b = conTecleado({}, 'f', 'MARTIN', 'enviado', '1047', '30');
    b = conTecleado(b, 'f', 'MARTIN', 'merma', '1047', '1');
    expect(sinTecleado(b, 'f', 'MARTIN', ['enviado'])).toEqual({ f: { MARTIN: { merma: { 1047: '1' } } } });
  });

  it('sin nada que quitar devuelve el mismo objeto (no re-renderiza)', () => {
    const b = conTecleado({}, 'f', 'DELI', 'enviado', '1047', '30');
    expect(sinTecleado(b, 'f', 'DELI', ['merma'])).toBe(b);
    expect(sinTecleado(b, 'f', 'ZAKIA', ['enviado'])).toBe(b);
  });
});

import { rondaPorGuardar } from './hojaDia';
describe('rondaPorGuardar (Guardar todo)', () => {
  const d = (destino: string, estado: any) => ({ destino, estado }) as any;
  it('manda lo que se captura, aparta lo que ya salió o se cobró, y no toca lo desconocido', () => {
    const dia = { DELI: { enviado: { 1047: '30', 1016: '' } }, MARTIN: { enviado: { 1047: '5' } },
      ISMA: { enviado: { 1047: '1' } }, FANTASMA: { enviado: { 1047: '9' } }, MILA: { merma: { 1047: '2' } } };
    const r = rondaPorGuardar(dia, [d('DELI', 'sin_confirmar'), d('MARTIN', 'en_ruta'), d('ISMA', 'confirmado'), d('MILA', 'sin_capturar')]);
    expect(r.capturas).toEqual({ DELI: [{ item_code: '1016', enviado: 0 }, { item_code: '1047', enviado: 30 }] });
    expect(r.fijos.sort()).toEqual(['ISMA', 'MARTIN']);
  });
  it('12-oct: lo tecleado de una camioneta que ya regresó no se manda NI se tira (va en su paso 3)', () => {
    const r = rondaPorGuardar({ MARTIN: { enviado: { 1001: '20' } } }, [d('MARTIN', 'regreso')]);
    expect(r).toEqual({ capturas: {}, fijos: [] });
  });
  it('sin borrador del día no hay ronda', () => {
    expect(rondaPorGuardar(undefined, [])).toEqual({ capturas: {}, fijos: [] });
  });
});


import { estadoEnviado, totalesPorDepartamento } from './hojaDia';
describe('estadoEnviado (color de ENVIADO contra PEDIDO, 08-oct)', () => {
  it('menos = falta, igual = exacto, más = de más; sin pedido ni envío no pinta', () => {
    expect(estadoEnviado(12, 10)).toBe('falta');
    expect(estadoEnviado(12, 0)).toBe('falta');      // pedido y nada enviado: falta, no neutro
    expect(estadoEnviado(12, 12)).toBe('exacto');
    expect(estadoEnviado(12, 13)).toBe('demas');
    expect(estadoEnviado(0, 5)).toBe('demas');       // sin pedido y se mandó: de más
    expect(estadoEnviado(0, 0)).toBeNull();
  });
});

describe('totalesPorDepartamento (08-oct)', () => {
  const r = (item_code: string, departamento: string, pedido: number, enviado: number, precio: number): RenglonHoja =>
    ({ item_code, producto: item_code, departamento, categoria: 'X', impuesto: '', pedido, enviado, merma: 0, precio, importe: 0 });
  // desordenados a propósito: el orden de salida lo pone ORDEN_DEPARTAMENTOS, no el de llegada
  const renglones = [
    r('2001', 'REPOSTERIA', 1, 1, 150), r('1001', 'PANQUELERIA', 12, 12, 12),
    r('3001', 'PAN BLANCO', 160, 144, 2.5), r('1052', 'PAN DULCE', 6, 6, 12),
    r('1053', 'PAN DULCE', 18, 0, 12), r('5001', 'PIZZERIA', 0, 2, 45),
    r('1099', 'PAN DULCE', 0, 0, 12),               // ni pedido ni enviado: no cuenta
    r('6001', 'BOCADILLOS', 0, 0, 10),               // depto solo con renglones en 0: no sale con 0 · 0 · $0
  ];

  it('suma piezas e importe por departamento en el orden de Diemar; PIZZERIA al final', () => {
    expect(totalesPorDepartamento(renglones, {})).toEqual([
      { departamento: 'PAN DULCE',   pedido: 24,  enviado: 6,   importe: 72 },
      { departamento: 'PAN BLANCO',  pedido: 160, enviado: 144, importe: 360 },
      { departamento: 'REPOSTERIA',  pedido: 1,   enviado: 1,   importe: 150 },
      { departamento: 'PANQUELERIA', pedido: 12,  enviado: 12,  importe: 144 },
      { departamento: 'PIZZERIA',    pedido: 0,   enviado: 2,   importe: 90 },
    ]);
  });

  it('usa lo TECLEADO sin guardar, como totalCapturado', () => {
    const [dulce] = totalesPorDepartamento(renglones, { '1053': '18' });
    expect(dulce).toEqual({ departamento: 'PAN DULCE', pedido: 24, enviado: 24, importe: 288 });
  });

  it('la suma de los departamentos da EXACTO el total de la hoja (con centavos)', () => {
    const conCentavos = [...renglones, r('1022', 'PAN DULCE', 7, 7, 3.33), r('3003', 'PAN BLANCO', 3, 3, 0.35)];
    const deptos = totalesPorDepartamento(conCentavos, {});
    const suma = Math.round(deptos.reduce((s, d) => s + d.importe, 0) * 100) / 100;
    expect(suma).toBe(totalCapturado(conCentavos, {}));
  });
});

import { ticketDeHoja } from './hojaDia';
describe('ticketDeHoja (14-oct: lo que se lleva el destino)', () => {
  it('🔴 solo lo enviado, importe = enviado × $ y total = redondear la suma', () => {
    const t = ticketDeHoja([
      { ...r('1003', 'PAN MANTECA', 20, 12), merma: 5 },   // la merma NO resta: es lo que SALIÓ
      { ...r('1004', 'PAN MANTECA', 0, 12), pedido: 30 }, // pedido sin enviar: no va
      r('1005', 'PAN MANTECA', 3, 8.335),                 // 25.005 → 25.01 (half-up)
    ]);
    expect(t.filas).toEqual([
      { producto: '1003', piezas: 20, precio: 12, importe: 240 },
      { producto: '1005', piezas: 3, precio: 8.335, importe: 25.01 },
    ]);
    expect(t.piezas).toBe(23);
    expect(t.total).toBe(265.01);
    expect(t.descuento).toBe(0);
  });
  it('🔴 23-oct: con descuento (DELI 40%) el total es lo que se cobra, como el aviso de «Cobrar»', () => {
    const t = ticketDeHoja([r('1003', 'CONCHA', 363, 14)], 0.4);   // 363 × $14 = $5,082
    expect(t.subtotal).toBe(5082);
    expect(t.descuento).toBe(2032.8);
    expect(t.total).toBe(3049.2);
    expect(t.descuento_pct).toBe(0.4);
  });
});

describe('conDescuento (15-oct, DELI 40% / ZAKIA 20%)', () => {
  it('🔴 el ejemplo de Diemar: $5,082 con 40% → −$2,032.80, se deben $3,049.20', () => {
    expect(conDescuento(5082, 0.4)).toEqual({ descuento: 2032.8, seDebe: 3049.2 });
  });
  it('🔴 redondea al centavo (20% de $1.03 = 0.206 → 0.21), igual que el servidor', () => {
    expect(conDescuento(1.03, 0.2)).toEqual({ descuento: 0.21, seDebe: 0.82 });
  });
  it('sin descuento cobra el total', () => {
    expect(conDescuento(420, 0)).toEqual({ descuento: 0, seDebe: 420 });
  });
});

import { ajustesALoQueLlego } from './hojaDia';
describe('ajustesALoQueLlego (05-nov: LLEGÓ → ENVIADO)', () => {
  const base = r('DONA', 'DONAS', 25, 14);
  const conLlego = (x: Partial<RenglonHoja>): RenglonHoja => ({ ...base, ...x });
  it('pone lo ANOTADO cuando no cuadra con lo enviado; lo que cuadra no se toca', () => {
    const renglones = [conLlego({ item_code: 'A', enviado: 25, llego: 20 }), conLlego({ item_code: 'B', enviado: 12, llego: 12 }),
      conLlego({ item_code: 'C', enviado: 10, llego: 11 })];
    expect(ajustesALoQueLlego(renglones, {})).toEqual([{ item_code: 'A', llego: 20 }, { item_code: 'C', llego: 11 }]);
  });
  it('lo supuesto, lo no anotado y el bolillo no se ajustan', () => {
    const renglones = [conLlego({ item_code: 'S', enviado: 25, llego: 20, llego_supuesto: true }),
      conLlego({ item_code: 'N', enviado: 25, llego: null }), conLlego({ item_code: 'BOL', enviado: 300, llego: 280, de_bolillo: true })];
    expect(ajustesALoQueLlego(renglones, {})).toEqual([]);
  });
  it('compara contra lo TECLEADO si hay: ya tecleado igual a lo que llegó = nada que ajustar', () => {
    const renglones = [conLlego({ item_code: 'A', enviado: 25, llego: 20 }), conLlego({ item_code: 'B', enviado: 20, llego: 20 })];
    expect(ajustesALoQueLlego(renglones, { A: '20', B: '22' })).toEqual([{ item_code: 'B', llego: 20 }]);
  });
  it('llegó 0 también se ajusta (no es «no anotó»)', () => {
    expect(ajustesALoQueLlego([conLlego({ item_code: 'A', enviado: 5, llego: 0 })], {})).toEqual([{ item_code: 'A', llego: 0 }]);
  });
});

describe('conPedidoVivo — el PEDIDO cambia en la Hoja por socket (11-dic)', () => {
  const hoja = (): Hoja => ({
    destino: 'P.BOSQUE', clave_destino: 'PBOSQUE', camioneta: false, etapa: '', total: 50, comision: 0, se_debe: 50,
    factura: null, a_favor: 0, renglones: [r('A', 'PAN MANTECA', 2, 10), r('B', 'PAN MANTECA', 3, 10)],
  } as Hoja);

  it('copia solo el pedido de ese pan; enviado, importe y totales intactos', () => {
    const h = hoja();
    const n = conPedidoVivo(h, { clave_destino: 'PBOSQUE', item_code: 'B', piezas: 12 })!;
    expect(n.renglones[1]).toEqual({ ...h.renglones[1], pedido: 12 });
    expect(n.renglones[0]).toBe(h.renglones[0]);
    expect(n.total).toBe(50);
    expect(h.renglones[1].pedido).toBe(3);                 // no muta la de pantalla
  });

  it('otro destino no toca nada', () => {
    const h = hoja();
    expect(conPedidoVivo(h, { clave_destino: 'DELI', item_code: 'B', piezas: 12 })).toBe(h);
  });

  it('sin clave (servidor viejo) no toca nada', () => {
    const h = { ...hoja(), clave_destino: undefined };
    expect(conPedidoVivo(h, { item_code: 'B', piezas: 12 })).toBe(h);
  });

  it('pan que la Hoja no trae → null (releer completa)', () => {
    expect(conPedidoVivo(hoja(), { clave_destino: 'PBOSQUE', item_code: 'NUEVO', piezas: 5 })).toBeNull();
  });
});


describe('17-dic: existencia de producción realizada', () => {
  const base = { destino: 'DELI', camioneta: false, etapa: '' as const, renglones: [], total: 0, comision: 0, se_debe: 0,
    a_favor: 0, factura: null, existencia: { A: { realizadas: 50, enviado: 30 }, B: { realizadas: null, enviado: 0 } } };
  it('conExistencia aplica solo panes con tope y sin cambios devuelve la misma hoja', () => {
    expect(conExistencia(base, { fecha: 'x', enviado: { Z: 9 } })).toBe(base);
    const h = conExistencia(base, { fecha: 'x', enviado: { A: 35 }, realizadas: { B: 12 } });
    expect(h.existencia).toEqual({ A: { realizadas: 50, enviado: 35 }, B: { realizadas: 12, enviado: 0 } });
    expect(base.existencia.A.enviado).toBe(30);                          // no muta la anterior
  });
  it('quedanDe: lo de los demás es total − lo guardado aquí', () => {
    expect(quedanDe({ realizadas: 50, enviado: 30 }, 10, 10)).toBe(20);
    expect(quedanDe({ realizadas: 50, enviado: 30 }, 10, 31)).toBe(-1);
    expect(quedanDe({ realizadas: null, enviado: 0 }, 0, 0)).toBe('sin');
    expect(quedanDe(undefined, 0, 5)).toBeNull();
  });
});

import { diaCorto } from './hojaDia';
describe('día de la última salida (22-dic, gris del Pedido en vivo)', () => {
  it('día corto, sin brinco de zona', () => {
    expect(diaCorto('2026-12-18')).toBe('vie');
    expect(diaCorto('2026-12-21')).toBe('lun');
  });
});

describe('tecleadoEnOtros (22-dic: Ex:N ve la ronda sin guardar)', () => {
  it('🔴 suma lo tecleado de los OTROS menos lo que tenían guardado, neto de lo que regresó ayer; el actual no cuenta', async () => {
    const { tecleadoEnOtros } = await import('./hojaDia');
    const ex = { A: { realizadas: 20, enviado: 5, destinos: { ISMA: [3, 5], DELI: [2, 0] } } } as any;
    const capturas = {
      DELI: [{ item_code: 'A', enviado: 6 }],                   // 6 − 2 guardados = +4
      ISMA: [{ item_code: 'A', enviado: 8 }],                   // neto 3 − neto 0 = +3
      MARTIN: [{ item_code: 'A', enviado: 1 }, { item_code: 'Z', enviado: 9 }],   // +1; Z sin tope no cuenta
    };
    expect(tecleadoEnOtros(capturas, 'MARTIN', ex)).toEqual({ A: 7 });
    expect(tecleadoEnOtros(capturas, 'DELI', ex)).toEqual({ A: 4 });
    expect(tecleadoEnOtros(capturas, 'DELI', undefined)).toEqual({});
  });
});
