import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const s = vi.hoisted(() => ({ porRecibir: vi.fn(), recibirPan: vi.fn(), deshacerRecepcion: vi.fn() }));
const b = vi.hoisted(() => ({ cargarBorradorForm: vi.fn(), guardarBorradorForm: vi.fn(), borrarBorradorForm: vi.fn() }));
vi.mock('../../../compartido/services/frappePOS', () => ({ posService: s }));
vi.mock('../../../compartido/db/borradorLocal', () => b);
const rt = vi.hoisted(() => ({ oyentes: null as any, cerrar: vi.fn() }));
vi.mock('../pedido-vivo/realtime', () => ({ escucharRealtime: (_s: string, o: any) => { rt.oyentes = o; return rt.cerrar; } }));
const pinta = vi.hoisted(() => vi.fn());
vi.mock('./PanDibujo', () => ({ default: ({ nombre }: { nombre: string }) => { pinta(nombre); return null; } }));
import RecibirPan from './RecibirPan';
import { estado, falta, porContar, resumen } from './recepcion';
import { usePorRecibir } from './usePorRecibir';

const r = (item_code: string, producto: string, enviado: number, recibido = 0) => ({ item_code, producto, departamento: 'PAN DULCE', enviado, recibido });
const datos = (extra = {}) => ({ fecha: '2026-12-23', destino: 'PIRAMIDES', sitio: 'dev', abierta: true, puede_deshacer: false, viajes: [],
  renglones: [r('1001', 'CONCHA', 30, 18), r('1002', 'DONA', 20), r('1003', 'OJO', 5, 5)], ...extra });

describe('cuentas', () => {
  it('vacío no es cero; suma lo de viajes anteriores', () => {
    expect(estado(r('1', 'A', 30, 18))).toEqual({ tono: '', texto: '' });
    expect(estado(r('1', 'A', 30, 18), '0').texto).toBe('Faltan 12');
    expect(estado(r('1', 'A', 30, 18), '12').tono).toBe('ok');
    expect(estado(r('1', 'A', 30, 18), '15').texto).toBe('3 de más');
    expect(falta(r('1', 'A', 5, 8))).toBe(0);
  });
  it('solo manda panes de la lista con piezas', () => {
    const x = resumen(datos().renglones, { 1001: '12', 1002: '0', 9999: '50' });
    expect(x).toMatchObject({ enviar: [{ item_code: '1001', contado: 12 }], piezas: 12, deMas: [] });
  });
});

const Pantalla = ({ onRecibido }: { onRecibido: (a: string) => void }) => {
  const { error, ...h } = usePorRecibir();
  return <RecibirPan {...h} errorLectura={error} onCerrar={vi.fn()} onRecibido={onRecibido} />;
};

describe('pantalla', () => {
  beforeEach(() => { vi.resetAllMocks(); s.porRecibir.mockResolvedValue(datos()); b.cargarBorradorForm.mockResolvedValue(null); });
  afterEach(cleanup);
  const abrir = async () => { const alRecibir = vi.fn(); render(<Pantalla onRecibido={alRecibir} />); await screen.findByText('DONA'); return alRecibir; };
  const poner = (pan: string, v: string) => fireEvent.change(screen.getByLabelText(`Llegaron de ${pan}`), { target: { value: v } });

  it('enseña lo mandado, esconde lo completo y no deja letras', async () => {
    await abrir();
    expect(screen.queryByText('OJO')).toBeNull();
    poner('DONA', '1x');
    expect((screen.getByLabelText('Llegaron de DONA') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('button', { name: 'Recibir' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('🔴 si se va la red, el reintento lleva el MISMO uuid; el viaje siguiente, otro', async () => {
    s.recibirPan.mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValue(datos());
    const alRecibir = await abrir();
    poner('DONA', '18');
    fireEvent.click(screen.getByRole('button', { name: 'Recibir 18 piezas' }));
    await screen.findByText('Sin conexión');
    expect(alRecibir).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Recibir 18 piezas' }));
    await waitFor(() => expect(alRecibir).toHaveBeenCalledTimes(1));
    poner('DONA', '2');
    fireEvent.click(screen.getByRole('button', { name: 'Recibir 2 piezas' }));
    await waitFor(() => expect(s.recibirPan).toHaveBeenCalledTimes(3));
    const [u1, u2, u3] = s.recibirPan.mock.calls.map(c => c[0]);
    expect(u1).toBe(u2); expect(u3).not.toBe(u1);
  });
  it('de más pregunta antes de guardar', async () => {
    s.recibirPan.mockResolvedValue(datos());
    await abrir();
    poner('CONCHA', '15');
    fireEvent.click(screen.getByRole('button', { name: 'Recibir 15 piezas' }));
    expect(s.recibirPan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sí, eso conté' }));
    await waitFor(() => expect(s.recibirPan.mock.calls[0][1]).toEqual([{ item_code: '1001', contado: 15 }]));
  });
  it('retoma lo contado de hoy con su uuid; lo de ayer no', async () => {
    b.cargarBorradorForm.mockResolvedValue({ datos: { fecha: '2026-12-23', uuid: 'el-de-antes', contado: { 1002: '7' } } });
    s.recibirPan.mockResolvedValue(datos());
    await abrir();
    fireEvent.click(await screen.findByRole('button', { name: 'Recibir 7 piezas' }));
    await waitFor(() => expect(s.recibirPan.mock.calls[0][0]).toBe('el-de-antes'));
    cleanup();
    b.cargarBorradorForm.mockResolvedValue({ datos: { fecha: '2026-12-22', uuid: 'ayer', contado: { 1002: '7' } } });
    await abrir();
    expect(screen.queryByRole('button', { name: 'Recibir 7 piezas' })).toBeNull();
  });
  it('«Deshacer» solo a quien puede', async () => {
    const viajes = [{ name: 'STE-1', hora: '2026-12-23 07:10:00.1', quien: 'Paseos', piezas: 18 }];
    s.porRecibir.mockResolvedValue(datos({ viajes }));
    await abrir(); expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull(); cleanup();
    s.porRecibir.mockResolvedValue(datos({ viajes, puede_deshacer: true }));
    await abrir(); expect(screen.getByRole('button', { name: 'Deshacer' })).toBeTruthy();
  });
  it('🔴 en caliente: matriz manda más y aparece solo; lo tecleado no se pisa y solo se repinta ese pan', async () => {
    await abrir();
    poner('DONA', '18');
    const mas = datos(); mas.renglones[0] = r('1001', 'CONCHA', 45, 18);
    s.porRecibir.mockResolvedValue(mas);
    pinta.mockClear();
    act(() => rt.oyentes.alEvento('pan_enviado', { fecha: '2026-12-23' }));
    await screen.findByText('45');
    expect((screen.getByLabelText('Llegaron de DONA') as HTMLInputElement).value).toBe('18');
    expect(pinta.mock.calls).toEqual([['CONCHA']]);
  });
  it('teclear repinta solo su fila', async () => {
    await abrir();
    poner('DONA', '1'); pinta.mockClear(); poner('DONA', '18'); poner('CONCHA', '2');
    expect(pinta.mock.calls).toEqual([['DONA'], ['CONCHA']]);
  });
  it('matriz cobra: se cierra solo, avisa lo que quedó y ya no deja recibir', async () => {
    await abrir();
    poner('DONA', '18');
    s.porRecibir.mockResolvedValue(datos({ abierta: false }));
    act(() => rt.oyentes.alEvento('pan_enviado', {}));
    await screen.findByText(/ya no se recibe.*32 piezas sin recibir/);
    expect((screen.getByRole('button', { name: 'Recibir 18 piezas' }) as HTMLButtonElement).disabled).toBe(true);
    expect(porContar(datos({ abierta: false }) as never)).toBe(0);
    expect(porContar(datos() as never)).toBe(2);
  });
  it('una lectura vieja que llega tarde no borra lo recién recibido', async () => {
    await abrir();
    let tarde!: (d: unknown) => void;
    s.porRecibir.mockReturnValue(new Promise(ok => { tarde = ok; }));
    act(() => rt.oyentes.alEvento('pan_enviado', {}));
    const listo = datos(); listo.renglones[1] = r('1002', 'DONA', 20, 20);
    s.recibirPan.mockResolvedValue(listo);
    poner('DONA', '20');
    fireEvent.click(screen.getByRole('button', { name: 'Recibir 20 piezas' }));
    await waitFor(() => expect(screen.queryByText('DONA')).toBeNull());
    await act(async () => { tarde(datos()); });
    expect(screen.queryByText('DONA')).toBeNull();
  });
});
