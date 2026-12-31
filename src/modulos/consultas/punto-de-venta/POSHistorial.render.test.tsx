import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ getVentaDetalle: vi.fn() }));
vi.mock('../../../compartido/services/frappePOS', () => ({ posService: s }));
import POSHistorial, { periodosHasta, type Canal, type Venta } from './POSHistorial';

const v = (n: number, extra: Partial<Venta> = {}): Venta => ({ name: `ACC-SINV-2026-0${n}`, customer: 'Público en General', grand_total: n, creation: '2026-12-23 11:31:00.123',
  docstatus: 1, formas: ['Efectivo', 'Tarjeta'], piezas: 3, custom_corte_caja: null, ...extra });
const detalle = (name: string) => ({ name, vendio: 'Ana', total: 50, cambio: 150, pagos: [{ forma: 'Efectivo', monto: 200 }],
  items: [{ item_code: '1', item_name: `PAN ${name.slice(-4)}`, qty: 2, rate: 25, amount: 50 }] });
const onCancelarVenta = vi.fn(), setCanal = vi.fn();
const pintar = (ventas: Venta[], num = ventas.length, canal: Canal = 'publico', verClientes = true) => render(<POSHistorial canal={canal} setCanal={setCanal} verClientes={verClientes} ventasHoy={ventas} loadingHist={false} rangoInicio="2026-12-23" rangoFin="2026-12-23"
  setRangoInicio={vi.fn()} setRangoFin={vi.fn()} loadingReporte={false}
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
  it('la cancelada dice quién y por qué', async () => {
    s.getVentaDetalle.mockResolvedValue({ ...detalle('ACC-SINV-2026-01268'), cancelo: 'Ana: doble cobro' });
    pintar([v(1268, { docstatus: 2 })]);
    expect(await screen.findByText(/Ana: doble cobro/)).toBeTruthy();
  });
  it('🔴 el admin de tienda no ve la pestaña Clientes; la oficina sí', () => {
    pintar([v(1268)], 1, 'publico', false);
    expect(screen.queryByRole('button', { name: 'Clientes' })).toBeNull();
    cleanup(); pintar([v(1268)]);
    expect(screen.getByRole('button', { name: 'Clientes' })).toBeTruthy();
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
  it('🔴 Clientes: sale el cliente, sin formas de pago ni «Cancelar venta», y los renglones más impuesto suman el total', async () => {
    s.getVentaDetalle.mockResolvedValue({ ...detalle('ACC-SINV-2026-01002'), total: 54, cambio: 0, pagos: [] });
    pintar([v(1002, { customer: 'ALEJANDRO TORRES', formas: [] })], 1, 'clientes');
    expect(await screen.findByText('Impuestos menos descuentos')).toBeTruthy();
    expect(screen.getByText('$4.00')).toBeTruthy();
    expect(document.querySelector('.hist-fila')!.textContent).toContain('ALEJANDRO TORRES');
    expect(document.querySelector('.hist-kpis')!.textContent).not.toMatch(/Efectivo|Tarjeta|Transferencia/);
    expect(screen.queryByRole('button', { name: 'Cancelar venta' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Público en general' }));
    expect(setCanal).toHaveBeenCalledWith('publico');
  });
  it('No. de ticket: encuentra la venta aunque se teclee en minúsculas; si no está, lo dice', async () => {
    pintar([v(1268, { ticket: 'A1B2C3D4' }), v(1267, { ticket: 'FF00AA11' }), v(1266, { ticket: null })]);
    const caja = screen.getByLabelText('No. de ticket');
    fireEvent.change(caja, { target: { value: ' ff00aa11' } });
    expect(await screen.findByText('PAN 1267')).toBeTruthy();
    expect(document.querySelectorAll('.hist-fila')).toHaveLength(1);
    fireEvent.change(caja, { target: { value: '99999999' } });
    expect(screen.getByText('Ese ticket no está en estas fechas.')).toBeTruthy();
    fireEvent.change(caja, { target: { value: '' } });
    expect(document.querySelectorAll('.hist-fila')).toHaveLength(3);
  });
  it('periodos: la semana arranca en lunes, también en domingo y cruzando de mes', () => {
    expect(periodosHasta(new Date(2026, 11, 29)).map(p => p[1])).toEqual(['2026-12-29', '2026-12-28', '2026-12-01']);
    expect(periodosHasta(new Date(2027, 0, 3)).map(p => p[1])).toEqual(['2027-01-03', '2026-12-28', '2027-01-01']);
  });
  it('lista topada: lo dice', () => {
    pintar([v(1268)], 700);
    expect(screen.getByText(/últimas 1 de 700/)).toBeTruthy();
    expect(screen.getByText('25% de la venta')).toBeTruthy();
  });
});
