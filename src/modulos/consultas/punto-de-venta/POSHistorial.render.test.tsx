import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ getVentaDetalle: vi.fn() }));
vi.mock('../../../compartido/services/frappePOS', () => ({ posService: s }));
import POSHistorial, { type Venta } from './POSHistorial';

const v = (n: number, extra: Partial<Venta> = {}): Venta => ({ name: `ACC-SINV-2026-0${n}`, customer: 'Público en General', grand_total: n, creation: '2026-12-23 11:31:00.123',
  docstatus: 1, formas: ['Efectivo', 'Tarjeta'], piezas: 3, custom_corte_caja: null, ...extra });
const detalle = (name: string) => ({ name, vendio: 'Ana', total: 50, cambio: 150, pagos: [{ forma: 'Efectivo', monto: 200 }],
  items: [{ item_code: '1', item_name: `PAN ${name.slice(-4)}`, qty: 2, rate: 25, amount: 50 }] });
const onCancelarVenta = vi.fn();
const pintar = (ventas: Venta[], num = ventas.length) => render(<POSHistorial ventasHoy={ventas} loadingHist={false} rangoInicio="2026-12-23" rangoFin="2026-12-23"
  setRangoInicio={vi.fn()} setRangoFin={vi.fn()} loadingReporte={false} setHoy={vi.fn()} setEstaSemana={vi.fn()} setEsteMes={vi.fn()}
  onAbrirCorte={null} puedeCancel onCancelarVenta={onCancelarVenta}
  datosReporte={{ total_ventas: 200, num_transacciones: num, por_forma_pago: [{ forma_pago: 'Tarjeta', total: 50 }], por_departamento: [{ departamento: 'VELAS', total: 200, cantidad: 4 }] }} />);

beforeEach(() => { vi.clearAllMocks(); s.getVentaDetalle.mockImplementation((n: string) => Promise.resolve(detalle(n))); });
afterEach(cleanup);

describe('POSHistorial', () => {
  it('abre con la última venta; al elegir otra cambia el ticket y se cancela ESA', async () => {
    pintar([v(1268), v(1267)]);
    expect(await screen.findByText('PAN 1268')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /#1267/ }));
    expect(await screen.findByText('PAN 1267')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar venta' }));
    expect(onCancelarVenta).toHaveBeenCalledWith('ACC-SINV-2026-01267');
  });
  it('🔴 clics rápidos: la respuesta tardía de la anterior no pisa el ticket elegido', async () => {
    let tarde: (d: unknown) => void = () => {};
    s.getVentaDetalle.mockImplementationOnce(() => new Promise(r => { tarde = r; }));
    pintar([v(1268), v(1267)]);
    fireEvent.click(screen.getByRole('button', { name: /#1267/ }));
    await screen.findByText('PAN 1267');
    tarde(detalle('ACC-SINV-2026-01268'));
    await waitFor(() => expect(screen.queryByText('PAN 1268')).toBeNull());
    expect(screen.getByText('PAN 1267')).toBeTruthy();
  });
  it('cancelada o ya cortada: sin botón de cancelar', async () => {
    pintar([v(1268, { docstatus: 2 }), v(1267, { custom_corte_caja: 'CORTE-1' })]);
    await screen.findByText('PAN 1268');
    expect(screen.queryByRole('button', { name: 'Cancelar venta' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /#1267/ }));
    expect(await screen.findByText(/Ya entró al corte CORTE-1/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancelar venta' })).toBeNull();
  });
  it('🔴 por cortar: sin importe ni forma de pago, con productos y se puede cancelar', async () => {
    s.getVentaDetalle.mockResolvedValue({ ...detalle('ACC-SINV-2026-01268'), total: null, cambio: 0, pagos: [], items: [{ item_code: '1', item_name: 'CHINOS', qty: 4, rate: null, amount: null }] });
    pintar([v(1268, { grand_total: null, formas: [], por_cortar: true })]);
    expect(await screen.findByText('CHINOS')).toBeTruthy();
    expect(screen.getByText('Por cortar')).toBeTruthy();
    expect(document.querySelector('.hist-cuerpo > .hist-ticket')!.textContent).not.toContain('$');
    expect(document.querySelector('.hist-lista')!.textContent).not.toContain('$');
    expect(screen.getByRole('button', { name: 'Cancelar venta' })).toBeTruthy();
  });
  it('lista topada: lo dice', () => {
    pintar([v(1268)], 700);
    expect(screen.getByText(/últimas 1 de 700/)).toBeTruthy();
    expect(screen.getByText('25% de la venta')).toBeTruthy();
  });
});
