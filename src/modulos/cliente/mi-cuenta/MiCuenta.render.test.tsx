import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MiCuenta, { claseLlego, facturadoPorDia, llegadasCambiadas, pctPagado, surtido, techo, totalesFacturas } from './MiCuenta';
import { fechaCorta, fechaLarga, rangoFechas } from '../../../compartido/utils/hora';
import { clienteService } from './frappeCliente';
import { getRoleConfig } from '../../../app/roles';

const ir = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => ir }));
vi.mock('../../../app/Layout', () => ({ default: ({ children }: any) => <div>{children}</div> }));
// IndexedDB en memoria: sobrevive al desmontar (la «recarga» del borrador de Te llegó, 09-nov)
const almacen = vi.hoisted(() => new Map<string, any>());
vi.mock('../../../compartido/db/borradorLocal', () => ({
  cargarBorradorForm: async (k: string) => almacen.get(k),
  guardarBorradorForm: async (k: string, datos: any) => { if (datos == null) almacen.delete(k); else almacen.set(k, { datos, actualizado: 'x' }); },
  borrarBorradorForm: async (k: string) => { almacen.delete(k); },
}));
vi.mock('./frappeCliente', () => ({ clienteService: { miCuenta: vi.fn(), miPedido: vi.fn(), confirmarLlegada: vi.fn(), miFactura: vi.fn() } }));
const sesion = vi.hoisted(() => ({ user: null as any }));
vi.mock('../../../compartido/services/frappeAuth', () => ({ auth: { getUser: () => sesion.user } }));
const s = vi.mocked(clienteService);
// socket simulado (11-dic, fase 3): se guardan los oyentes para disparar avisos desde el test
const socket = vi.hoisted(() => ({ oyentes: null as any, sitio: '' }));
vi.mock('../../operaciones/pedido-vivo/realtime', () => ({
  escucharRealtime: (sitio: string, o: any) => { socket.sitio = sitio; socket.oyentes = o; return () => { socket.oyentes = null; }; },
}));

const dia = (renglones: any[], abierta = false) => ({ renglones, abierta });
const pan = (item_code: string, producto: string, piezas: number, enviado: number, llego: number | null = null, llego_supuesto = false) =>
  ({ item_code, producto, piezas, enviado, precio: 14, llego, llego_supuesto });

const CUENTA = {
  cliente: 'ALEJANDRO TORRES', desde: '2026-10-01', hasta: '2026-10-16', saldo: 329439.68,
  antiguedad: [{ tramo: '0 a 7 días', monto: 164284.68 }, { tramo: '8 a 30 días', monto: 165155 },
    { tramo: '31 a 60 días', monto: 0 }, { tramo: 'Más de 60 días', monto: 0 }],
  pedidos: [{ fecha: '2026-10-15', piezas: 1451, enviado: 1400 }],
  facturas: [
    { factura: 'ACC-SINV-1', fecha: '2026-10-15', tipo: 'pan' as const, total: 14272, pagado: 0, debe: 14272 },
    { factura: 'ACC-SINV-2', fecha: '2026-10-15', tipo: 'abarrote' as const, total: 500, pagado: 200, debe: 300 },
  ],
  envios: [], envios_truncados: false,
};

// 16-oct (Diemar): Alejandro ve SOLO lo suyo, de lectura
describe('Mi cuenta (cliente)', () => {
  beforeEach(() => { vi.clearAllMocks(); sesion.user = null; s.miCuenta.mockResolvedValue(CUENTA); });

  // 27-nov: + /pedido-vivo (DELI y P.REAL capturan su columna; el servidor rechaza a los demás clientes).
  it('el nivel Cliente solo entra a /mi-cuenta y al pedido en vivo', () => {
    const c = getRoleConfig('Cliente');
    expect(c.rutas).toEqual(['/mi-cuenta', '/pedido-vivo']);
    expect(c.inicio).toBe('/mi-cuenta');
    expect(c.modulosPanel).toEqual([]);
  });

  // 30-nov: el cliente no tiene barra de menú; el pedido en vivo se abre desde aquí, solo DELI y P.REAL
  it('«Pedido en vivo» en el menú solo para quien captura (P.REAL sí, ZAKIA no)', async () => {
    const { unmount } = render(<MiCuenta />);
    fireEvent.click(await screen.findByRole('button', { name: /Pedido en vivo/ }));
    expect(ir).toHaveBeenCalledWith('/pedido-vivo');
    unmount();
    s.miCuenta.mockResolvedValue({ ...CUENTA, cliente: 'ZAKIA' });
    render(<MiCuenta />);
    await screen.findByText('ZAKIA');
    expect(screen.queryByRole('button', { name: /Pedido en vivo/ })).toBeNull();
  });

  it('🔴 «Ventas y corte» solo para el cliente que corta su caja', async () => {
    sesion.user = { email: 'a', role: 'Cliente', puedeCorte: true };
    const { unmount } = render(<MiCuenta />);
    fireEvent.click(await screen.findByRole('button', { name: /Ventas y corte/ }));
    expect(ir).toHaveBeenCalledWith('/consultas/pos');
    unmount();
    sesion.user = { email: 'z', role: 'Cliente', puedeCorte: false };
    render(<MiCuenta />);
    await screen.findByRole('button', { name: /Pedido en vivo/ });
    expect(screen.queryByRole('button', { name: /Ventas y corte/ })).toBeNull();
  });

  it('totales del periodo suman las facturas', () => {
    expect(totalesFacturas(CUENTA.facturas)).toEqual({ total: 14772, pagado: 200, debe: 14572 });
  });

  it('% pagado (tope 100), surtido, tope del eje y facturado por día', () => {
    expect(pctPagado({ total: 14772, pagado: 200 })).toBe(1);
    expect(pctPagado({ total: 0, pagado: 0 })).toBe(0);
    expect(pctPagado({ total: 100, pagado: 150 })).toBe(100);
    expect(surtido(1451, 1400)).toBe(96);
    expect(surtido(10, 12)).toBe(100);          // lo de más no pasa de 100
    expect(surtido(0, 5)).toBeNull();           // sin pedido no hay %
    expect([techo(14772), techo(180), techo(200), techo(0.4), techo(0)]).toEqual([20000, 200, 200, 0.5, 1]);  // 200 justo no brinca a 500
    expect(facturadoPorDia(CUENTA.facturas)).toEqual([{ fecha: '2026-10-15', pagado: 200, debe: 14572 }]);
  });

  it('fechas bonitas sin correrse un día (UTC)', () => {
    expect(fechaCorta('2026-10-02')).toBe('vie 2 oct');
    expect(fechaLarga('2026-10-16')).toBe('vie 16 oct 2026');
    expect(rangoFechas('2026-10-01', '2026-10-16')).toBe('1 – 16 oct 2026');
    expect(rangoFechas('2026-09-28', '2026-10-16')).toBe('28 sep – 16 oct 2026');
    expect(rangoFechas('2025-12-29', '2026-01-04')).toBe('29 dic 2025 – 4 ene 2026');
  });

  it('enseña el saldo de toda la cuenta y, en Facturas, sus facturas', async () => {
    render(<MiCuenta />);
    expect(await screen.findByLabelText('Saldo')).toHaveTextContent('329,439.68');
    expect(screen.getByRole('img', { name: 'Pagado 1%' })).toBeInTheDocument();
    expect(screen.getByLabelText('Surtido')).toHaveTextContent('96%');
    expect(within(screen.getByRole('list', { name: 'Antigüedad del saldo' })).getByText('$165,155.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Facturas$/ }));
    const t = screen.getByRole('table', { name: 'Facturas' });
    expect(within(t).getByText('ACC-SINV-1')).toBeInTheDocument();
    expect(within(t).getByText('Abarrotes')).toBeInTheDocument();
  });

  it('«Ver pan» trae el pedido de ESE día', async () => {
    s.miPedido.mockResolvedValue(dia([pan('1001', 'MANTECADA GDE', 48, 40)]));
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Pedidos$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ver pan' }));
    await waitFor(() => expect(s.miPedido).toHaveBeenCalledWith('2026-10-15'));
    expect(await screen.findByText('MANTECADA GDE')).toBeInTheDocument();
  });

  // 19-oct (Diemar): «si el producto no tiene decimales, que no salgan»
  it('Envíos: cantidad entera sin decimales, fraccionaria con dos', async () => {
    s.miCuenta.mockResolvedValue({ ...CUENTA, envios: [
      { envio: 'MAT-1', fecha: '2026-10-15', item_code: 'A', producto: 'AZUCAR REFINADA', cantidad: 25, unidad: 'Kg', almacen: 'T' },
      { envio: 'MAT-1', fecha: '2026-10-15', item_code: 'B', producto: 'POLIPAPEL', cantidad: 2.5, unidad: 'Kg', almacen: 'T' }] });
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Envíos$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }));
    const t = screen.getByRole('table', { name: 'Envío MAT-1' });
    expect(within(t).getByText('25 Kg')).toBeInTheDocument();     // con el código viejo: «25.00 Kg»
    expect(within(t).getByText('2.50 Kg')).toBeInTheDocument();
  });

  // 02-nov (Diemar): «en vez de una por una, agrupar por no. de envío»; el mismo día puede haber dos
  it('Envíos: un renglón por folio (no por fecha), el más reciente arriba, «Ver» abre SUS productos', async () => {
    const e = (envio: string, fecha: string, producto: string, almacen: string) =>
      ({ envio, fecha, item_code: producto, producto, cantidad: 1, unidad: 'Kg', almacen });
    s.miCuenta.mockResolvedValue({ ...CUENTA, envios: [
      e('MAT-98', '2026-10-13', 'NATA', 'TIENDA - PUERTA'),
      e('MAT-100', '2026-10-15', 'AZUCAR REFINADA', 'TIENDA - PUERTA'), e('MAT-100', '2026-10-15', 'POLIPAPEL', 'TIENDA - PUERTA'),
      e('MAT-101', '2026-10-15', 'HARINA', 'TIENDA - PANQUELERIA')] });
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Envíos$/ }));
    const filas = within(screen.getByRole('table', { name: 'Envíos' })).getAllByRole('row').slice(1);
    expect(filas.map(f => within(f).getAllByRole('cell')[1].textContent)).toEqual(['MAT-101', 'MAT-100', 'MAT-98']);
    expect(within(filas[1]).getAllByRole('cell')[3].textContent).toBe('2');
    expect(screen.queryByText('POLIPAPEL')).not.toBeInTheDocument();
    fireEvent.click(within(filas[1]).getByRole('button', { name: 'Ver' }));
    const det = screen.getByRole('table', { name: 'Envío MAT-100' });
    expect(within(det).getByText('AZUCAR REFINADA')).toBeInTheDocument();
    expect(within(det).getByText('POLIPAPEL')).toBeInTheDocument();
    expect(within(det).queryByText('HARINA')).not.toBeInTheDocument();
    expect(screen.getAllByRole('table', { name: /^Envío / })).toHaveLength(1);   // solo ESE envío abierto
  });

  // 19-oct (Diemar): «el de ver pan no se ve el pan» — se pintaba debajo de TODA la tabla
  it('el más reciente arriba; el pan del día se abre justo debajo de ESE día', async () => {
    s.miCuenta.mockResolvedValue({ ...CUENTA, pedidos: [
      { fecha: '2026-10-01', piezas: 967, enviado: 1921 }, { fecha: '2026-10-02', piezas: 1215, enviado: 2338 }] });
    s.miPedido.mockResolvedValue(dia([pan('3001', 'BOLILLO', 0, 896)]));
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Pedidos$/ }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Ver pan' }))[0]);
    const fila = (await screen.findByText('BOLILLO')).closest('.mc-fila-detalle')!;
    expect(fila.previousElementSibling).toHaveTextContent('vie 2 oct 2026');
    expect(fila.nextElementSibling).toHaveTextContent('jue 1 oct 2026');
  });

  // FE-M5 (auditoría 11-nov): con red lenta la respuesta del día viejo llegaba DESPUÉS y lo pisaba.
  it('🔴 Ver pan: la respuesta tardía del día anterior no pisa al día abierto', async () => {
    s.miCuenta.mockResolvedValue({ ...CUENTA, pedidos: [
      { fecha: '2026-10-01', piezas: 10, enviado: 10 }, { fecha: '2026-10-02', piezas: 20, enviado: 20 }] });
    let soltarViejo: (v: any) => void = () => {};
    s.miPedido.mockImplementation((f: string) => f === '2026-10-01'
      ? new Promise(r => { soltarViejo = r; })
      : Promise.resolve(dia([pan('2002', 'CONCHA', 20, 20)])));
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Pedidos$/ }));
    const [ver02, ver01] = await screen.findAllByRole('button', { name: 'Ver pan' });
    fireEvent.click(ver01);                       // A (lento)
    fireEvent.click(ver02);                       // B (rápido)
    expect(await screen.findByText('CONCHA')).toBeInTheDocument();
    await act(async () => { soltarViejo(dia([pan('1001', 'MANTECADA GDE', 10, 10)])); });
    expect(screen.queryByText('MANTECADA GDE')).toBeNull();
    expect(screen.getByText('CONCHA')).toBeInTheDocument();
  });

  // 20-oct (Diemar): ve lo que se mandó (no lo toca) y anota lo que le LLEGÓ, pan por pan
  it('llegadasCambiadas: solo lo que cambia, entero y ≥ 0; vacío no va', () => {
    const rs = [pan('A', 'A', 1, 1, 5), pan('B', 'B', 1, 1), pan('C', 'C', 1, 1), pan('D', 'D', 1, 1), pan('E', 'E', 1, 1)];
    expect(llegadasCambiadas(rs, { A: '5', B: '0', C: '', D: '2.5', E: '-1' })).toEqual([{ item_code: 'B', llego: 0 }]);
    expect(llegadasCambiadas(rs, { A: '7' })).toEqual([{ item_code: 'A', llego: 7 }]);
  });

  async function abrirPan() {
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Pedidos$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ver pan' }));
  }

  it('29-oct: «Te llegó» se pinta contra lo mandado, como la Hoja', () => {
    expect(claseLlego(24, '22')).toBe('falta');
    expect(claseLlego(24, '30')).toBe('demas');
    expect(claseLlego(24, '24')).toBe('nada');
    expect(claseLlego(24, '')).toBe('nada');
    expect(claseLlego(0, '0')).toBe('nada');
  });

  it('hoy: «Se mandó» de lectura, «Te llegó» se teclea y manda SOLO lo cambiado, con el total', async () => {
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 40), pan('1002', 'OJOS', 36, 30)], true));
    s.confirmarLlegada.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 58), pan('1002', 'OJOS', 36, 30)], true));
    await abrirPan();
    const t = await screen.findByRole('table', { name: 'Pedido del 2026-10-15' });
    expect(within(t).getAllByRole('spinbutton')).toHaveLength(2);           // solo «Te llegó» se teclea
    const guardar = screen.getByRole('button', { name: 'Guardar lo que llegó' });
    expect(guardar).toBeDisabled();                                          // sin cambios no manda nada
    fireEvent.change(screen.getByLabelText('Te llegó CONCHA'), { target: { value: '58' } });
    fireEvent.click(guardar);
    await waitFor(() => expect(s.confirmarLlegada).toHaveBeenCalledWith('2026-10-15', [{ item_code: '1001', llego: 58 }]));
    await waitFor(() => expect(screen.getByLabelText('Te llegó CONCHA')).toHaveValue(58));
  });

  it('🔴 fase 3: matriz guarda ENVIADO → aviso del socket → se relee SU día al instante (otro día se ignora)', async () => {
    s.miPedido.mockResolvedValue({ ...dia([pan('1001', 'CONCHA', 60, 40)], true), sitio: 'bakedata.local' });
    await abrirPan();
    await screen.findByRole('table', { name: 'Pedido del 2026-10-15' });
    await waitFor(() => expect(socket.oyentes).not.toBeNull());
    expect(socket.sitio).toBe('bakedata.local');
    const antes = s.miPedido.mock.calls.length, resumen = s.miCuenta.mock.calls.length;
    act(() => socket.oyentes.alEvento('mi_pedido_cambio', { fecha: '2026-10-14' }));
    expect(s.miPedido.mock.calls.length).toBe(antes);                        // otro día: nada
    expect(s.miCuenta.mock.calls.length).toBe(resumen);
    s.miPedido.mockResolvedValue({ ...dia([pan('1001', 'CONCHA', 60, 55)], true), sitio: 'bakedata.local' });
    act(() => socket.oyentes.alEvento('mi_pedido_cambio', { fecha: '2026-10-15' }));
    await waitFor(() => expect(s.miPedido).toHaveBeenCalledTimes(antes + 1));
    expect(s.miCuenta).toHaveBeenCalledTimes(resumen + 1);                   // y el renglón del día de arriba
    await screen.findByText('55');
  });

  // 09-nov (Diemar): «si no lo guardan, va a valer» — lo tecleado sobrevive a cerrar la pestaña
  it('🔴 Te llegó: lo tecleado sin guardar vuelve al recargar, avisa, y Guardar lo borra', async () => {
    almacen.clear();
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60), pan('1002', 'OJOS', 36, 30)], true));
    s.confirmarLlegada.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 58), pan('1002', 'OJOS', 36, 30)], true));
    const { unmount } = render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Pedidos$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ver pan' }));
    fireEvent.change(await screen.findByLabelText('Te llegó CONCHA'), { target: { value: '58' } });
    await waitFor(() => expect([...almacen.values()].map(v => v.datos)).toEqual([{ 1001: '58' }]), { timeout: 5000 });
    expect([...almacen.keys()][0]).toMatch(/^mi-llegada\|2026-10-15/);         // por día (y por usuario)
    unmount();                                                                   // «cerró la pestaña»

    await abrirPan();
    await waitFor(() => expect(screen.getByLabelText('Te llegó CONCHA')).toHaveValue(58));
    expect(screen.getByText(/Recuperé lo que habías tecleado/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar lo que llegó' }));
    await waitFor(() => expect(s.confirmarLlegada).toHaveBeenCalledWith('2026-10-15', [{ item_code: '1001', llego: 58 }]));
    await waitFor(() => expect(almacen.size).toBe(0), { timeout: 5000 });        // ya está en el servidor
  });

  // 09-nov (Diemar): «el monto total de lo que va aquí, con sus categorías», como la Hoja
  it('🔴 Ver pan: tabla por departamento y el TOTAL tal cual del servidor (con descuento si lo hay)', async () => {
    s.miPedido.mockResolvedValue({ ...dia([pan('1001', 'CONCHA', 60, 60)], true),
      departamentos: [{ departamento: 'PAN DULCE', pedido: 707, enviado: 707, importe: 10660 },
                      { departamento: 'PAN BLANCO', pedido: 1090, enviado: 1122, importe: 5610 }],
      total: 16270, descuento: 6508, se_debe: 9762 });
    await abrirPan();
    const t = await screen.findByRole('table', { name: 'Por departamento' });
    expect(within(t).getAllByRole('row').map(r => r.textContent)).toEqual([
      'DepartamentoPedido (pz)Enviado (pz)Importe', 'PAN DULCE707707$10,660.00', 'PAN BLANCO1,0901,122$5,610.00']);
    expect(screen.getByLabelText('Total del día')).toHaveTextContent('$9,762.00');      // lo que se cobra: con descuento
    expect(screen.getByText(/descuento −\$6,508.00/)).toBeInTheDocument();
  });

  it('Ver pan: sin departamentos (servidor viejo o día vacío) no pinta tabla ni total', async () => {
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60)], true));
    await abrirPan();
    await screen.findByRole('table', { name: 'Pedido del 2026-10-15' });
    expect(screen.queryByRole('table', { name: 'Por departamento' })).toBeNull();
    expect(screen.queryByLabelText('Total del día')).toBeNull();
  });

  it('Te llegó: un día cerrado no restaura nada', async () => {
    almacen.clear();
    almacen.set('mi-llegada|2026-10-15', { datos: { 1001: '1' }, actualizado: 'x' });
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 58)]));
    await abrirPan();
    await screen.findByRole('table', { name: 'Pedido del 2026-10-15' });
    expect(screen.queryByText(/Recuperé/)).toBeNull();
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
  });

  it('cerrado: sin casillas; lo no anotado sale como lo mandado con *', async () => {
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 58), pan('1002', 'OJOS', 36, 30, 30, true)]));
    await abrirPan();
    const t = await screen.findByRole('table', { name: 'Pedido del 2026-10-15' });
    expect(within(t).queryAllByRole('spinbutton')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Guardar lo que llegó' })).not.toBeInTheDocument();
    expect(within(t).getByText('58')).toBeInTheDocument();
    expect(within(t).getByText('30 *')).toBeInTheDocument();
    expect(screen.getByText(/No lo anotaste antes de que se cerrara el día/)).toBeInTheDocument();
  });

  // 29-oct: buscador del pan del día; Guardar manda también lo que quedó escondido
  it('🔴 buscador: filtra el pan y Guardar manda también lo escondido', async () => {
    s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60), pan('1002', 'OJOS', 36, 30)], true));
    s.confirmarLlegada.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60, 58), pan('1002', 'OJOS', 36, 30)], true));
    await abrirPan();
    fireEvent.change(await screen.findByLabelText('Te llegó CONCHA'), { target: { value: '58' } });
    fireEvent.change(screen.getByLabelText('Buscar pan'), { target: { value: 'ojo' } });
    expect(screen.queryByLabelText('Te llegó CONCHA')).toBeNull();
    expect(screen.getByLabelText('Te llegó OJOS')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar lo que llegó' }));
    await waitFor(() => expect(s.confirmarLlegada).toHaveBeenCalledWith('2026-10-15', [{ item_code: '1001', llego: 58 }]));
  });

  // 29-oct: la relectura de cada minuto se pausa con la pestaña escondida o el celular bloqueado
  it('🔴 relee cada minuto solo si la pantalla se ve', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      s.miPedido.mockResolvedValue(dia([pan('1001', 'CONCHA', 60, 60)], true));
      await abrirPan();
      await screen.findByLabelText('Te llegó CONCHA');
      const pedidas = s.miPedido.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(s.miPedido.mock.calls.length).toBe(pedidas + 1);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
      expect(s.miPedido.mock.calls.length).toBe(pedidas + 1);
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      vi.useRealTimers();
    }
  });

  it('29-oct: Facturas, la más reciente arriba, «Ver» abre lo cobrado y hay total del periodo', async () => {
    s.miCuenta.mockResolvedValue({ ...CUENTA, facturas: [
      { factura: 'ACC-SINV-1', fecha: '2026-10-14', tipo: 'pan' as const, total: 336, pagado: 0, debe: 336 },
      { factura: 'ACC-SINV-2', fecha: '2026-10-15', tipo: 'abarrote' as const, total: 500, pagado: 200, debe: 300 }] });
    s.miFactura.mockResolvedValue([{ item_code: '1001', item_name: 'MANTECADA GDE', qty: 24, uom: 'PZA', precio: 14, importe: 336 } as any]);
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Facturas$/ }));
    const filas = within(await screen.findByLabelText('Facturas')).getAllByRole('row');
    expect(filas[1]).toHaveTextContent('ACC-SINV-2');
    expect(filas[filas.length - 1]).toHaveTextContent(/Total del periodo.*\$836\.00.*\$200\.00.*\$636\.00/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[1]);
    expect(s.miFactura).toHaveBeenCalledWith('ACC-SINV-1');
    const det = await screen.findByLabelText('Factura ACC-SINV-1');
    expect(det).toHaveTextContent('MANTECADA GDE');
    expect(det).toHaveTextContent(/24 PZA.*\$14\.00.*\$336\.00/);
    expect(det).toHaveTextContent(/Total de la factura.*\$336\.00/);
  });

  it('29-oct: dos clics rápidos — la respuesta vieja que llega tarde no pinta la otra factura', async () => {
    let soltarVieja: (v: any) => void = () => {};
    s.miFactura.mockImplementation((f: string) => (f === 'ACC-SINV-1'
      ? new Promise(r => { soltarVieja = r; })
      : Promise.resolve([{ item_code: 'A1', item_name: 'NESCAFÉ', qty: 1, uom: 'PZA', precio: 14, importe: 14 } as any])));
    render(<MiCuenta />);
    await screen.findByLabelText('Saldo');
    fireEvent.click(screen.getByRole('button', { name: /^Facturas$/ }));
    await screen.findByLabelText('Facturas');
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[1]);   // ACC-SINV-1 (lenta)
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[0]);   // ACC-SINV-2
    expect(await screen.findByLabelText('Factura ACC-SINV-2')).toHaveTextContent('NESCAFÉ');
    await act(async () => { soltarVieja([{ item_code: '1001', item_name: 'MANTECADA GDE', qty: 1, uom: 'PZA', precio: 14, importe: 14 }]); });
    expect(screen.getByLabelText('Factura ACC-SINV-2')).not.toHaveTextContent('MANTECADA');
  });
});
