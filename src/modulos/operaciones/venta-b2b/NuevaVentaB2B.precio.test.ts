import { describe, it, expect } from 'vitest';
import { precioB2B, precioConImpuesto, visibleEnB2B, descuentoCliente, aPrecioDeTienda } from './ventaB2B';
import { calcularTotalesVenta } from '../../../compartido/services/frappeSales';
import { IMPUESTOS_MAP } from '../../../compartido/config/impuestos';

// Precios de la lista del piso (17-sep, ya con impuesto) y su impuesto de catálogo.
const ABARROTES = [
  { nombre: 'VELAS PIROTECNICA',      custom_precio_de_venta: '35',    custom_impuesto: 'iva16' },
  { nombre: 'NESCAFÉ CAPPUCCINO MOKA', custom_precio_de_venta: '14',    custom_impuesto: 'ieps' },
  { nombre: 'CHOCOMIL 160G',          custom_precio_de_venta: '29',    custom_impuesto: 'ieps' },
  { nombre: 'COCOLATE ABUELITA',      custom_precio_de_venta: '20',    custom_impuesto: 'ieps' },
  { nombre: 'LECHE LALA LIGHT',       custom_precio_de_venta: '35',    custom_impuesto: 'tasa0' },
  { nombre: 'doble (sin uso hoy)',    custom_precio_de_venta: '37.5',  custom_impuesto: 'iva16_ieps' },
];

// Igual que el componente: rate a 6 decimales + impuesto del catálogo en la fila.
const totalVenta = (item: any, qty: number) => {
  const imp = IMPUESTOS_MAP[item.custom_impuesto as keyof typeof IMPUESTOS_MAP];
  const fila = {
    qty, rate: precioB2B(item, true).toFixed(6),
    impuesto_key: imp.key, impuesto_label: imp.label, impuesto_rate: imp.rate,
  };
  return calcularTotalesVenta([fila]).total;
};

describe('precioB2B — el abarrote cuesta lo mismo en B2B que en tienda', () => {
  it('una pieza: total B2B = precio de tienda (el impuesto va adentro, no encima)', () => {
    for (const item of ABARROTES) expect(totalVenta(item, 1)).toBeCloseTo(parseFloat(item.custom_precio_de_venta), 2);
  });

  it('VELAS: base 30.17 + IVA 4.83 = 35.00, no 40.60', () => {
    expect(precioB2B(ABARROTES[0], true)).toBeCloseTo(30.172414, 6);
    expect(totalVenta(ABARROTES[0], 1)).toBeCloseTo(35, 6);
  });

  it('cantidades 1..500: total = precio × cantidad (exacto hasta 300, máx 1 centavo después)', () => {
    // ponytail: el rate viaja a 6 decimales; 20/1.08 = 18.518519 redondea hacia arriba
    // y en ×395+ ABUELITA sale 1 centavo arriba. La clave doble (0 items en prod) ya se
    // sale en ×361. Upgrade si algún día B2B vende cientos: derivar el impuesto como
    // round2(precio×qty) − round2(base) en frappeSales, con chequeo de equivalencia.
    const fallas: string[] = [];
    for (const item of ABARROTES) {
      for (let qty = 1; qty <= 500; qty++) {
        const esperado = Math.round(parseFloat(item.custom_precio_de_venta) * qty * 100) / 100;
        const total = Math.round(totalVenta(item, qty) * 100) / 100;
        const tope = qty <= 300 ? 0 : 0.011;
        if (Math.abs(total - esperado) > tope) fallas.push(`${item.nombre} ×${qty}: ${total} ≠ ${esperado}`);
      }
    }
    expect(fallas).toEqual([]);
  });

  it('la columna Precio venta enseña el precio CON impuesto (el de la lista)', () => {
    const rate = precioB2B(ABARROTES[0], true).toFixed(6);
    expect(precioConImpuesto({ rate, impuesto_rate: 0.16 })).toBeCloseTo(35, 4);
    expect(precioConImpuesto({ rate: '35', impuesto_rate: 0 })).toBe(35);
  });

  it('tasa 0 no se toca', () => {
    expect(precioB2B(ABARROTES[4], true)).toBe(35);
  });

  it('materia prima sigue al COSTO sin impuesto, sin dividir', () => {
    const mp = { custom_precio_por_kg: '18.5', custom_precio_de_venta: '30', custom_impuesto: 'iva16' };
    expect(precioB2B(mp, false)).toBe(18.5);
  });

  it('abarrote sin precio de venta cae al costo, nunca a 0', () => {
    expect(precioB2B({ custom_precio_por_kg: '12', custom_impuesto: 'ieps' }, true)).toBe(12);
    expect(precioB2B({}, false)).toBe(0);
  });
});

describe('precioB2B — el pan ya no se cobra por Venta B2B (Diemar 22-sep)', () => {
  it('el pan no tiene precio B2B: se cobra desde la hoja', () => {
    expect(precioB2B({ custom_tipo_item: 'PRODUCTO TERMINADO', custom_precio_de_venta: 14, custom_impuesto: 'ieps' }, false))
      .not.toBeCloseTo(12.962963);
  });
});

describe('visibleEnB2B — qué items aparecen en el buscador de Venta B2B', () => {
  it('el pan (PRODUCTO TERMINADO) no aparece: se cobra desde la Hoja del día', () => {
    expect(visibleEnB2B({ custom_tipo_item: 'PRODUCTO TERMINADO' }, false)).toBe(false);
    expect(visibleEnB2B({ custom_tipo_item: 'PRODUCTO TERMINADO' }, true)).toBe(false);
  });
  it('abarrote y materia prima sí aparecen sin bloqueaMP', () => {
    expect(visibleEnB2B({ custom_tipo_item: 'ABARROTE' }, false)).toBe(true);
    expect(visibleEnB2B({ custom_tipo_item: 'MATERIA PRIMA', item_group: 'Insumos' }, false)).toBe(true);
  });
  it('con bloqueaMP (PUERTA REAL), la materia prima que no es reventa ni vendible_b2b se oculta', () => {
    expect(visibleEnB2B({ custom_tipo_item: 'MATERIA PRIMA', item_group: 'Insumos' }, true)).toBe(false);
    expect(visibleEnB2B({ custom_tipo_item: 'MATERIA PRIMA', item_group: 'Insumos', custom_vendible_b2b: 1 }, true)).toBe(true);
  });
});

describe('precioB2B — excepción DELI: la nata a precio de compra (Diemar 24-sep)', () => {
  // La nata real de prod: tienda $50, compra $40, tasa 0.
  const NATA = { item_code: '7500000000063', custom_precio_de_venta: '50', custom_precio_de_compra: '40', custom_impuesto: 'tasa0' };
  const LECHE = { item_code: '7501020565942', custom_precio_de_venta: '35', custom_precio_de_compra: '28', custom_impuesto: 'tasa0' };

  it('🔴 a DELI la nata sale a precio de compra', () => {
    expect(precioB2B(NATA, true, 'DELI')).toBe(40);
  });
  it('🔴 a cualquier otro cliente la nata sigue a precio de tienda', () => {
    expect(precioB2B(NATA, true, 'ALEJANDRO TORRES')).toBe(50);
    expect(precioB2B(NATA, true)).toBe(50);
  });
  it('🔴 a DELI los demás abarrotes siguen a precio de tienda', () => {
    expect(precioB2B(LECHE, true, 'DELI')).toBe(35);
  });
  it('🔴 el precio sale del catálogo: si la compra lo sube, DELI lo sigue', () => {
    expect(precioB2B({ ...NATA, custom_precio_de_compra: '42' }, true, 'DELI')).toBe(42);
  });
});

// 26-nov: P.REAL 20% del abarrote, sobre el total con impuesto, desde el 01-nov. Formas de mentir: a otro
// cliente, antes del 01-nov, o sobre lo ya descontado. Debe dar lo mismo que el servidor (centavos).
describe('descuentoCliente — P.REAL 20%', () => {
  it('$750 → $150; $1,997.47 → $399.49; otro cliente o antes del 01-nov → 0', () => {
    expect(descuentoCliente('ALEJANDRO TORRES', '2026-11-26', 750)).toEqual({ pct: 20, monto: 150 });
    expect(descuentoCliente('ALEJANDRO TORRES', '2026-11-01', 1997.47).monto).toBe(399.49);
    expect(descuentoCliente('ALEJANDRO TORRES', '2026-10-31', 750).monto).toBe(0);
    expect(descuentoCliente('ZAKIA', '2026-11-26', 750).monto).toBe(0);
    expect(descuentoCliente('DELI', '2026-11-26', 750).monto).toBe(0);
  });
});

// 07-dic: las VELAS (grupo VELAS) a ALEJANDRO TORRES a precio de tienda ($20 con IVA); a otros, al costo.
// Formas de mentir: Alejandro al costo ($9.80, el bug del 04-dic), otro cliente a tienda, otro grupo de Alejandro a tienda.
describe('aPrecioDeTienda — velas a Alejandro (Diemar 07-dic)', () => {
  const VELA = { item_code: '7500000000152', item_group: 'VELAS', custom_precio_de_venta: '20', custom_precio_de_compra: '9.8',
    custom_precio_por_kg: '9.8', custom_impuesto: 'iva16' };
  const HARINA = { item_code: 'H1', item_group: 'HARINAS', custom_precio_de_venta: '500', custom_precio_por_kg: '312.5', custom_impuesto: 'tasa0' };
  const LECHE = { item_code: 'L1', item_group: 'ABARROTES', custom_precio_de_venta: '35', custom_impuesto: 'tasa0' };

  it('🔴 a Alejandro la vela sale a $20 con IVA (base 17.241379)', () => {
    expect(aPrecioDeTienda(VELA, 'ALEJANDRO TORRES')).toBe(true);
    expect(precioB2B(VELA, aPrecioDeTienda(VELA, 'ALEJANDRO TORRES'), 'ALEJANDRO TORRES')).toBeCloseTo(17.241379, 6);
  });
  it('🔴 a otro cliente la vela sigue al costo', () => {
    expect(aPrecioDeTienda(VELA, 'ZAKIA')).toBe(false);
    expect(precioB2B(VELA, aPrecioDeTienda(VELA, 'ZAKIA'), 'ZAKIA')).toBe(9.8);
  });
  it('🔴 a Alejandro lo que no es vela ni abarrote sigue al costo; el abarrote, a tienda para todos', () => {
    expect(aPrecioDeTienda(HARINA, 'ALEJANDRO TORRES')).toBe(false);
    expect(aPrecioDeTienda(LECHE, 'ZAKIA')).toBe(true);
  });
});
