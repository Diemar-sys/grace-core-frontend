import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  CAT: [['1001', 'MANTECADA GDE'], ['1002', 'OJOS'], ['1003', 'CHINOS'], ['1004', 'OREJAS'], ['1005', 'NUNCA LLEGÓ']].map(([item_code, item_name]) =>
    ({ item_code, item_name, custom_departamento: 'PAN DULCE', custom_precio_de_venta: 14 })),
  STOCK: [{ item_code: '1001', qty: 100 }, { item_code: '1002', qty: 3 }, { item_code: '1003', qty: 0 }, { item_code: '1004', qty: -5 }],
  pintadas: [] as string[], imprimir: vi.fn(), leerRechazadas: vi.fn(), reintentarErrores: vi.fn(), drainOutbox: vi.fn(), retirar: vi.fn(), corte: vi.fn(),
}));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: (f: () => unknown) => f() }));
vi.mock('../../../compartido/db/db', () => ({ db: { catalogo: { toArray: () => m.CAT }, outbox: { add: vi.fn() }, transaction: (...a: unknown[]) => (a[3] as () => unknown)(),
  stock: { toArray: () => m.STOCK, get: (c: string) => m.STOCK.find(s => s.item_code === c),
    update: (c: string, { qty }: { qty: number }) => { m.STOCK = m.STOCK.map(s => (s.item_code === c ? { ...s, qty } : s)); } } } }));
vi.mock('../../../compartido/services/printService', async (real) => ({ ...(await real<object>()), imprimirTicketTermico: m.imprimir, imprimirCorteTermico: m.corte }));
vi.mock('./PanDibujo', () => ({ default: ({ nombre }: { nombre: string }) => { m.pintadas.push(nombre); return null; } }));
vi.mock('../../../compartido/db/sync', () => ({ seedCatalogo: vi.fn(), seedStock: vi.fn(), drainOutbox: m.drainOutbox,
  leerRechazadas: m.leerRechazadas, reintentarErrores: m.reintentarErrores }));
vi.mock('../../../app/Layout', () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('./usePorRecibir', () => ({ usePorRecibir: () => ({ datos: null, error: '', releer: vi.fn(), poner: vi.fn() }) }));
vi.mock('../../../compartido/services/frappePOS', async (real) => { const r = await real<{ posService: object }>(); Object.assign(r.posService, { retirarCaja: m.retirar }); return r; });
import PuntoDeVenta from './POS';
import { db } from '../../../compartido/db/db';

const RECHAZADA = { uuid: 'u1', estado: 'error', created_at: '2026-07-06T18:11:26.341Z', total: 28, error: 'Item desconocido en la venta: MP_X',
  items: [{ item_code: 'MP_X', item_name: 'PAN VIEJO', qty: 2 }] };
beforeEach(() => { m.leerRechazadas.mockResolvedValue([]); m.reintentarErrores.mockResolvedValue(1); m.drainOutbox.mockResolvedValue(0); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
/** true = el navegador haría lo suyo (recargar) */
const tecla = (key: string, extra = {}) => fireEvent.keyDown(window, { key, ...extra });

describe('pantalla del POS', () => {
  it('F5 abre Cantidad y nunca recarga: ni sin renglón ni con el cobro abierto; Ctrl+F5 sí', async () => {
    render(<PuntoDeVenta />);
    expect(tecla('F5')).toBe(false);
    expect(tecla('F5', { ctrlKey: true })).toBe(true);
    fireEvent.click(document.getElementById('prod-1001')!);
    tecla('F10');
    await screen.findByRole('dialog');
    expect(tecla('F5')).toBe(false);
    expect(document.querySelectorAll('.pos-modal-overlay')).toHaveLength(1);
  });
  it('🔴 F7 retira de la caja de la sesión; si falla la red, el reintento lleva el MISMO identificador', async () => {
    m.retirar.mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValue({ name: 'MOV-1', caja: 'Grace POS - Paseos', importe: 200, motivo: 'Agua', hecho_por: 'Ana', fecha: '2026-12-29 14:00:00' });
    m.corte.mockResolvedValue({ ok: true });
    render(<PuntoDeVenta />);
    fireEvent.click(document.getElementById('prod-1001')!);
    expect(tecla('F7')).toBe(false);
    fireEvent.change(screen.getByLabelText('Importe'), { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Agua' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar retiro' }));
    await screen.findByText('Sin conexión');
    expect((screen.getByLabelText('Importe') as HTMLInputElement).value).toBe('200');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar retiro' }));
    await screen.findByText('Retiro de $200.00 registrado');
    const [a, b] = m.retirar.mock.calls;
    expect(a).toEqual(b);
    expect(a[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(a[3]).toBeUndefined();
    expect(m.corte).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Cantidad de MANTECADA GDE: 1')).toBeTruthy();   // la venta a medias sigue ahí
  });
  it('F5 con renglón abre la ventana de cantidad', () => {
    render(<PuntoDeVenta />);
    fireEvent.click(document.getElementById('prod-1001')!);
    tecla('F5');
    expect(document.querySelectorAll('.pos-modal-overlay')).toHaveLength(1);
  });
  it('🔴 touch: tocar un pan, un departamento o un renglón deja el cursor en el código (el lector no repite el último pan)', () => {
    render(<PuntoDeVenta />);
    const codigo = document.getElementById('pos-busqueda')!;
    fireEvent.click(document.getElementById('prod-1001')!);
    for (const sel of ['#prod-1002', '.pos-depto', 'tbody tr td', '.pos-cant button']) {
      (document.querySelector('#pos-cliente') as HTMLElement).focus();
      expect([sel, fireEvent.mouseDown(document.querySelector(sel)!)]).toEqual([sel, false]);
      expect([sel, document.activeElement]).toEqual([sel, codigo]);
    }
    expect(fireEvent.mouseDown(document.querySelector('#pos-cliente')!)).toBe(true);   // escribir el cliente sí se puede
  });
  it('tocar la cantidad abre la ventana de ESE renglón', () => {
    render(<PuntoDeVenta />);
    for (const c of ['1001', '1002']) fireEvent.click(document.getElementById(`prod-${c}`)!);
    fireEvent.click(screen.getByLabelText('Cantidad de MANTECADA GDE: 1'));
    const campo = document.querySelector('.pos-cantidad-modal input')!;
    fireEvent.change(campo, { target: { value: '12' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    expect(screen.getByLabelText('Cantidad de MANTECADA GDE: 12')).toBeTruthy();
    expect(screen.getByLabelText('Cantidad de OJOS: 1')).toBeTruthy();
  });
  it('🔴 la existencia sale SIEMPRE: también la que sobra, la vendida de más y la que nunca llegó', () => {
    render(<PuntoDeVenta />);
    const dice = (c: string) => document.querySelector(`#prod-${c} .pos-card-stock`)?.textContent ?? null;
    expect(['1001', '1002', '1003', '1004', '1005'].map(dice)).toEqual(['Quedan 100', 'Quedan 3', 'Agotado', 'Faltan 5 por registrar', 'Agotado']);
    expect(document.querySelectorAll('.pos-card-stock--poco')).toHaveLength(1);
  });
  describe('🔴 baja al ir marcando', () => {
    const dice = (c: string) => document.querySelector(`#prod-${c} .pos-card-stock`)?.textContent;
    const toca = (c: string) => fireEvent.click(document.getElementById(`prod-${c}`)!);
    it('sumar, restar, vaciar y poner en espera; y solo repinta esa tarjeta', () => {
      render(<PuntoDeVenta />);
      m.pintadas.length = 0;
      toca('1001');
      expect(m.pintadas).toEqual(['MANTECADA GDE']);
      toca('1001');
      expect([dice('1001'), dice('1002')]).toEqual(['Quedan 98', 'Quedan 3']);
      fireEvent.click(document.querySelector('.pos-cant button')!);   // −
      expect(dice('1001')).toBe('Quedan 99');
      tecla('F8');   // en espera: ese pan sigue apartado
      expect(dice('1001')).toBe('Quedan 99');
      toca('1001');
      expect(dice('1001')).toBe('Quedan 98');
      fireEvent.click(screen.getByText('Vaciar'));
      expect(dice('1001')).toBe('Quedan 99');
    });
    it('avisa justo cuando se pasa, y deja vender', () => {
      render(<PuntoDeVenta />);
      for (let n = 0; n < 3; n++) toca('1002');
      expect([dice('1002'), screen.queryByText(/Verifica que haya/)]).toEqual(['Agotado', null]);
      toca('1002');
      expect(dice('1002')).toBe('Faltan 1 por registrar');
      expect(screen.getByText(/OJOS: el sistema no tiene existencia/)).toBeTruthy();
    });
    it('el renglón avisa en rojo cuando ya no alcanza, también tecleando la cantidad, y deja cobrar', async () => {
      render(<PuntoDeVenta />);
      const avisos = () => [...document.querySelectorAll('.pos-falta')].map(a => a.textContent);
      toca('1002');
      fireEvent.click(screen.getByLabelText('Cantidad de OJOS: 1'));
      const pon = (n: string) => { const c = document.querySelector('.pos-cantidad-modal input')!; fireEvent.change(c, { target: { value: n } }); fireEvent.keyDown(c, { key: 'Enter' }); };
      pon('3');
      expect(avisos()).toEqual([]);   // justo lo que hay
      fireEvent.click(screen.getByLabelText('Cantidad de OJOS: 3'));
      pon('61');
      toca('1003');
      expect(avisos()).toEqual(['Ya no alcanza: el sistema tiene 3', 'Ya no hay en el sistema']);
      tecla('F10');
      expect(await screen.findByRole('dialog')).toBeTruthy();
    });
    it('al cobrar baja UNA vez, también mientras imprime', async () => {
      const antes = m.STOCK;
      let acabar = () => {};
      m.imprimir.mockImplementation(() => new Promise<void>(r => { acabar = r; }));   // «¿Dónde imprimo?» espera a la persona
      render(<PuntoDeVenta />);
      for (let n = 0; n < 4; n++) toca('1001');
      tecla('F10');
      const cobrar = [...(await screen.findByRole('dialog')).querySelectorAll('button')].find(b => /cobrar|confirmar/i.test(b.textContent!))!;
      fireEvent.click(cobrar);
      await waitFor(() => expect(m.imprimir).toHaveBeenCalled());
      expect([m.STOCK[0].qty, dice('1001')]).toEqual([96, 'Quedan 96']);
      // el papel lleva el código de ESTA venta y el encabezado de la caja
      const [guardada, impresa] = [vi.mocked(db.outbox.add).mock.calls[0][0], m.imprimir.mock.calls[0][0]];
      expect(impresa.folio).toBe(guardada.uuid.slice(0, 8).toUpperCase());
      expect(impresa.sucursal).toHaveProperty('rfc');
      acabar();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(dice('1001')).toBe('Quedan 96');
      toca('1001');   // y la SIGUIENTE venta también baja
      expect(dice('1001')).toBe('Quedan 95');
      m.STOCK = antes;
    });
  });
  it('sin haber leído existencia no dice «Agotado» de todo', () => {
    const antes = m.STOCK.splice(0);
    render(<PuntoDeVenta />);
    expect(document.querySelectorAll('.pos-card-stock')).toHaveLength(0);
    m.STOCK.push(...antes);
  });
  it('Vaciar vive en el ticket y solo con venta', () => {
    render(<PuntoDeVenta />);
    expect(screen.queryByText('Vaciar')).toBeNull();
    fireEvent.click(document.getElementById('prod-1001')!);
    fireEvent.click(screen.getByText('Vaciar'));
    expect(screen.getByText('Listo para vender')).toBeTruthy();
  });
  it('🔴 venta rechazada: dice el motivo; si vuelve a fallar sigue ahí, si entra se va', async () => {
    m.leerRechazadas.mockResolvedValue([RECHAZADA]);
    render(<PuntoDeVenta />);
    fireEvent.click(await screen.findByText('Ver'));
    expect(screen.getByText(RECHAZADA.error)).toBeTruthy();
    expect(screen.getByText('$28.00')).toBeTruthy();
    fireEvent.click(screen.getByText('Volver a enviar'));
    await waitFor(() => expect((screen.getByText('Volver a enviar') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(RECHAZADA.error)).toBeTruthy();
    m.leerRechazadas.mockResolvedValue([]);
    fireEvent.click(screen.getByText('Volver a enviar'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
