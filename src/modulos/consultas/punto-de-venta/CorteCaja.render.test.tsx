import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Caja, Corte } from './corteTicket';

const s = vi.hoisted(() => ({ cajasCorte: vi.fn(), historialCortes: vi.fn(), verCorte: vi.fn(), contarCaja: vi.fn(), cerrarCorte: vi.fn(), moverCaja: vi.fn() }));
vi.mock('../../../compartido/services/frappePOS', () => ({ posService: s }));
vi.mock('../../../compartido/services/printService', () => ({ imprimirCorteTermico: vi.fn() }));
import CorteCaja from './CorteCaja';

const caja: Caja = { caja: 'Grace POS - Paseos del Bosque', fondo: 1500, desde: '2026-12-23 08:00:00', corto: 'Luis', abierto: null };
const corte: Corte = {
  name: 'CORTE-2026-00007', caja: caja.caja, estado: 'Contando', desde: caja.desde!, hasta: '2026-12-23 15:00:00', hecho_por: 'Eva',
  num_ventas: 3, total_ventas: 4380, fondo_anterior: 1500, entradas: 0, salidas: 0, queda_en_caja: 0, nota: '', cuadra: true,
  pagos: [{ forma: 'Efectivo', calculado: 5880, primer_contado: 5850, contado: 5850, diferencia: -30, retirado: 0 },
    { forma: 'Transferencia', calculado: 0, primer_contado: 0, contado: 0, diferencia: 0, retirado: 0 },
    { forma: 'Tarjeta', calculado: 0, primer_contado: 0, contado: 0, diferencia: 0, retirado: 0 }],
  categorias: [{ categoria: 'PAN DULCE', piezas: 300, total: 4380 }], movimientos: [],
};
const teclea = (nombre: string, value: string) => fireEvent.change(screen.getByLabelText(nombre), { target: { value } });
const boton = (n: string) => screen.getByRole('button', { name: n }) as HTMLButtonElement;

beforeEach(() => { vi.clearAllMocks(); s.cajasCorte.mockResolvedValue([caja]); s.historialCortes.mockResolvedValue([]); s.contarCaja.mockResolvedValue(corte); });
afterEach(cleanup);
const entrar = async () => { render(<CorteCaja />); fireEvent.click(await screen.findByRole('button', { name: /Paseos del Bosque/ })); await screen.findByText('1. Cuenta lo que hay'); };

describe('CorteCaja', () => {
  it('es ciego: nada calculado antes de guardar, y no deja guardar con un campo vacío', async () => {
    await entrar();
    expect(screen.queryByText('Debe haber')).toBeNull();
    expect(document.body.textContent).not.toContain('5,880');
    teclea('Contado en Efectivo', '5850'); teclea('Contado en Tarjeta', '0');
    expect(boton('Guardar conteo').disabled).toBe(true);
    teclea('Contado en Transferencia', '0');
    fireEvent.click(boton('Guardar conteo'));
    expect(await screen.findByText('Faltan $30.00')).toBeTruthy();
    expect(screen.getByText('La caja no cuadra')).toBeTruthy();
    expect(s.contarCaja).toHaveBeenCalledTimes(1);
  });
  it('propone dejar el fondo, recalcula al recontar y manda lo recontado', async () => {
    s.cerrarCorte.mockResolvedValue({ ...corte, estado: 'Cerrado' });
    await entrar();
    for (const f of ['Efectivo', 'Transferencia', 'Tarjeta']) teclea(`Contado en ${f}`, '0');
    fireEvent.click(boton('Guardar conteo'));
    expect((await screen.findByLabelText('Efectivo que retiras') as HTMLInputElement).value).toBe('4350');
    teclea('Contado en Efectivo', '5880');
    expect(screen.queryByText('Faltan $30.00')).toBeNull();
    expect(screen.getByText('La caja cuadra')).toBeTruthy();
    teclea('Efectivo que retiras', '6000');
    expect(boton('Cerrar corte').disabled).toBe(true);
    teclea('Efectivo que retiras', '4380');
    fireEvent.click(boton('Cerrar corte'));
    await waitFor(() => expect(s.cerrarCorte).toHaveBeenCalledWith('CORTE-2026-00007', { Efectivo: '5880', Transferencia: '0', Tarjeta: '0' }, '4380', ''));
    expect(await screen.findByRole('button', { name: 'Imprimir ticket' })).toBeTruthy();
  });
  it('🔴 +20 en efectivo y −20 en tarjeta suman 0 y NO cuadran, ni al revisar ni en la lista', async () => {
    s.historialCortes.mockResolvedValue([{ name: 'C1', caja: caja.caja, hasta: corte.hasta, hecho_por: 'Eva', total_ventas: 100, diferencia: 0, descuadre: 40 }]);
    s.contarCaja.mockResolvedValue({ ...corte, pagos: [{ ...corte.pagos[0], contado: 5900 }, corte.pagos[1], { ...corte.pagos[2], calculado: 20 }] });
    render(<CorteCaja />); expect(await screen.findByText('No cuadra')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /Último corte/ })); await screen.findByText('1. Cuenta lo que hay');
    for (const f of ['Efectivo', 'Transferencia', 'Tarjeta']) teclea(`Contado en ${f}`, '1');
    fireEvent.click(boton('Guardar conteo'));
    expect(await screen.findByText('La caja no cuadra')).toBeTruthy();
    expect(screen.getByText('Efectivo: sobran $20.00 · Tarjeta: faltan $20.00')).toBeTruthy();
  });
  it('un corte a medias se retoma; el error del servidor se ve', async () => {
    s.cajasCorte.mockResolvedValue([{ ...caja, abierto: corte.name }]); s.verCorte.mockResolvedValue(corte);
    s.cerrarCorte.mockRejectedValue(new Error('Ese corte ya se cerró.'));
    render(<CorteCaja />);
    fireEvent.click(await screen.findByRole('button', { name: /Corte a medias/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cerrar corte' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Ese corte ya se cerró.');
    expect(s.contarCaja).not.toHaveBeenCalled();
  });
});
