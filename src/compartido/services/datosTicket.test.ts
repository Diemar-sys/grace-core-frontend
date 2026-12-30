import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { posService } from './frappePOS';
import { generarHTMLTicket } from '../utils/print/ticketTemplate';
import { folioTicket } from '../db/uuid';

const PIRAMIDES = { nombre: 'PIRÁMIDES', rfc: 'TOHL790625BZ4', direccion: 'PIRÁMIDE DE LA LUNA No. 292', telefono: '4425991147' };
const VACIO = { nombre: '', rfc: '', direccion: '', telefono: '' };
const entrar = (email: string) => localStorage.setItem('frappe_user', JSON.stringify({ email, fullName: 'X', role: 'Vendedor' }));
const responde = (ticket: unknown) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ message: { name: 'C', warehouse: 'W', ticket } }) }));

beforeEach(() => { localStorage.clear(); posService.clearCache(); entrar('ventas.piramides@x'); });
afterEach(() => vi.unstubAllGlobals());

describe('encabezado del ticket', () => {
  it('🔴 sin internet sale el de SU sucursal, guardado cuando sí había red', async () => {
    responde(PIRAMIDES);
    await posService.guardarDatosTicket();
    posService.clearCache();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await posService.guardarDatosTicket();
    expect(posService.datosTicketGuardados()).toEqual(PIRAMIDES);
  });
  it('🔴 entra otra sucursal en la misma computadora sin red: NO hereda el RFC de la anterior', async () => {
    responde(PIRAMIDES);
    await posService.guardarDatosTicket();
    entrar('ventas.santuarios@x');
    expect(posService.datosTicketGuardados()).toEqual(VACIO);
  });
  it('guardado dañado: vacío, no truena la venta', () => {
    localStorage.setItem('pos_datos_ticket', '{roto');
    expect(posService.datosTicketGuardados()).toEqual(VACIO);
  });
  it('respaldo en HTML: mismo encabezado y código; lo vacío no sale ni se rellena', () => {
    const items = [{ item_name: 'CONCHA', qty: 1, precio: 14 }];
    const html = generarHTMLTicket(items, 'X', [], 14, 0, 'A1B2C3D4', { ...PIRAMIDES, direccion: '<b>calle' });
    for (const t of ['PIRÁMIDES', 'RFC: TOHL790625BZ4', 'A1B2C3D4', 'CATORCE PESOS', '&lt;b&gt;calle']) expect(html).toContain(t);
    const sin = generarHTMLTicket(items, 'X', [], 14, 0, 'A1B2C3D4', VACIO);
    for (const t of ['RFC', 'TEL.', 'MILAGRO']) expect(sin).not.toContain(t);
  });
  it('folio = 8 primeros del uuid, igual que UPPER(LEFT(uuid, 8)) del servidor', () =>
    expect(folioTicket('a1b2c3d4-0000-4000-8000-000000000000')).toBe('A1B2C3D4'));
});
