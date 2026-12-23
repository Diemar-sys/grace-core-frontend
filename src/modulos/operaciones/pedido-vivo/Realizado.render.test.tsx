// 18-dic: «+ Agregar pan» en la pestaña Realizado (Héctor). El pan que salió sin pedirse no tenía renglón → el tope no
// dejaba mandarlo. Agregar llama al servidor con la fecha de la pestaña y RELEE la tabla (el renglón nuevo aparece).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Realizado from './Realizado';
import { pedidoVivoService } from './frappePedidoVivo';

vi.mock('./frappePedidoVivo', () => ({
  pedidoVivoService: { abrirRealizado: vi.fn(), guardarRealizado: vi.fn(), panesParaAgregar: vi.fn(), agregarPan: vi.fn() },
}));
vi.mock('./realtime', () => ({ escucharRealtime: () => () => {} }));

const s = vi.mocked(pedidoVivoService);
const hoja = (panes: unknown[]) => ({ fecha: '2026-12-18', pedido: 'PED-1', tope: true, sitio: 'x', panes });
const pan = { item_code: '5858', producto: 'CAJA GALLETAS NAVIDEÑAS CHICA', seccion: 'REPOSTERIA', por_charola: 0,
  deben: 0, realizadas: null, enviado: 0, capturado_por: null, capturado_a: null };

describe('Realizado: + Agregar pan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    s.panesParaAgregar.mockResolvedValue([{ item_code: '5858', item_name: pan.producto, item_group: 'REPOSTERIA' }] as never);
    s.abrirRealizado.mockResolvedValueOnce(hoja([]) as never).mockResolvedValueOnce(hoja([pan]) as never);
    s.agregarPan.mockResolvedValue({} as never);
  });

  it('agrega con la fecha de la pestaña y el renglón nuevo aparece', async () => {
    render(<Realizado fecha="2026-12-18" onFecha={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Pan a agregar'), { target: { value: `5858 · ${pan.producto}` } });
    fireEvent.click(screen.getByRole('button', { name: '+ Agregar pan' }));
    await waitFor(() => expect(s.agregarPan).toHaveBeenCalledWith('2026-12-18', '5858'));
    expect(await screen.findByLabelText(`Realizadas ${pan.producto}`)).toBeTruthy();
    expect(s.abrirRealizado).toHaveBeenCalledTimes(2);
  });

  it('el error del servidor se ve (Héctor sin permiso, día pasado…)', async () => {
    s.agregarPan.mockRejectedValue(new Error('El 2026-12-17 ya pasó'));
    render(<Realizado fecha="2026-12-18" onFecha={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Pan a agregar'), { target: { value: '5858' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Agregar pan' }));
    expect(await screen.findByText('El 2026-12-17 ya pasó')).toBeTruthy();
  });
});

// 22-dic (Diemar): «De ayer» una línea por camioneta, para que Héctor vea cuánto regresa cada una
describe('Realizado: De ayer por camioneta', () => {
  it('🔴 pinta «ISMA: 5» y abajo «MARTIN: 2» en el mismo recuadro', async () => {
    vi.clearAllMocks();
    s.abrirRealizado.mockReset();                 // los «Once» que dejó el describe de arriba no se cuelan
    s.panesParaAgregar.mockResolvedValue([] as never);
    s.abrirRealizado.mockResolvedValue(hoja([{ ...pan, realizadas: 20, regreso_ayer: 7, ayer_por: { ISMA: 5, MARTIN: 2 } }]) as never);
    render(<Realizado fecha="2026-12-18" onFecha={() => {}} />);
    const isma = await screen.findByText('ISMA: 5');
    const celda = isma.closest('td')!;
    expect(celda).toHaveTextContent('MARTIN: 2');
    expect(celda.querySelectorAll('div')).toHaveLength(2);
  });
});
