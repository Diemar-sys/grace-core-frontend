import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HojaDelDia from './HojaDelDia';
import { hojaService } from '../../../compartido/services/frappeHoja';
import { hoyISO } from '../../../compartido/utils/hora';
import { imprimirTicketHoja } from '../../../compartido/services/printService';

vi.mock('../../../app/Layout', () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock('./EstadoCuentaHoja', () => ({ default: () => <div>VISTA ESTADO DE CUENTA</div> }));
vi.mock('../pedido-vivo/Realizado', () => ({ default: ({ fecha }: any) => <div>VISTA REALIZADO {fecha}</div> }));
vi.mock('./VistaBolillo', () => ({ default: ({ fecha, destino }: any) => <div>VISTA BOLILLO {fecha} {destino}</div> }));
vi.mock('../../../compartido/services/printService', () => ({ imprimirTicketHoja: vi.fn() }));
vi.mock('../../../compartido/services/frappeHoja', () => ({
  hojaService: { destinos: vi.fn(), hoja: vi.fn(), guardar: vi.fn(), confirmar: vi.fn(),
    confirmarEnvio: vi.fn(), reabrirEnvio: vi.fn(), guardarMerma: vi.fn(), guardarTodo: vi.fn(), corregir: vi.fn(),
    panesParaAgregar: vi.fn(), agregarPan: vi.fn(), cerrarLlegada: vi.fn(), reabrirLlegada: vi.fn(), puedeRealizado: vi.fn() },
}));

// IndexedDB en memoria: sobrevive al desmontar (la «recarga» de los tests del borrador)
const almacen = vi.hoisted(() => new Map<string, any>());
vi.mock('../../../compartido/db/borradorLocal', () => ({
  cargarBorradorForm: async (k: string) => almacen.get(k),
  guardarBorradorForm: async (k: string, datos: any) => { if (datos == null) almacen.delete(k); else almacen.set(k, { datos, actualizado: 'x' }); },
  borrarBorradorForm: async (k: string) => { almacen.delete(k); },
}));

const R = { item_code: '1047', producto: 'CONCHAS', departamento: 'PAN DULCE', categoria: 'PAN MANTECA',
  impuesto: 'ieps', pedido: 40, enviado: 0, merma: 0, precio: 14, importe: 0 };
const hoja = (factura: any = null) => ({ destino: 'DELI', camioneta: false, etapa: '' as const, renglones: [R], total: 0, comision: 0, se_debe: 0, a_favor: 0, factura });
const s = vi.mocked(hojaService);
// socket simulado (11-dic, fase 3)
const socket = vi.hoisted(() => ({ oyentes: null as any }));
vi.mock('../pedido-vivo/realtime', () => ({
  escucharRealtime: (_sitio: string, o: any) => { socket.oyentes = o; return () => { socket.oyentes = null; }; },
}));

// 23-sep: el destino se elige en un dropdown (antes, tarjetas-botón)
const elegir = async (destino: string) => {
  await screen.findByRole('option', { name: new RegExp(`^${destino} ·`) });
  fireEvent.change(screen.getByLabelText('Destino'), { target: { value: destino } });
};

describe('HojaDelDia — cableado', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    s.puedeRealizado.mockResolvedValue(false);
    almacen.clear();
    s.destinos.mockResolvedValue([{ destino: 'DELI', grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null }]);
  });

  it('🔴 /hoja?vista=estado (tarjeta de Reportes) abre directo en el estado de cuenta', () => {
    window.history.pushState({}, '', '/hoja?vista=estado');
    try {
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      expect(screen.getByText('VISTA ESTADO DE CUENTA')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Estado de cuenta' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('sin ?vista abre en la captura del día', () => {
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    expect(screen.queryByText('VISTA ESTADO DE CUENTA')).toBeNull();
  });

  it('🔴 guardar manda solo cantidades de lo que cambió', async () => {
    s.hoja.mockResolvedValue(hoja());
    s.guardar.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.change(input, { target: { value: '30' } });
    // el importe del renglón y el total del día se recalculan al teclear
    expect(within(input.closest('tr')!).getByText('$420.00')).toBeInTheDocument();
    expect(screen.getByText('$420.00', { selector: '.hoja-dia__total strong' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(s.guardar).toHaveBeenCalledWith(expect.any(String), 'DELI', [{ item_code: '1047', enviado: 30 }]));
  });

  it('🔴 08-oct: ENVIADO se pinta contra PEDIDO (falta / cuadra / de más) al teclear', async () => {
    s.hoja.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');   // pedido 40
    expect(input).toHaveClass('hoja-input--falta');                  // 0 enviado: falta
    fireEvent.change(input, { target: { value: '40' } });
    expect(input).toHaveClass('hoja-input--exacto');
    fireEvent.change(input, { target: { value: '41' } });
    expect(input).toHaveClass('hoja-input--demas');
  });

  it('🔴 08-oct: totales por departamento con lo tecleado, arriba del total de la hoja', async () => {
    const BOLILLO = { ...R, item_code: '3001', producto: 'BOLILLO', departamento: 'PAN BLANCO', pedido: 160, precio: 2.5 };
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [BOLILLO, R] });   // llega PAN BLANCO primero
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Enviado BOLILLO'), { target: { value: '144' } });
    const filas = within(screen.getByRole('table', { name: 'Totales por departamento' })).getAllByRole('row').slice(1);
    expect(filas.map(f => [...f.querySelectorAll('td')].map(td => td.textContent))).toEqual([
      ['PAN DULCE', '40', '30', '$420.00'],                            // orden de Diemar, no el de llegada
      ['PAN BLANCO', '160', '144', '$360.00'],
    ]);
    expect(screen.getByText('$780.00', { selector: '.hoja-dia__total strong' })).toBeInTheDocument();
  });

  it('🔴 08-oct: «Bolillo» junto a la fecha cambia a la vista de tandas del destino ELEGIDO', async () => {
    s.hoja.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.click(screen.getByRole('tab', { name: 'Pan blanco' }));
    expect(screen.getByText(`VISTA BOLILLO ${hoyISO()} DELI`)).toBeInTheDocument();
    expect(screen.getByLabelText('Destino')).toBeInTheDocument();     // el selector se queda
    expect(screen.queryByLabelText('Enviado CONCHAS')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Pan dulce y repostería' }));
    expect(await screen.findByLabelText('Enviado CONCHAS')).toBeInTheDocument();
  });

  it('🔴 09-oct: volver de Bolillo a Captura relee la hoja y los destinos (lo guardado en tandas se ve)', async () => {
    const BOLILLO = { ...R, item_code: '3001', producto: 'BOLILLO', departamento: 'PAN BLANCO', pedido: 0,
      enviado: 96, precio: 5, por_charola: 16, de_bolillo: true };
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [BOLILLO, R] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    expect(await screen.findByLabelText('Enviado BOLILLO')).toHaveValue(96);
    const destinosAntes = s.destinos.mock.calls.length;
    fireEvent.click(screen.getByRole('tab', { name: 'Pan blanco' }));
    // en «Bolillo» se guardaron 2 charolas más: el servidor ya dice 128
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [{ ...BOLILLO, enviado: 128 }, R] });
    fireEvent.click(screen.getByRole('tab', { name: 'Pan dulce y repostería' }));
    await waitFor(() => expect(screen.getByLabelText('Enviado BOLILLO')).toHaveValue(128));
    expect(s.destinos.mock.calls.length).toBe(destinosAntes + 1);
    // quedarse en Captura y volver a picarle no relee
    const lecturas = s.hoja.mock.calls.length;
    fireEvent.click(screen.getByRole('tab', { name: 'Pan dulce y repostería' }));
    expect(s.hoja.mock.calls.length).toBe(lecturas);
  });

  it('🔴 08-oct: en la Captura el bolillo de un destino con tandas se ve pero no se teclea, ni cuenta lo tecleado de antes', async () => {
    const BOLILLO = { ...R, item_code: '3001', producto: 'BOLILLO', departamento: 'PAN BLANCO', pedido: 0,
      enviado: 576, precio: 5, por_charola: 16, de_bolillo: true };
    // un borrador de ANTES de las tandas traía 999 tecleado para el bolillo de DELI
    almacen.set('hoja-dia', { datos: { [hoyISO()]: { DELI: { enviado: { '3001': '999' } } } }, actualizado: 'x' });
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [BOLILLO, R] });
    s.guardar.mockResolvedValue({ ...hoja(), renglones: [BOLILLO, R] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado BOLILLO');
    expect(input).toBeDisabled();
    expect(input).toHaveValue(576);
    // 21-oct: sin etiqueta «de Bolillo» (empujaba IMPORTE fuera de la tabla); el importe se ve en el renglón
    expect(within(input.closest('tr')!).queryByText('de Bolillo')).toBeNull();
    expect(within(input.closest('tr')!).getByText('$2,880.00')).toBeInTheDocument();
    expect(screen.queryByLabelText('Charolas BOLILLO')).toBeNull();
    expect(screen.getByText('$2,880.00', { selector: '.hoja-dia__total strong' })).toBeInTheDocument();   // 576 × $5, no 999
    fireEvent.change(screen.getByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(s.guardar).toHaveBeenCalledWith(expect.any(String), 'DELI', [{ item_code: '1047', enviado: 30 }]));
  });

  it('🔴 un destino cobrado es solo lectura y enseña el folio', async () => {
    s.hoja.mockResolvedValue(hoja({ name: 'ACC-SINV-2026-00099', grand_total: 420, outstanding_amount: 420 }));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    expect(await screen.findByText(/ACC-SINV-2026-00099/)).toBeInTheDocument();
    expect(screen.getByLabelText('Enviado CONCHAS')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Confirmar y cobrar' })).toBeNull();
  });

  // 10-dic: la casilla «ch×N» se fue; el pan blanco por charola se captura en «Pan blanco» (tandas)
  it('🔴 sin casilla de charolas aunque el pan tenga piezas por charola', async () => {
    const bag = { ...R, item_code: '3005', producto: 'BAGUETIN', categoria: 'PAN BLANCO', precio: 12, por_charola: 8 };
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [R, bag] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado BAGUETIN');
    expect(screen.queryByLabelText('Charolas BAGUETIN')).toBeNull();
    expect(screen.queryByPlaceholderText(/ch×/)).toBeNull();
  });

  // 06-oct: «Corregir» cancela el cobro. Se ofrece solo si el servidor dice `corregible`
  // (ventana y sin abono); al confirmar, la hoja que regresa vuelve a capturarse.
  it('🔴 Corregir: solo si el servidor lo permite; cancela y la hoja vuelve a captura', async () => {
    const f = { name: 'ACC-SINV-2026-00099', grand_total: 420, outstanding_amount: 420 };
    s.hoja.mockResolvedValue({ ...hoja(f), corregible: false });
    const { unmount } = render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByText(/ACC-SINV-2026-00099/);
    expect(screen.queryByRole('button', { name: 'Corregir' })).toBeNull();
    unmount();

    s.hoja.mockResolvedValue({ ...hoja(f), corregible: true });
    s.corregir.mockResolvedValue({ ...hoja(null), corregible: false });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.click(await screen.findByRole('button', { name: 'Corregir' }));
    expect(screen.getByText(/Se cancela la factura ACC-SINV-2026-00099 por \$420\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar factura' }));
    await waitFor(() => expect(s.corregir).toHaveBeenCalledWith(expect.any(String), 'DELI'));
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).not.toBeDisabled());
    expect(s.confirmar).not.toHaveBeenCalled();
  });

  // 02-nov (Diemar): hoja corregida → Luis/Administrator agregan cualquier pan habilitado.
  // Solo con `puede_agregar` del servidor; manda solo la clave (el precio lo pone el servidor);
  // pinta la hoja que regresa y NO tira lo tecleado sin guardar.
  it('🔴 Agregar pan: solo con puede_agregar, manda la clave y conserva lo tecleado', async () => {
    s.panesParaAgregar.mockResolvedValue([{ item_code: '1099', item_name: 'ROSCA' }]);
    s.hoja.mockResolvedValue({ ...hoja(), puede_agregar: false });
    const { unmount } = render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByLabelText('Pan a agregar')).toBeNull();
    unmount();

    const ROSCA = { ...R, item_code: '1099', producto: 'ROSCA', pedido: 0, enviado: 0, precio: 20, importe: 0 };
    s.hoja.mockResolvedValue({ ...hoja(), puede_agregar: true });
    s.agregarPan.mockResolvedValue({ ...hoja(), renglones: [R, ROSCA], puede_agregar: true });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '33' } });
    fireEvent.change(screen.getByLabelText('Pan a agregar'), { target: { value: ' 1099 ' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Agregar pan' }));
    await waitFor(() => expect(s.agregarPan).toHaveBeenCalledWith(expect.any(String), 'DELI', '1099'));
    expect(await screen.findByLabelText('Enviado ROSCA')).toBeInTheDocument();
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(33);
    expect(screen.getByLabelText('Pan a agregar')).toHaveValue('');
    expect(s.guardar).not.toHaveBeenCalled();
  });

  // 13-oct: con el modal abierto se pintaba la hoja ya sin factura mientras se releían los
  // destinos: «Se cancela la factura undefined por $0.00». El modal se cierra antes.
  it('🔴 Corregir: el modal se cierra en cuanto cancela, sin «undefined»', async () => {
    const f = { name: 'ACC-SINV-2026-00099', grand_total: 420, outstanding_amount: 420 };
    s.hoja.mockResolvedValue({ ...hoja(f), corregible: true });
    s.corregir.mockResolvedValue({ ...hoja(null), corregible: false });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.click(await screen.findByRole('button', { name: 'Corregir' }));
    s.destinos.mockReturnValue(new Promise(() => {}));     // releer destinos se queda colgado
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar factura' }));
    await waitFor(() => expect(s.corregir).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/Se cancela la factura/)).toBeNull());
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  // C1 (fix round 1, controller): el modal enseña totalCapturado (lo
  // tecleado, sin guardar); `confirmar` en el servidor cobra lo último
  // GUARDADO. Si hay cambios sin guardar, cobrar podía facturar un monto
  // distinto al que el modal mostró — por eso cobrar debe guardar PRIMERO
  // (mismo payload que «Guardar») y solo si eso sale bien, confirmar.
  it('🔴 C1: Confirmar y cobrar guarda lo tecleado ANTES de cobrar', async () => {
    s.hoja.mockResolvedValue(hoja());
    s.guardar.mockResolvedValue(hoja());
    s.confirmar.mockResolvedValue({ factura: 'ACC-SINV-2026-00100', total: 420, comision: 0, se_debe: 420 });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.change(input, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar' }));
    await waitFor(() => expect(s.confirmar).toHaveBeenCalled());
    expect(s.guardar).toHaveBeenCalledWith(expect.any(String), 'DELI', [{ item_code: '1047', enviado: 30 }]);
    expect(s.guardar.mock.invocationCallOrder[0]).toBeLessThan(s.confirmar.mock.invocationCallOrder[0]);
  });

  it('🔴 15-oct: DELI con 40% — se ve el descuento y el aviso de cobro dice lo que se cobra', async () => {
    s.hoja.mockResolvedValue({ ...hoja(), descuento_pct: 0.4 });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '363' } });   // 363 × $14 = $5,082
    const resumen = screen.getByLabelText('Descuento');
    expect(within(resumen).getByText('Descuento 40%')).toBeInTheDocument();
    expect(within(resumen).getByText('−$2,032.80')).toBeInTheDocument();
    expect(within(resumen).getByText('$3,049.20')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
    expect(await screen.findByText(/¿Cobrar \$3,049\.20 a DELI\? Total \$5,082\.00 menos 40% de descuento \(\$2,032\.80\)/)).toBeInTheDocument();
  });

  it('🔴 15-oct: sin descuento (otro cliente o antes del 12-oct) no hay renglón y se cobra el total', async () => {
    s.hoja.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    expect(screen.queryByLabelText('Descuento')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
    expect(await screen.findByText('¿Cobrar $420.00 a DELI? Se genera la factura.')).toBeInTheDocument();
  });

  it('🔴 C1: si el guardado falla, no cobra y enseña el error', async () => {
    s.hoja.mockResolvedValue(hoja());
    s.guardar.mockRejectedValue(new Error('el servidor rechazó el guardado'));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.change(input, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cobrar' }));
    expect(await screen.findByText('el servidor rechazó el guardado')).toBeInTheDocument();
    expect(s.confirmar).not.toHaveBeenCalled();
  });

  // C2 (fix round 1, controller): cambiar de destino con una petición
  // lenta en vuelo podía pintar la hoja VIEJA encima de la selección
  // NUEVA si la respuesta lenta llegaba después. Aquí DELI es lenta,
  // ZAKIA rápida, y DELI resuelve AL FINAL: el panel debe seguir
  // mostrando ZAKIA.
  it('🔴 C2: abrir un destino lento y luego uno rápido — el lento no pisa al rápido al resolver tarde', async () => {
    const rZakia = { ...R, item_code: '2002', producto: 'BOLILLO' };
    s.destinos.mockResolvedValue([
      { destino: 'DELI', grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null },
      { destino: 'ZAKIA', grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null },
    ]);
    let resolverDeli!: (v: any) => void;
    const promesaDeli = new Promise(resolve => { resolverDeli = resolve; });
    s.hoja.mockImplementation(((_fecha: string, destino: string) => {
      if (destino === 'DELI') return promesaDeli;
      return Promise.resolve({ destino: 'ZAKIA', camioneta: false, etapa: '' as const, renglones: [rZakia], total: 0, comision: 0, se_debe: 0, a_favor: 0, factura: null });
    }) as any);

    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await elegir('ZAKIA');
    expect(await screen.findByLabelText('Enviado BOLILLO')).toBeInTheDocument();

    await act(async () => {
      resolverDeli(hoja());
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByLabelText('Enviado CONCHAS')).toBeNull();
    expect(screen.getByLabelText('Enviado BOLILLO')).toBeInTheDocument();
  });

  // I (fix round 1, controller): camioneta sin cobertura. REGRESO/MERMA/
  // VENDIDO son celdas de solo lectura (nunca inputs), y el resumen usa
  // hoja.total/hoja.comision/hoja.se_debe TAL CUAL del servidor — no un
  // recálculo. `se_debe` aquí ($850) NO es total-comision ($900) a
  // propósito: si alguien lo recalculara en el navegador, el número que
  // saldría sería otro y el test lo cachería.
  it('🔴 I: camioneta — merma/vendido de solo lectura, resumen tal cual del servidor (con comisión partida)', async () => {
    const rCamioneta = { item_code: '3003', producto: 'BOLSA NEGRA', departamento: 'PAN DULCE', categoria: 'PAN MANTECA',
      impuesto: 'ieps', pedido: 50, enviado: 40, merma: 7, precio: 10, importe: 330 };
    // 🔴 Los tres números NO se derivan entre sí, a propósito (fix round 2):
    // total 1025, comisión 302, se_debe 718. Con 1020/302/718 el test era
    // hueco — 1020-302 daba 718 y 10% de 1020 daba 102, así que recalcular
    // en el navegador pintaba lo mismo y el mutante sobrevivía. Ahora
    // total-comision = 723 ≠ 718 y total*0.10 = 102.50 ≠ 102.00.
    s.destinos.mockResolvedValue([
      { destino: 'CAMIONETA 1', grupo: 'REPARTO', camioneta: true, total: 1025, comision: 302, se_debe: 718, estado: 'sin_confirmar', factura: null },
    ]);
    s.hoja.mockResolvedValue({ destino: 'CAMIONETA 1', camioneta: true, etapa: '' as const, renglones: [rCamioneta], total: 1025, comision: 302, se_debe: 718, a_favor: 0, factura: null });

    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('CAMIONETA 1');
    expect(await screen.findByLabelText('Enviado BOLSA NEGRA')).toBeInTheDocument();

    // regreso/merma/vendido no son campos capturables aquí (los captura
    // el repartidor en /liquidacion): ningún input con esos aria-label.
    expect(screen.queryByLabelText(/Regreso|Merma|Vendido/i)).toBeNull();
    expect(screen.queryByText('REGRESO')).toBeNull();    // 30-sep: solo MERMA
    expect(screen.getByText('7')).toBeInTheDocument();   // MERMA
    expect(screen.getByText('33')).toBeInTheDocument();  // VENDIDO = 40-7

    // Venta, Comisión 10%, Cuota fija, Se debe — en ese orden y con el
    // <strong> asociado a cada etiqueta (Se debe se repite en el botón del
    // destino, así que se ancla por label → nextSibling, no por texto suelto).
    expect(screen.getByText('Venta').nextSibling).toHaveTextContent('$1,025.00');
    expect(screen.getByText('Comisión 10%').nextSibling).toHaveTextContent('$102.00'); // 302 - 200; total*0.10 daría $102.50
    expect(screen.getByText('Cuota fija').nextSibling).toHaveTextContent('$200.00');
    expect(screen.getByText('Se debe').nextSibling).toHaveTextContent('$718.00'); // del servidor; total-comision daría $723.00
  });

  // Mientras hay una petición en vuelo no se puede cambiar de destino ni de
  // fecha: una respuesta vieja pintando sobre la selección nueva fue el otro
  // hallazgo de la revisión (C2), y el candado visual es su primera mitad.
  it('🔴 mientras guarda, los destinos y la fecha quedan bloqueados', async () => {
    s.hoja.mockResolvedValue(hoja());
    let liberar: (v: any) => void = () => {};
    s.guardar.mockReturnValue(new Promise(res => { liberar = res; }) as any);
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.getByLabelText('Destino')).toBeDisabled());
    expect(screen.getByLabelText('Fecha')).toBeDisabled();

    await act(async () => { liberar(hoja()); });
    await waitFor(() => expect(screen.getByLabelText('Destino')).not.toBeDisabled());
  });

  it('🔴 I: camioneta sin venta (comisión 0) no pinta renglones de comisión', async () => {
    const rCamioneta = { item_code: '3003', producto: 'BOLSA NEGRA', departamento: 'PAN DULCE', categoria: 'PAN MANTECA',
      impuesto: 'ieps', pedido: 50, enviado: 0, merma: 0, precio: 10, importe: 0 };
    s.destinos.mockResolvedValue([
      { destino: 'CAMIONETA 1', grupo: 'REPARTO', camioneta: true, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null },
    ]);
    s.hoja.mockResolvedValue({ destino: 'CAMIONETA 1', camioneta: true, etapa: '' as const, renglones: [rCamioneta], total: 0, comision: 0, se_debe: 0, a_favor: 0, factura: null });

    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('CAMIONETA 1');
    await screen.findByLabelText('Enviado BOLSA NEGRA');

    expect(screen.queryByText('Comisión 10%')).toBeNull();
    expect(screen.queryByText('Cuota fija')).toBeNull();
  });

  // 23-sep (Diemar): la hoja trae todos los panes de la pestaña, así que no hay
  // «agregar pan»; los destinos van en un dropdown agrupado con su estado.
  it('🔴 dropdown agrupado por tipo de destino, con estado y monto; sin «agregar pan»', async () => {
    s.destinos.mockResolvedValue([
      { destino: 'DELI', grupo: 'CLIENTES', camioneta: false, total: 420, comision: 0, se_debe: 420, estado: 'sin_confirmar', factura: null },
      { destino: 'ISMA', grupo: 'CAMIONETAS', camioneta: true, total: 1025, comision: 302, se_debe: 718, estado: 'confirmado', factura: null },
    ]);
    s.hoja.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    const isma = await screen.findByRole('option', { name: 'ISMA · Cobrado · $718.00' });
    expect(isma.parentElement).toHaveAttribute('label', 'CAMIONETAS');
    expect(screen.getByRole('option', { name: 'DELI · Sin confirmar · $420.00' }).parentElement)
      .toHaveAttribute('label', 'CLIENTES');
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByPlaceholderText('Clave del pan')).toBeNull();
    expect(screen.queryByText(/Agregar pan/)).toBeNull();
  });

  // 23-sep: la camioneta no enseña PIZZERIA si ese día no lleva; un cliente sí
  it('🔴 camioneta sin la sección de pizza; el cliente sí la ve', async () => {
    const pizza = { ...R, item_code: '1093', producto: 'PIZZA', categoria: 'PIZZERIA', pedido: 0, enviado: 0 };
    const feite = { ...R, item_code: '1052', producto: 'FEITE', categoria: 'PAN FEITE' };
    s.destinos.mockResolvedValue([
      { destino: 'ISMA', grupo: 'CAMIONETAS', camioneta: true, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null },
      { destino: 'DELI', grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null },
    ]);
    s.hoja.mockImplementation(((_f: string, d: string) => Promise.resolve(
      { destino: d, camioneta: d === 'ISMA', etapa: '' as const, renglones: [feite, pizza], total: 0, comision: 0, se_debe: 0, a_favor: 0, factura: null })) as any);
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('ISMA');
    await screen.findByLabelText('Enviado FEITE');
    expect(screen.queryByText('PIZZERIA')).toBeNull();
    await elegir('DELI');
    expect(await screen.findByText('PIZZERIA')).toBeInTheDocument();
  });

  // 23-sep (Diemar): camioneta en tres pasos — Héctor confirma el envío, el
  // repartidor captura lo que regresa, Héctor pone la merma y cobra
  describe('camioneta en tres pasos', () => {
    const rc = { ...R, item_code: '1003', producto: 'CHINOS', pedido: 20, enviado: 0, precio: 12 };
    const destinoIsma = [{ destino: 'ISMA', grupo: 'CAMIONETAS', camioneta: true, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar' as const, factura: null }];
    // PANQUECITOS: pan de la pestaña que ISMA no se llevó (enviado 0)
    const rNo = { ...R, item_code: '1004', producto: 'PANQUECITOS', pedido: 0, enviado: 0, precio: 12 };
    const hojaIsma = (etapa: '' | 'enviado' | 'liquidado', extra: Partial<typeof rc> = {}) =>
      ({ destino: 'ISMA', camioneta: true, etapa, renglones: [{ ...rc, ...extra }, rNo], total: 1025, comision: 302, se_debe: 718, a_favor: 0, factura: null });

    it('🔴 capturando: el botón confirma el ENVÍO (guardando antes), no cobra', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma(''));
      s.guardar.mockResolvedValue(hojaIsma(''));
      s.confirmarEnvio.mockResolvedValue(hojaIsma('enviado', { enviado: 20 }));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      fireEvent.change(await screen.findByLabelText('Enviado CHINOS'), { target: { value: '20' } });
      expect(screen.queryByRole('button', { name: 'Confirmar y cobrar' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar envío' }));
      const botones = await screen.findAllByRole('button', { name: 'Confirmar envío' });
      fireEvent.click(botones[botones.length - 1]);   // el del modal
      await waitFor(() => expect(s.confirmarEnvio).toHaveBeenCalledWith(expect.any(String), 'ISMA'));
      expect(s.guardar).toHaveBeenCalledWith(expect.any(String), 'ISMA', [{ item_code: '1003', enviado: 20 }]);
      expect(s.guardar.mock.invocationCallOrder[0]).toBeLessThan(s.confirmarEnvio.mock.invocationCallOrder[0]);
      expect(s.confirmar).not.toHaveBeenCalled();
    });

    it('🔴 14-oct: capturando también hay ticket (siempre visible), bloqueado con ENVIADO sin guardar', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('', { enviado: 20 }));
      vi.mocked(imprimirTicketHoja).mockResolvedValue({ ok: true });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      const ticket = await screen.findByRole('button', { name: 'Ticket' });
      fireEvent.change(screen.getByLabelText('Enviado CHINOS'), { target: { value: '25' } });
      expect(ticket).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Enviado CHINOS'), { target: { value: '20' } });
      fireEvent.click(ticket);
      await waitFor(() => expect(imprimirTicketHoja).toHaveBeenCalledWith(expect.objectContaining({ total: 240 })));
    });

    it('🔴 14-oct: cobrada también reimprime', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue({ ...hojaIsma('liquidado', { enviado: 20 }), factura: { name: 'ACC-SINV-1', grand_total: 1, outstanding_amount: 1 } });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      expect(await screen.findByRole('button', { name: 'Ticket' })).toBeInTheDocument();
    });

    it('🔴 23-oct: un cliente también tiene ticket, con su descuento y «Recibe»', async () => {
      s.hoja.mockResolvedValue({ ...hoja(), renglones: [{ ...R, enviado: 363 }], descuento_pct: 0.4 });
      vi.mocked(imprimirTicketHoja).mockResolvedValue({ ok: true });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('DELI');
      fireEvent.click(await screen.findByRole('button', { name: 'Ticket' }));
      await waitFor(() => expect(imprimirTicketHoja).toHaveBeenCalledWith(expect.objectContaining({
        destino: 'DELI', es_camioneta: false, descuento_pct: 0.4, subtotal: 5082, descuento: 2032.8, total: 3049.2,
      })));
    });

    it('🔴 23-oct: un cliente ya cobrado también reimprime', async () => {
      s.hoja.mockResolvedValue(hoja({ name: 'ACC-SINV-1', grand_total: 1, outstanding_amount: 1 }));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('DELI');
      expect(await screen.findByRole('button', { name: 'Ticket' })).toBeInTheDocument();
    });

    it('🔴 14-oct: en ruta, «Ticket» imprime lo que se lleva (sin lo que no salió)', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('enviado', { enviado: 20 }));
      vi.mocked(imprimirTicketHoja).mockResolvedValue({ ok: true });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      fireEvent.click(await screen.findByRole('button', { name: 'Ticket' }));
      await waitFor(() => expect(imprimirTicketHoja).toHaveBeenCalledWith(expect.objectContaining({
        destino: 'ISMA', es_camioneta: true, fecha: expect.any(String), hora: expect.any(String),
        filas: [{ producto: 'CHINOS', piezas: 20, precio: 12, importe: 240 }], piezas: 20, total: 240,
      })));
    });

    it('🔴 14-oct: ya regresó (paso 3) también hay ticket, con lo GUARDADO; con cambios sin guardar se bloquea', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('liquidado', { enviado: 20, merma: 3 }));
      vi.mocked(imprimirTicketHoja).mockResolvedValue({ ok: true });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      const ticket = await screen.findByRole('button', { name: 'Ticket' });
      fireEvent.change(screen.getByLabelText('Enviado CHINOS'), { target: { value: '25' } });
      expect(ticket).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Enviado CHINOS'), { target: { value: '20' } });
      fireEvent.click(ticket);
      await waitFor(() => expect(imprimirTicketHoja).toHaveBeenCalledWith(expect.objectContaining({
        filas: [{ producto: 'CHINOS', piezas: 20, precio: 12, importe: 240 }], piezas: 20, total: 240,
      })));
    });

    it('🔴 14-oct: si la impresora falla se ve el error', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('enviado', { enviado: 20 }));
      vi.mocked(imprimirTicketHoja).mockRejectedValue(new Error('Impresora apagada'));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      fireEvent.click(await screen.findByRole('button', { name: 'Ticket' }));
      expect(await screen.findByText(/Impresora apagada/)).toBeInTheDocument();
    });

    it('🔴 en ruta: el enviado queda fijo, no se cobra, se puede reabrir', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('enviado', { enviado: 20 }));
      s.reabrirEnvio.mockResolvedValue(hojaIsma(''));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      expect(await screen.findByLabelText('Enviado CHINOS')).toBeDisabled();
      expect(screen.getByText(/En ruta: esperando que ISMA/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cobrar/i })).toBeNull();
      expect(screen.queryByLabelText('Merma CHINOS')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Reabrir envío' }));
      await waitFor(() => expect(s.reabrirEnvio).toHaveBeenCalledWith(expect.any(String), 'ISMA'));
      expect(await screen.findByLabelText('Enviado CHINOS')).not.toBeDisabled();
    });

    it('🔴 regresó: Héctor ve la merma del repartidor y la corrige; no se cobra con merma sin guardar; el modal dice lo que se debe', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('liquidado', { enviado: 20, merma: 3 }));   // la capturó ISMA
      s.guardarMerma.mockResolvedValue(hojaIsma('liquidado', { enviado: 20, merma: 5 }));
      s.confirmar.mockResolvedValue({ factura: 'ACC-SINV-2026-00200', total: 1025, comision: 302, se_debe: 718 });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      expect(await screen.findByLabelText('Enviado CHINOS')).not.toBeDisabled();   // 12-oct: se cuadra aquí
      expect(screen.getByLabelText('Merma CHINOS')).toHaveValue(3);     // lo que capturó el repartidor
      fireEvent.change(screen.getByLabelText('Merma CHINOS'), { target: { value: '5' } });
      // al teclear: vendido 20 − 5 = 15 e importe 15 × $12 = $180 (no 20 × $12 = $240)
      const fila = screen.getByLabelText('Merma CHINOS').closest('tr')!;
      expect(within(fila).getByText('15')).toBeInTheDocument();
      expect(within(fila).getByText('$180.00')).toBeInTheDocument();
      expect(within(fila).queryByText('$240.00')).toBeNull();
      expect(screen.getByRole('button', { name: 'Confirmar y cobrar' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      expect(screen.queryByLabelText('Merma PANQUECITOS')).toBeNull();   // no se lo llevó: no hay merma que poner
      await waitFor(() => expect(s.guardarMerma).toHaveBeenCalledWith(expect.any(String), 'ISMA', [{ item_code: '1003', merma: 5 }]));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar y cobrar' })).not.toBeDisabled());
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
      // se debe (718) del servidor, no lo enviado × precio (240)
      expect(await screen.findByText(/¿Cobrar \$718\.00 a ISMA\?/)).toBeInTheDocument();
    });

    // 12-oct (Diemar): las piezas bailan; Héctor cuadra ENVIADO contra el dinero que regresó
    it('🔴 regresó: corregir el ENVIADO manda solo lo que cambió, sin borrar la merma; no se cobra sin guardar', async () => {
      s.destinos.mockResolvedValue([{ ...destinoIsma[0], estado: 'regreso' as const }]);
      s.hoja.mockResolvedValue(hojaIsma('liquidado', { enviado: 20, merma: 3 }));
      s.guardarMerma.mockResolvedValue(hojaIsma('liquidado', { enviado: 22, merma: 3 }));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      fireEvent.change(await screen.findByLabelText('Enviado CHINOS'), { target: { value: '22' } });
      expect(screen.getByRole('button', { name: 'Confirmar y cobrar' })).toBeDisabled();
      expect(screen.getByText('Guarda los cambios antes de cobrar.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Confirmar envío' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(s.guardarMerma).toHaveBeenCalledWith(expect.any(String), 'ISMA', [{ item_code: '1003', enviado: 22 }]));
      expect(s.guardar).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar y cobrar' })).not.toBeDisabled());
    });

    it('🔴 22-dic: capturando, la Hoja NO pinta en gris lo de ayer junto al ENVIADO (eso va en Pedido en vivo y Realizado)', async () => {
      s.destinos.mockResolvedValue(destinoIsma);
      s.hoja.mockResolvedValue(hojaIsma('', { enviado: 0, regreso_ayer: 5 } as any));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      expect(await screen.findByLabelText('Enviado CHINOS')).toHaveValue(0);
      expect(screen.queryByText(/\+5/)).toBeNull();
      expect(screen.queryByLabelText('Bueno CHINOS')).toBeNull();
    });

    it('🔴 regresó: ENVIADO y MERMA del mismo pan van en UN renglón', async () => {
      s.destinos.mockResolvedValue([{ ...destinoIsma[0], estado: 'regreso' as const }]);
      s.hoja.mockResolvedValue(hojaIsma('liquidado', { enviado: 20, merma: 3 }));
      s.guardarMerma.mockResolvedValue(hojaIsma('liquidado', { enviado: 22, merma: 4 }));
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('ISMA');
      fireEvent.change(await screen.findByLabelText('Enviado CHINOS'), { target: { value: '22' } });
      fireEvent.change(screen.getByLabelText('Merma CHINOS'), { target: { value: '4' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(s.guardarMerma).toHaveBeenCalledWith(expect.any(String), 'ISMA', [{ item_code: '1003', enviado: 22, merma: 4 }]));
    });
  });

  // 23-sep: dos vistas en la misma pantalla
  it('🔴 la pestaña «Estado de cuenta» cambia la vista y esconde la captura del día', async () => {
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    expect(screen.getByLabelText('Fecha')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Estado de cuenta' }));
    expect(screen.getByText('VISTA ESTADO DE CUENTA')).toBeInTheDocument();
    expect(screen.queryByLabelText('Fecha')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Captura del día' }));
    expect(screen.queryByText('VISTA ESTADO DE CUENTA')).toBeNull();
  });

  // 23-sep: excepción — vendió menos que su sueldo
  it('🔴 camioneta que vende menos que su sueldo: 10% del sueldo completo y aviso de lo que se le debe', async () => {
    const r = { item_code: '1003', producto: 'CHINOS', departamento: 'PAN DULCE', categoria: 'PAN MANTECA',
      impuesto: 'tasa0', pedido: 10, enviado: 10, merma: 9, precio: 12, importe: 12 };
    s.destinos.mockResolvedValue([{ destino: 'MARTIN', grupo: 'CAMIONETAS', camioneta: true, total: 12, comision: 12, se_debe: 0, estado: 'regreso', factura: null }]);
    s.hoja.mockResolvedValue({ destino: 'MARTIN', camioneta: true, etapa: 'liquidado', renglones: [r], total: 12, comision: 12, se_debe: 0, a_favor: 189.2, factura: null });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('MARTIN');
    await screen.findByLabelText('Merma CHINOS');
    expect(screen.getByText('Comisión 10%').nextSibling).toHaveTextContent('$1.20');   // no −$188
    expect(screen.getByRole('note')).toHaveTextContent('la panadería le debe $189.20 a MARTIN');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y cobrar' }));
    expect(await screen.findByText(/le debe \$189\.20 a MARTIN \(por nómina\)/)).toBeInTheDocument();
  });
  // 20-oct (Diemar): LLEGÓ lo anota el destino; la Hoja lo ve contra lo ENVIADO guardado y no lo toca
  it('🔴 LLEGÓ: solo lectura, ámbar si llegó menos, * si se supuso; sin cuenta no hay columna', async () => {
    const OJOS = { ...R, item_code: '1005', producto: 'OJOS', enviado: 36 };
    const PAY = { ...R, item_code: '1006', producto: 'PAY', enviado: 12 };
    s.hoja.mockResolvedValue({ ...hoja(), con_llegada: true, renglones: [
      { ...R, enviado: 60, llego: 58 }, { ...OJOS, llego: 36 }, { ...PAY, llego: 12, llego_supuesto: true }] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.getByRole('columnheader', { name: 'LLEGÓ' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Llegó/i)).toBeNull();                        // ninguna casilla
    const fila = (n: string) => screen.getByLabelText(`Enviado ${n}`).closest('tr')!;
    expect(within(fila('CONCHAS')).getByText('58')).toHaveClass('hoja-llego--falta');
    expect(within(fila('OJOS')).getByText('36', { selector: '.hoja-llego' })).not.toHaveClass('hoja-llego--falta');
    expect(within(fila('PAY')).getByText('12 *')).toHaveClass('hoja-llego--supuesto');
  });

  // 05-nov (Diemar): «te mandamos 25, le llegaron 20» — Luis ajusta ENVIADO a lo que llegó de un golpe
  it('🔴 Ajustar a lo que llegó: llena ENVIADO con lo ANOTADO (no lo supuesto), y se cobra hasta guardar', async () => {
    const OJOS = { ...R, item_code: '1005', producto: 'OJOS', enviado: 36 };
    const PAY = { ...R, item_code: '1006', producto: 'PAY', enviado: 12 };
    s.hoja.mockResolvedValue({ ...hoja(), con_llegada: true, renglones: [
      { ...R, enviado: 25, llego: 20 }, { ...OJOS, llego: 36 }, { ...PAY, llego: 10, llego_supuesto: true }] });
    s.guardar.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.click(await screen.findByRole('button', { name: 'Ajustar a lo que llegó (1)' }));
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(20);
    expect(screen.getByLabelText('Enviado OJOS')).toHaveValue(36);
    expect(screen.getByLabelText('Enviado PAY')).toHaveValue(12);              // supuesto: no se toca
    expect(screen.queryByRole('button', { name: /Ajustar a lo que llegó/ })).toBeNull();   // ya cuadra
    expect(s.guardar).not.toHaveBeenCalled();                                    // solo llena; no guarda solo
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(s.guardar).toHaveBeenCalledWith(expect.any(String), 'DELI', [{ item_code: '1047', enviado: 20 }]));
  });

  it('Ajustar a lo que llegó: un destino cobrado no lo ofrece', async () => {
    s.hoja.mockResolvedValue({ ...hoja({ name: 'SI-1', outstanding_amount: 0 }), con_llegada: true, renglones: [{ ...R, enviado: 25, llego: 20 }] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByRole('button', { name: /Ajustar a lo que llegó/ })).toBeNull();
  });

  // 09-nov (Diemar): «que nada se cierre de forma automática» — el LLEGÓ lo cierra Luis
  it('🔴 Cerrar/Reabrir llegada: solo si el servidor lo permite, manda el destino y conserva lo tecleado', async () => {
    const base = { ...hoja(), con_llegada: true, renglones: [{ ...R, enviado: 25, llego: null }] };
    s.hoja.mockResolvedValue({ ...base, puede_cerrar_llegada: false });
    const { unmount } = render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByRole('button', { name: /llegada/ })).toBeNull();          // Héctor no lo ve
    unmount();

    s.hoja.mockResolvedValue({ ...base, puede_cerrar_llegada: true, llegada_cerrada: false });
    s.cerrarLlegada.mockResolvedValue({ ...base, puede_cerrar_llegada: true, llegada_cerrada: true,
      renglones: [{ ...R, enviado: 25, llego: 25, llego_supuesto: true }] });
    s.reabrirLlegada.mockResolvedValue({ ...base, puede_cerrar_llegada: true, llegada_cerrada: false });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar llegada' }));
    await waitFor(() => expect(s.cerrarLlegada).toHaveBeenCalledWith(expect.any(String), 'DELI'));
    expect(await screen.findByText('25 *')).toHaveClass('hoja-llego--supuesto');
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(30);               // no tiró lo tecleado
    expect(s.reabrirLlegada).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reabrir llegada' }));
    await waitFor(() => expect(s.reabrirLlegada).toHaveBeenCalledWith(expect.any(String), 'DELI'));
    expect(await screen.findByRole('button', { name: 'Cerrar llegada' })).toBeInTheDocument();
  });

  it('LLEGÓ: sin con_llegada no sale la columna', async () => {
    s.hoja.mockResolvedValue(hoja());
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByRole('columnheader', { name: 'LLEGÓ' })).toBeNull();
  });

  // 29-oct: buscador — filtra lo que se ve, pero Guardar manda también lo que quedó escondido
  it('🔴 buscador: esconde lo que no coincide y Guardar manda también lo escondido', async () => {
    const OJOS = { ...R, item_code: '1005', producto: 'OJOS' };
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [R, OJOS] });
    s.guardar.mockResolvedValue({ ...hoja(), renglones: [R, OJOS] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado OJOS'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Buscar pan'), { target: { value: 'cónch' } });
    expect(screen.queryByLabelText('Enviado OJOS')).toBeNull();
    expect(screen.getByLabelText('Enviado CONCHAS')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar pan'), { target: { value: '1005' } });
    expect(screen.getByLabelText('Enviado OJOS')).toHaveValue(30);
    fireEvent.change(screen.getByLabelText('Buscar pan'), { target: { value: 'zzz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(s.guardar).toHaveBeenCalled());
    expect(s.guardar.mock.calls[0][2]).toEqual([expect.objectContaining({ item_code: '1005', enviado: 30 })]);
  });

  it('🔴 fase 3: el destino anota LLEGÓ → aviso del socket → aparece sin esperar el minuto (otro destino/día no)', async () => {
    const base = { ...hoja(), con_llegada: true, sitio: 'bakedata.local', clave_destino: 'DELI' };
    s.hoja.mockResolvedValue({ ...base, renglones: [{ ...R, enviado: 60, llego: null }] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByLabelText('Enviado CONCHAS');
    await waitFor(() => expect(socket.oyentes).not.toBeNull());
    const pedidas = s.hoja.mock.calls.length;
    const fecha = s.hoja.mock.calls[0][0];
    act(() => socket.oyentes.alEvento('hoja_llegada', { fecha, clave_destino: 'ZAKIA' }));
    act(() => socket.oyentes.alEvento('hoja_llegada', { fecha: '2000-01-01', clave_destino: 'DELI' }));
    expect(s.hoja.mock.calls.length).toBe(pedidas);
    s.hoja.mockResolvedValue({ ...base, renglones: [{ ...R, enviado: 999, llego: 58 }] });
    act(() => socket.oyentes.alEvento('hoja_llegada', { fecha, clave_destino: 'DELI' }));
    const fila = screen.getByLabelText('Enviado CONCHAS').closest('tr')!;
    await waitFor(() => expect(within(fila).getByText('58')).toBeInTheDocument());
    expect(s.hoja.mock.calls.length).toBe(pedidas + 1);
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(60);     // ENVIADO no se pisa
  });

  it('🔴 17-dic: pestaña «Producción realizada» solo si el servidor dice que sí, con la MISMA fecha de la Hoja', async () => {
    s.puedeRealizado.mockResolvedValue(true);
    const { unmount, container } = render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value: '2026-12-18' } });
    fireEvent.click(await screen.findByRole('tab', { name: 'Producción realizada' }));
    expect(screen.getByText('VISTA REALIZADO 2026-12-18')).toBeInTheDocument();
    expect(screen.queryByLabelText('Destino')).toBeNull();               // la captura se va mientras tanto
    unmount();
    s.puedeRealizado.mockResolvedValue(false);
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await waitFor(() => expect(s.puedeRealizado).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('tab', { name: 'Producción realizada' })).toBeNull();
  });

  it('🔴 17-dic: al pararse en el ENVIADO sale «Ex:N», baja al teclear y se mueve con el socket; fuera, se va', async () => {
    // salieron 50; entre todos ya se mandaron 30, de ellos 10 son de ESTE destino → para él quedan 50 − 20 = 30
    s.hoja.mockResolvedValue({ ...hoja(), sitio: 'bakedata.local', clave_destino: 'DELI',
      renglones: [{ ...R, enviado: 10 }], existencia: { '1047': { realizadas: 50, enviado: 30 } } });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.focus(input);
    expect(screen.getByRole('status')).toHaveTextContent('Ex:20');      // 50 − 20 de los demás − 10 de aquí
    fireEvent.change(input, { target: { value: '25' } });
    expect(screen.getByRole('status')).toHaveTextContent('Ex:5');
    await waitFor(() => expect(socket.oyentes).not.toBeNull());
    const fecha = s.hoja.mock.calls[0][0];
    act(() => socket.oyentes.alEvento('hoja_existencia', { fecha, enviado: { '1047': 40 } }));   // otro mandó 10 más
    expect(screen.getByRole('status')).toHaveTextContent('Ex:-5');
    expect(screen.getByRole('status')).toHaveClass('hoja-quedan--falta');
    act(() => socket.oyentes.alEvento('hoja_existencia', { fecha: '2000-01-01', realizadas: { '1047': 999 } }));
    expect(screen.getByRole('status')).toHaveTextContent('Ex:-5');      // otro día no
    act(() => socket.oyentes.alEvento('hoja_existencia', { fecha, realizadas: { '1047': 60 } }));
    expect(screen.getByRole('status')).toHaveTextContent('Ex:5');
    fireEvent.blur(input);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('🔴 22-dic: «Ex:N» de una camioneta con regreso de ayer = nuevas + las suyas de ayer − lo tecleado', async () => {
    s.hoja.mockResolvedValue({ ...hoja(), renglones: [{ ...R, enviado: 0, regreso_ayer: 6 }], existencia: { '1047': { realizadas: 10, enviado: 0 } } });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const input = await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.focus(input);
    expect(screen.getByRole('status')).toHaveTextContent('Ex:16');      // 10 nuevas + 6 de ayer
    fireEvent.change(input, { target: { value: '3' } });
    expect(screen.getByRole('status')).toHaveTextContent('Ex:13');
    fireEvent.change(input, { target: { value: '8' } });
    expect(screen.getByRole('status')).toHaveTextContent('Ex:8');
    fireEvent.change(input, { target: { value: '17' } });
    expect(screen.getByRole('status')).toHaveTextContent('Ex:-1');      // aquí truena el tope del servidor
  });

  it('17-dic: sin realizadas capturadas dice «Ex:—»; sin existencia (pan sin tope) no dice nada', async () => {
    s.hoja.mockResolvedValue({ ...hoja(), existencia: { '1047': { realizadas: null, enviado: 0 } } });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.focus(await screen.findByLabelText('Enviado CONCHAS'));
    expect(screen.getByRole('status')).toHaveTextContent('Ex:—');
  });

  // 29-oct: lo que el destino anota en Mi cuenta aparece sin recargar; ENVIADO no se pisa
  it('🔴 LLEGÓ se relee cada minuto y solo copia LLEGÓ', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      s.hoja.mockResolvedValue({ ...hoja(), con_llegada: true, renglones: [{ ...R, enviado: 60, llego: null }] });
      render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
      await elegir('DELI');
      await screen.findByLabelText('Enviado CONCHAS');
      s.hoja.mockResolvedValue({ ...hoja(), con_llegada: true, renglones: [{ ...R, enviado: 999, llego: 58 }] });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      const fila = screen.getByLabelText('Enviado CONCHAS').closest('tr')!;
      await waitFor(() => expect(within(fila).getByText('58')).toBeInTheDocument());
      expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(60);   // ENVIADO no se pisa
      // 29-oct: escondida (otra pestaña, tablet bloqueada) no pregunta; al volver, sí
      const pedidas = s.hoja.mock.calls.length;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
      expect(s.hoja.mock.calls.length).toBe(pedidas);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(s.hoja.mock.calls.length).toBe(pedidas + 1);
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      vi.useRealTimers();
    }
  });
});

describe('HojaDelDia — lo tecleado sin guardar (25-sep)', () => {
  const dia = (destino: string) => ({ destino, grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar' as const, factura: null });
  const guardadoEnDisco = () => JSON.stringify([...almacen.values()].map(v => v.datos));

  beforeEach(() => {
    vi.resetAllMocks();
    s.puedeRealizado.mockResolvedValue(false);
    almacen.clear();
    s.destinos.mockResolvedValue([dia('DELI'), dia('ZAKIA')]);
    s.hoja.mockImplementation(async (_f: string, destino: string) => ({ ...hoja(), destino }));
  });

  it('🔴 cambiar de destino y volver NO tira lo tecleado, y el dropdown avisa «sin guardar»', async () => {
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    await elegir('ZAKIA');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'ZAKIA' })).toBeInTheDocument());
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(0);
    expect(screen.getByRole('option', { name: /^DELI ·.*sin guardar$/ })).toBeInTheDocument();
    await elegir('DELI');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'DELI' })).toBeInTheDocument());
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(30);
    expect(s.guardar).not.toHaveBeenCalled();
  });

  // 22-dic (captura de Diemar, MARMOLEADO): salieron 16, guardados 12 en otros; 4 tecleados en DELI sin guardar →
  // ZAKIA ya no debe decir Ex:4 (antes lo decía y la ronda tronaba al guardar: «se mandarían 20»)
  it('🔴 Ex:N descuenta lo tecleado SIN guardar en los otros destinos de la ronda', async () => {
    s.hoja.mockImplementation(async (_f: string, destino: string) => ({ ...hoja(), destino,
      renglones: [{ ...R, enviado: destino === 'ZAKIA' ? 2 : 0 }],
      existencia: { '1047': { realizadas: 16, enviado: 12, destinos: { ZAKIA: [2, 0] as [number, number], ISMA: [10, 0] as [number, number] } } } }));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    const deli = await screen.findByLabelText('Enviado CONCHAS');
    fireEvent.focus(deli);
    expect(screen.getByRole('status')).toHaveTextContent('Ex:4');
    fireEvent.change(deli, { target: { value: '4' } });
    expect(screen.getByRole('status')).toHaveTextContent('Ex:0');
    await elegir('ZAKIA');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'ZAKIA' })).toBeInTheDocument());
    fireEvent.focus(screen.getByLabelText('Enviado CONCHAS'));
    expect(screen.getByRole('status')).toHaveTextContent('Ex:0');        // 16 − 12 − 4 de DELI sin guardar
    fireEvent.change(screen.getByLabelText('Enviado CONCHAS'), { target: { value: '5' } });   // sus 2 guardados → 5
    expect(screen.getByRole('status')).toHaveTextContent('Ex:-3');
  });

  it('🔴 recargar la página conserva lo tecleado', async () => {
    const { unmount } = render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    await waitFor(() => expect(guardadoEnDisco()).toContain('"1047":"30"'), { timeout: 2000 });
    unmount();
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(30));
  });

  // 12-oct: en el paso 3 el ENVIADO se teclea; abrir la camioneta no debe tirar el cuadre a medias
  it('🔴 camioneta que regresó: volver a abrirla conserva el ENVIADO tecleado', async () => {
    const camion = { ...dia('MARTIN'), grupo: 'CAMIONETAS', camioneta: true, estado: 'regreso' as const };
    s.destinos.mockResolvedValue([camion, dia('DELI')]);
    s.hoja.mockImplementation(async (_f: string, destino: string) => (destino === 'MARTIN'
      ? { ...hoja(), destino, camioneta: true, etapa: 'liquidado', renglones: [{ ...R, enviado: 20, merma: 2 }] }
      : { ...hoja(), destino }));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('MARTIN');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '22' } });
    await waitFor(() => expect(guardadoEnDisco()).toContain('"1047":"22"'), { timeout: 2000 });
    await elegir('DELI');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'DELI' })).toBeInTheDocument());
    await elegir('MARTIN');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'MARTIN' })).toBeInTheDocument());
    expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(22);
  });

  it('🔴 Guardar vacía el borrador de ese destino (ya está en el servidor)', async () => {
    s.guardar.mockResolvedValue({ ...hoja(), renglones: [{ ...R, enviado: 30 }] });
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    await waitFor(() => expect(almacen.size).toBe(1), { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(s.guardar).toHaveBeenCalled());
    await waitFor(() => expect(almacen.size).toBe(0), { timeout: 2000 });
    expect(screen.queryByRole('option', { name: /sin guardar/ })).toBeNull();
  });

  it('🔴 destino ya cobrado ignora el borrador viejo: enseña lo del servidor', async () => {
    // en disco: 30 tecleados a DELI que nunca se guardaron; luego alguien lo cobró con 0
    almacen.set('hoja-dia', { datos: { [hoyISO()]: { DELI: { enviado: { 1047: '30' } } } }, actualizado: 'x' });
    s.hoja.mockResolvedValue(hoja({ name: 'ACC-SINV-2026-00099', grand_total: 0, outstanding_amount: 0 }));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    await screen.findByText(/ACC-SINV-2026-00099/);
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(0));
  });
});

describe('HojaDelDia — Guardar todo (25-sep)', () => {
  const dia = (destino: string, estado: any = 'sin_capturar') => ({ destino, grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado, factura: null });

  beforeEach(() => {
    vi.resetAllMocks();
    s.puedeRealizado.mockResolvedValue(false);
    almacen.clear();
    s.hoja.mockImplementation(async (_f: string, destino: string) => ({ ...hoja(), destino }));
  });

  it('🔴 manda la ronda de todos los destinos en UNA llamada y vacía el borrador', async () => {
    s.destinos.mockResolvedValue([dia('DELI'), dia('ZAKIA')]);
    s.guardarTodo.mockResolvedValue(['DELI', 'ZAKIA']);
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    await elegir('ZAKIA');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'ZAKIA' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Enviado CONCHAS'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar todo (2)' }));
    await waitFor(() => expect(s.guardarTodo).toHaveBeenCalledTimes(1));
    expect(s.guardarTodo).toHaveBeenCalledWith(hoyISO(), {
      DELI: [{ item_code: '1047', enviado: 30 }], ZAKIA: [{ item_code: '1047', enviado: 5 }] });
    expect(s.guardar).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Guardar todo/ })).toBeNull());
    await waitFor(() => expect(almacen.size).toBe(0), { timeout: 2000 });
  });

  it('🔴 un destino ya cobrado no va en la ronda (tumbaría a los demás)', async () => {
    // más un borrador de OTRO día, que la ronda de hoy no debe tocar
    almacen.set('hoja-dia', { datos: { [hoyISO()]: { DELI: { enviado: { 1047: '30' } }, ZAKIA: { enviado: { 1047: '5' } } },
      '2026-01-02': { DELI: { enviado: { 1047: '7' } } } }, actualizado: 'x' });
    s.destinos.mockResolvedValue([dia('DELI', 'confirmado'), dia('ZAKIA')]);
    s.guardarTodo.mockResolvedValue(['ZAKIA']);
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar todo (1)' }));
    await waitFor(() => expect(s.guardarTodo).toHaveBeenCalledWith(hoyISO(), { ZAKIA: [{ item_code: '1047', enviado: 5 }] }));
    await waitFor(() => expect(almacen.get('hoja-dia')?.datos).toEqual({ '2026-01-02': { DELI: { enviado: { 1047: '7' } } } }), { timeout: 2000 });
  });

  it('🔴 si el servidor rechaza la ronda, lo tecleado se queda y se ve el error', async () => {
    almacen.set('hoja-dia', { datos: { [hoyISO()]: { ZAKIA: { enviado: { 1047: '5' } } } }, actualizado: 'x' });
    s.destinos.mockResolvedValue([dia('ZAKIA')]);
    s.guardarTodo.mockRejectedValue(Object.assign(new Error('ZAKIA ya se cobró'), { status: 417 }));  // rechazo real: FrappeBase pone status
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar todo (1)' }));
    expect(await screen.findByText('ZAKIA ya se cobró')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar todo (1)' })).toBeInTheDocument();
    await elegir('ZAKIA');
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).toHaveValue(5));
  });

  it('🔴 mientras guarda no se teclea (al terminar se vacía el borrador y se comería lo nuevo)', async () => {
    s.destinos.mockResolvedValue([dia('DELI')]);
    let responder: (v: string[]) => void = () => {};
    s.guardarTodo.mockReturnValue(new Promise(r => { responder = r; }));
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar todo (1)' }));
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).toBeDisabled());
    await act(async () => { responder(['DELI']); });
    await waitFor(() => expect(screen.getByLabelText('Enviado CONCHAS')).not.toBeDisabled());
  });

});

// 11-dic (2b): «Guardar» sin red no tira lo tecleado: aviso fijo y se reintenta solo (Guardar todo del borrador);
// un rechazo del servidor (4xx) sigue en el modal y NO se reintenta.
describe('HojaDelDia — sin conexión al guardar (2b)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    s.puedeRealizado.mockResolvedValue(false);
    almacen.clear();
    s.destinos.mockResolvedValue([{ destino: 'DELI', grupo: 'CLIENTES', camioneta: false, total: 0, comision: 0, se_debe: 0, estado: 'sin_capturar', factura: null }]);
    s.hoja.mockResolvedValue(hoja());
  });
  const teclearYGuardar = async () => {
    render(<MemoryRouter><HojaDelDia /></MemoryRouter>);
    await elegir('DELI');
    fireEvent.change(await screen.findByLabelText('Enviado CONCHAS'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  };

  it('sin red: aviso, sin modal; vuelve la red y «Guardar todo» lo mete solo', async () => {
    s.guardar.mockRejectedValue(new Error('Sin conexión con el servidor.'));
    s.guardarTodo.mockResolvedValue(['DELI']);
    await teclearYGuardar();
    await screen.findByText(/Sin conexión: lo tecleado NO se ha guardado/);
    expect(screen.queryByText('Sin conexión con el servidor.')).toBeNull();
    await waitFor(() => expect(s.guardarTodo).toHaveBeenCalledWith(expect.any(String), { DELI: [{ item_code: '1047', enviado: 30 }] }),
      { timeout: 7000 });
    await waitFor(() => expect(screen.queryByText(/lo tecleado NO se ha guardado/)).toBeNull());
  }, 10000);

  it('4xx (ya cobrado): modal con el mensaje, sin aviso de red y sin reintento', async () => {
    s.guardar.mockRejectedValue(Object.assign(new Error('DELI ya se cobró'), { status: 417 }));
    await teclearYGuardar();
    await screen.findByText('DELI ya se cobró');
    expect(screen.queryByText(/lo tecleado NO se ha guardado/)).toBeNull();
    await new Promise(r => setTimeout(r, 5600));
    expect(s.guardarTodo).not.toHaveBeenCalled();
  }, 10000);
});
