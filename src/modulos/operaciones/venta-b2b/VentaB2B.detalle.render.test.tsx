// 18-dic: el detalle de una venta enseña Impuestos y Descuento (los del SERVIDOR). Sin ellos, «Subtotal 405.17 → Total
// 376.00» de la #198 (IVA +64.83, descuento 20% −94.00) no cuadraba a la vista. Venta sin descuento: no sale la línea.
// Y el renglón con impuesto, como el alta: VELAS $35.00 × 10 = $350.00, no la base $30.17 / $301.72.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import VentaB2B from './VentaB2B';
import { ventasService } from '../../../compartido/services/frappeSales';

vi.mock('../../../app/Layout', () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock('./NuevaVentaB2B', () => ({ default: () => null }));
vi.mock('../../../compartido/components/TablaCuentasPorCobrar', () => ({ default: () => null }));
vi.mock('../../../compartido/services/frappeSales', () => ({
  ventasService: { getVentas: vi.fn(), getFacturaItems: vi.fn() },
}));

const s = vi.mocked(ventasService) as any;
const venta = (n: number, extra: object) => ({
  name: `ACC-SINV-${n}`, customer: 'X', customer_name: 'ALEJANDRO TORRES', docstatus: 1, posting_date: '2026-12-18',
  status: 'Unpaid', outstanding_amount: 0, custom_no_de_venta: n, ...extra,
});

describe('VentaB2B — detalle con impuestos y descuento', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    s.getVentas.mockResolvedValue([
      venta(198, { total: 405.172414, total_taxes_and_charges: 64.827586, discount_amount: 94, grand_total: 376 }),
      venta(197, { total: 100, total_taxes_and_charges: 0, discount_amount: 0, grand_total: 100 }),
    ]);
    s.getFacturaItems.mockResolvedValue([{ item_code: 'V1', item_name: 'VELAS', qty: 10, uom: 'PZA',
      rate: 30.172414, amount: 301.72414, precio: 35, importe: 350 }]);   // lo que entrega getFacturaItems
  });
  const abrir = async (n: number) => {
    fireEvent.click(await screen.findByText(`#${n}`));
    await screen.findByText('VELAS');
    return screen.getByText(/producto/).closest('.venta-detalle-totales') as HTMLElement;
  };

  it('#198: Subtotal, Impuestos +64.83, Descuento −94.00 y Total 376.00', async () => {
    render(<MemoryRouter initialEntries={['/venta-b2b?modo=consulta']}><VentaB2B /></MemoryRouter>);
    const pie = within(await abrir(198));
    expect(pie.getByText('$405.17')).toBeTruthy();
    expect(pie.getByText('Impuestos').nextSibling?.textContent).toBe('+$64.83');
    expect(pie.getByText('Descuento').nextSibling?.textContent).toBe('-$94.00');
    expect(pie.getByText('$376.00')).toBeTruthy();
    const fila = screen.getByText('VELAS').closest('tr') as HTMLElement;
    expect(within(fila).getByText('$35.00')).toBeTruthy();
    expect(within(fila).getByText('$350.00')).toBeTruthy();
    expect(within(fila).queryByText('$30.17')).toBeNull();
  });

  it('sin impuestos ni descuento (en 0): no salen las líneas', async () => {
    render(<MemoryRouter initialEntries={['/venta-b2b?modo=consulta']}><VentaB2B /></MemoryRouter>);
    const pie = within(await abrir(197));
    expect(pie.queryByText('Impuestos')).toBeNull();
    expect(pie.queryByText('Descuento')).toBeNull();
  });
});
