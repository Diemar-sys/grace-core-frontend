import { describe, it, expect } from 'vitest';
import { cambioMientrasTanto, respaldoDePendientes, agruparPorSeccion, altoDelMarco, ALTO_MINIMO, diaDelPedido, hayQueAvisarAlSalir, aplicarCelda, puedeMandar, textoEstado, textoParte, aplicarAvisoTanda, marcarParte, diaSiguiente, esMiercoles, charolasYPiezas, colorDe, COLORES, nombreCorto, piezasDeTexto, piezasDelPan, vigentes } from './rejilla';
import type { Rejilla } from './frappePedidoVivo';

const pan = (item_code: string, seccion: string | null) => ({ item_code, producto: item_code, seccion, orden: null });

describe('agruparPorSeccion', () => {
  it('respeta el orden de llegada de secciones y panes', () => {
    const s = agruparPorSeccion([pan('1', 'MANTECA'), pan('2', 'FEITE'), pan('3', 'MANTECA')]);
    expect(s.map(x => x.nombre)).toEqual(['MANTECA', 'FEITE']);
    expect(s[0].panes.map(p => p.item_code)).toEqual(['1', '3']);
  });
  it('sin sección no se pierde: va a OTROS', () => {
    expect(agruparPorSeccion([pan('9', null)])[0].nombre).toBe('OTROS');
  });
});

describe('piezasDeTexto', () => {
  it('vacío es 0 (borrar la celda)', () => expect(piezasDeTexto('  ')).toBe(0));
  it('enteros 0–9999', () => { expect(piezasDeTexto('12')).toBe(12); expect(piezasDeTexto('9999')).toBe(9999); });
  it('rechaza lo que el servidor también rechaza', () => {
    for (const malo of ['-1', '1.5', 'abc', '10000', '1e3']) expect(piezasDeTexto(malo)).toBeNull();
  });
});

const rej = (): Rejilla => ({
  fecha: '2026-12-01', pedido: null, cerrado: false, editables: [], sitio: 's', yo: 'a', enviado: false, enviado_por: null, enviado_a: null, pendiente: false, puede_enviar: false, reabierto: false, puede_reabrir: false, grupos: {}, destinos: ['DELI', 'MARTIN'],
  panes: [], precios: {}, piezas: { DELI: { '1001': 3, '1002': 4 }, MARTIN: { '1001': 9 } }, totales: { DELI: 70, MARTIN: 90 },
});

describe('aplicarCelda', () => {
  it('cambia esa celda y el total de SU destino, nada más', () => {
    const g = rej();
    const n = aplicarCelda(g, { fecha: g.fecha, destino: 'DELI', item_code: '1001', piezas: 12, total: 160, pedido: 'PED-X', usuario: 'b' });
    expect(n.piezas).toEqual({ DELI: { '1001': 12, '1002': 4 }, MARTIN: { '1001': 9 } });
    expect(n.totales).toEqual({ DELI: 160, MARTIN: 90 });
    expect(n.pedido).toBe('PED-X');
    expect(g.piezas.DELI['1001']).toBe(3);              // no muta lo anterior (React no repintaría)
  });
  it('aviso SIN total (columna ajena, su $ no se ve): mueve piezas, no inventa total', () => {
    const n = aplicarCelda(rej(), { fecha: 'f', destino: 'MARTIN', item_code: '1001', piezas: 1, pedido: 'P', usuario: 'b' });
    expect(n.piezas.MARTIN['1001']).toBe(1);
    expect(n.totales).toEqual({ DELI: 70, MARTIN: 90 });
    expect('undefined' in n.totales).toBe(false);
  });
});

describe('vigentes', () => {
  const p = (usuario: string, celda: string, visto: number) => ({ fecha: 'f', usuario, nombre: usuario.toUpperCase(), celda, visto });
  it('olvida a quien no late en 25 s y junta por celda', () => {
    const { vivos, porCelda } = vigentes({ a: p('a', 'DELI|1', 0), b: p('b', 'DELI|1', 10_000), c: p('c', '', 20_000) }, 26_000);
    expect(vivos.map(v => v.usuario)).toEqual(['b', 'c']);
    expect([...porCelda].map(([k, ps]) => [k, ps.map(x => x.nombre)])).toEqual([['DELI|1', ['B']]]);   // c: en ninguna celda
  });
});

describe('colorDe / nombreCorto', () => {
  it('mismo usuario, mismo color, siempre en rango; usuarios distintos se reparten', () => {
    const us = ['Administrator', 'luis.th@grace.mx', 'diemar@grace.mx', 'deli@grace.local', 'admin.puertareal@grace.com'];
    for (const u of us) { expect(colorDe(u)).toBe(colorDe(u)); expect(colorDe(u)).toBeGreaterThanOrEqual(0); expect(colorDe(u)).toBeLessThan(COLORES); }
    expect(new Set(us.map(colorDe)).size).toBeGreaterThan(2);
  });
  it('nombre corto', () => {
    expect(nombreCorto('DIEGO GALVAN MARTINEZ')).toBe('DIEGO G.');
    expect(nombreCorto('Administrator')).toBe('Administrator');
  });
});

describe('diaDelPedido', () => {
  const a = (iso: string) => diaDelPedido(new Date(iso));
  it('de noche antes de medianoche: el de mañana', () => expect(a('2026-11-30T23:30:00')).toBe('2026-12-01'));
  it('pasada la medianoche (Luis terminó 00:11): el de HOY, no pasado mañana', () => expect(a('2026-12-01T00:11:00')).toBe('2026-12-01'));
  it('6:45 (el cierre viejo) ya NO cierra: sigue el de hoy (09-dic: cierre 9:00)', () => expect(a('2026-12-01T06:45:00')).toBe('2026-12-01'));
  it('8:59 todavía es el de hoy', () => expect(a('2026-12-01T08:59:00')).toBe('2026-12-01'));
  it('9:00 ya cerró: el de mañana', () => expect(a('2026-12-01T09:00:00')).toBe('2026-12-02'));
  it('fin de mes', () => expect(a('2026-11-30T09:00:00')).toBe('2026-12-01'));
});

describe('hayQueAvisarAlSalir', () => {
  const g = { reabierto: true, pendiente: true, puede_enviar: true };
  it('reabierto con cambios sin mandar, y yo lo puedo mandar: avisa', () => expect(hayQueAvisarAlSalir(g)).toBe(true));
  it('ya se volvió a mandar (o no cambió nada): no', () => expect(hayQueAvisarAlSalir({ ...g, pendiente: false })).toBe(false));
  it('no reabierto: no', () => expect(hayQueAvisarAlSalir({ ...g, reabierto: false })).toBe(false));
  it('DELI/P.REAL no mandan: a ellos no', () => expect(hayQueAvisarAlSalir({ ...g, puede_enviar: false })).toBe(false));
  it('sin rejilla: no', () => expect(hayQueAvisarAlSalir(null)).toBe(false));
});

describe('altoDelMarco', () => {
  it('pantalla de Diemar (1080 de alto, marco empieza en 420): llega a 16 px del borde', () =>
    expect(altoDelMarco(1080, 420)).toBe(644));
  it('si los filtros crecen, el marco se encoge lo mismo', () => expect(altoDelMarco(1080, 470)).toBe(594));
  it('ventana muy chica: no baja del mínimo', () => expect(altoDelMarco(500, 420)).toBe(ALTO_MINIMO));
  it('fracciones de px: hacia abajo (nunca se pasa del borde)', () => expect(altoDelMarco(1080, 420.6)).toBe(643));
});

describe('charolasYPiezas (04-dic, misma regla que el PDF de Telegram)', () => {
  it('charolas completas y lo que sobra', () => {
    expect(charolasYPiezas(60, 12)).toEqual([5, 0]);
    expect(charolasYPiezas(80, 12)).toEqual([6, 8]);
    expect(charolasYPiezas(84, 24)).toEqual([3, 12]);
    expect(charolasYPiezas(12, 24)).toEqual([0, 12]);
  });
  it('1, vacío o 0 por charola = pieza suelta (80 gansitos NO son 80 charolas)', () => {
    expect(charolasYPiezas(80, 1)).toEqual([null, 80]);
    expect(charolasYPiezas(80, 0)).toEqual([null, 80]);
    expect(charolasYPiezas(80, undefined)).toEqual([null, 80]);
  });
  it('piezasDelPan suma todas las columnas, también OTROS', () => {
    const g = { destinos: ['P.BOSQUE', 'DELI', 'OTROS'], piezas: { 'P.BOSQUE': { '1001': 24 }, DELI: { '1001': 12 }, OTROS: { '1001': 44 } } };
    expect(piezasDelPan(g, '1001')).toBe(80);
    expect(piezasDelPan(g, '9999')).toBe(0);
  });
});

describe('cola de salida — respaldo en la tablet (11-dic)', () => {
  const vacio = { estado: {}, texto: {}, antes: {} };
  it('respalda SOLO las pendientes (ámbar), con lo tecleado y el valor de antes', () => {
    const r = respaldoDePendientes(
      { estado: { 'DELI|1001': 'pendiente', 'DELI|1002': 'error', 'DELI|1003': 'guardando' },
        texto: { 'DELI|1001': '7', 'DELI|1002': 'x', 'DELI|1003': '5' }, antes: { 'DELI|1001': 12 } },
      { estado: { 'DELI|1|3001': 'pendiente' }, texto: { 'DELI|1|3001': '2' }, antes: {} });
    expect(r).toEqual({ celdas: { 'DELI|1001': { texto: '7', antes: 12 } }, tandas: { 'DELI|1|3001': { texto: '2', antes: 0 } } });
  });
  it('sin pendientes → null (se borra el respaldo)', () => {
    expect(respaldoDePendientes({ ...vacio, estado: { 'DELI|1001': 'error' } }, vacio)).toBeNull();
  });
  it('cambió mientras tanto: solo si había valor de antes y ya no es el mismo', () => {
    expect(cambioMientrasTanto(12, 12)).toBe(false);
    expect(cambioMientrasTanto(12, 24)).toBe(true);
    expect(cambioMientrasTanto(undefined, 24)).toBe(false);
  });
});

describe('mandar ≠ cerrar (14-dic)', () => {
  const g = { ...rej(), pedido: 'PED-1', puede_enviar: true };
  const mandado = { ...g, enviado: true, enviado_por: 'LUIS', enviado_a: '7:12' };
  it('nunca mandado y abierto: botón', () => expect(puedeMandar(g)).toBe(true));
  it('mandado sin cambios: sin botón (sería un PDF repetido)', () => expect(puedeMandar(mandado)).toBe(false));
  it('mandado y con cambios: botón', () => expect(puedeMandar({ ...mandado, pendiente: true })).toBe(true));
  it('cerrado, sin pedido, o DELI/P.REAL: sin botón', () => {
    expect(puedeMandar({ ...g, cerrado: true })).toBe(false);
    expect(puedeMandar({ ...g, pedido: null })).toBe(false);
    expect(puedeMandar({ ...g, puede_enviar: false })).toBe(false);
    expect(puedeMandar(null)).toBe(false);
  });
  it('píldora: mandado y abierto dice que se corrige hasta las 9; con cambios, que faltan; cerrado, cerrado', () => {
    expect(textoEstado(mandado)).toBe('Mandado 7:12 · LUIS · se corrige hasta las 9:00');
    expect(textoEstado({ ...mandado, pendiente: true })).toBe('Mandado 7:12 · LUIS · con cambios SIN MANDAR');
    expect(textoEstado({ ...mandado, cerrado: true })).toBe('Cerrado · mandado 7:12 · LUIS');
    expect(textoEstado({ ...g, cerrado: true })).toBe('Cerrado (9:00)');
    expect(textoEstado(g)).toBe('Abierto');
  });
  it('aplicarCelda prende «pendiente» solo si las piezas cambian', () => {
    const base = { ...mandado, piezas: { DELI: { '1001': 3 }, MARTIN: {} } };
    const c = { fecha: g.fecha, destino: 'DELI', item_code: '1001', total: 1, pedido: 'PED-1', usuario: 'b' };
    expect(aplicarCelda(base, { ...c, piezas: 3 }).pendiente).toBe(false);
    expect(aplicarCelda(base, { ...c, piezas: 5 }).pendiente).toBe(true);
    expect(aplicarCelda({ ...base, pendiente: true }, { ...c, piezas: 3 }).pendiente).toBe(true);   // solo un envío lo apaga
  });
});

describe('textoParte (16-dic: bolillo y pasteles aparte)', () => {
  const p = { abierta: true, cierre: '19:00', enviado: false, enviado_a: null, enviado_por: null, pendiente: false };
  it('sin mandar avisa que sale solo a su hora', () => {
    expect(textoParte(p)).toBe('Sin mandar · a las 19:00 sale solo');
  });
  it('mandado: se corrige hasta su hora; con cambios lo dice', () => {
    const m = { ...p, enviado: true, enviado_a: '17:40', enviado_por: 'LUIS' };
    expect(textoParte(m)).toBe('Mandado 17:40 · LUIS · se corrige hasta las 19:00');
    expect(textoParte({ ...m, pendiente: true })).toBe('Mandado 17:40 · LUIS · con cambios SIN MANDAR');
  });
  it('cerrado: con o sin envío', () => {
    expect(textoParte({ ...p, abierta: false })).toBe('Cerrado (19:00)');
    expect(textoParte({ ...p, abierta: false, enviado: true, enviado_a: '19:00', enviado_por: 'Administrator' }))
      .toBe('Cerrado · mandado 19:00 · Administrator');
  });
});

describe('pendiente de bolillo y pasteles (16-dic: mandado y corregido → «Mandar corrección»)', () => {
  const parte = { abierta: true, cierre: '19:00', enviado: true, enviado_por: 'LUIS', enviado_a: '17:00', pendiente: false };
  const g = (): Rejilla => ({
    fecha: '2026-12-24', pedido: 'PED-1', cerrado: false, editables: ['DELI'], sitio: 's', yo: 'luis',
    enviado: false, enviado_por: null, enviado_a: null, pendiente: false, puede_enviar: true, reabierto: false,
    puede_reabrir: false, grupos: {}, destinos: ['DELI'],
    panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 },
      { item_code: '2001', producto: 'PASTEL', seccion: 'PASTELES', orden: 2 }],
    piezas: { DELI: { '2001': 3 } }, precios: {}, totales: {},
    bolillo: { items: [{ item_code: '3001', nombre: 'BOLILLO', por_charola: 16 }], totales: [],
      destinos: [{ destino: 'DELI', tandas: [{ tanda: 1, tipo: 'HORNEADO', segundo: '', horario: '07:00', total: '', piezas: { '3001': 32 } }] }] },
    partes: { bolillo: { ...parte }, pasteles: { ...parte, cierre: '20:00', seccion: 'PASTELES' } },
  });
  it('tanda que cambia prende bolillo; la misma cifra no', () => {
    expect(aplicarAvisoTanda(g(), { destino: 'DELI', tanda: 1, item_code: '3001', piezas: 48 }).partes?.bolillo?.pendiente).toBe(true);
    expect(aplicarAvisoTanda(g(), { destino: 'DELI', tanda: 1, item_code: '3001', piezas: 32 }).partes?.bolillo?.pendiente).toBe(false);
  });
  it('un pastel que cambia prende pasteles (y no bolillo); otro pan no prende pasteles', () => {
    const c = { fecha: '2026-12-24', destino: 'DELI', pedido: 'PED-1', usuario: 'luis' };
    const r = aplicarCelda(g(), { ...c, item_code: '2001', piezas: 5 });
    expect(r.partes?.pasteles?.pendiente).toBe(true);
    expect(r.partes?.bolillo?.pendiente).toBe(false);
    expect(aplicarCelda(g(), { ...c, item_code: '1001', piezas: 5 }).partes?.pasteles?.pendiente).toBe(false);
    expect(aplicarCelda(g(), { ...c, item_code: '2001', piezas: 3 }).partes?.pasteles?.pendiente).toBe(false);
  });
  it('sin la parte ese día no inventa nada', () => {
    const x = { ...g(), partes: { bolillo: null, pasteles: null } };
    expect(marcarParte(x, 'pasteles')).toBe(x);
  });
});

describe('miércoles → jueves (16-dic: pasteles)', () => {
  it('esMiercoles y diaSiguiente, también fin de mes y de año', () => {
    expect(esMiercoles('2026-12-16')).toBe(true);
    expect(esMiercoles('2026-12-17')).toBe(false);
    expect(diaSiguiente('2026-12-16')).toBe('2026-12-17');
    expect(diaSiguiente('2026-12-31')).toBe('2027-01-01');
    expect(diaSiguiente('2026-02-28')).toBe('2026-03-01');
  });
});
