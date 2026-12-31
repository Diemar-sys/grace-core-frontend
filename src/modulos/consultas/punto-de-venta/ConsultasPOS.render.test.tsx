import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ user: {} as { email: string; role: string }, cancelarVenta: vi.fn() }));
vi.mock('../../../compartido/services/frappeAuth', () => ({ auth: { getUser: () => s.user } }));
vi.mock('../../../app/Layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('./CorteCaja', () => ({ default: () => null }));
const venta = { name: 'ACC-SINV-2026-00001', customer: 'Público en General', grand_total: 14, creation: '2026-12-31 11:00:00', docstatus: 1, formas: ['Efectivo'], piezas: 1, custom_corte_caja: null };
vi.mock('../../../compartido/services/frappePOS', () => ({ posService: {
  cancelarVenta: s.cancelarVenta,
  cajasCorte: () => Promise.resolve([]), getVentasDelDia: () => Promise.resolve([venta]), getReporteVentas: () => Promise.resolve(null),
  getVentaDetalle: () => Promise.resolve({ name: venta.name, vendio: 'Ana', total: 14, cambio: 0, items: [], pagos: [] }),
} }));
import ConsultasPOS from './ConsultasPOS';

const abrir = async (role: string) => {
  s.user = { email: 'x', role };
  render(<MemoryRouter><ConsultasPOS /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /Historial de Ventas/ }));
  await screen.findByRole('heading', { name: 'Venta #1' });
  const hay = (nombre: string) => !!screen.queryByRole('button', { name: nombre });
  return { cancelar: hay('Cancelar venta'), clientes: hay('Clientes'), volver: !!screen.queryByRole('link', { name: /Mi cuenta/ }) };
};
afterEach(cleanup);

describe('Ventas y corte según quién entra', () => {
  it.each([
    ['Cliente', { cancelar: true, clientes: false, volver: true }],         // Alejandro: su caja, y regresa a su cuenta
    ['Operaciones', { cancelar: true, clientes: false, volver: false }],    // admin de tienda
    ['Gerente', { cancelar: true, clientes: true, volver: false }],
  ])('🔴 %s', async (role, esperado) => {
    expect(await abrir(role)).toEqual(esperado);
  });
  it('🔴 sin motivo no se cancela; con motivo lo manda', async () => {
    s.cancelarVenta.mockResolvedValue({ name: venta.name });
    await abrir('Operaciones');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar venta' }));
    const si = screen.getByRole<HTMLButtonElement>('button', { name: 'Sí, cancelar' });
    fireEvent.change(screen.getByLabelText(/Por qué se cancela/), { target: { value: '   ' } });
    expect(si.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Por qué se cancela/), { target: { value: 'doble cobro' } });
    fireEvent.click(si);
    await waitFor(() => expect(s.cancelarVenta).toHaveBeenCalledWith(venta.name, 'doble cobro'));
    expect(await screen.findByText(/Venta cancelada/)).toBeTruthy();
  });
});
