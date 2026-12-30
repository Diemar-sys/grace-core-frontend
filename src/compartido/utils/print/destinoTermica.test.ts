import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { urlTermica, rutaTermica, urlCaja } from './destinoTermica';
import { imprimirCorteTermico, imprimirTicketHoja, imprimirTicketTermico } from '../../services/printService';

beforeAll(() => {
  // jsdom no trae showModal/close de <dialog>; close() avisa con 'close' como el navegador
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => vi.unstubAllGlobals());

const dialogo = () => document.querySelector('dialog.dialogo-impresora') as HTMLDialogElement;
const boton = (v: string) => dialogo().querySelector(`button[value="${v}"]`) as HTMLButtonElement;

describe('destino de la térmica', () => {
  it('arriba = la ruta de siempre; abajo = ?destino=abajo', () => {
    expect(urlTermica('/imprimir-venta-b2b', 'arriba')).toBe('/print/imprimir-venta-b2b');
    expect(urlTermica('/imprimir-venta-b2b', 'abajo')).toBe('/print/imprimir-venta-b2b?destino=abajo');
  });

  it('🔴 POS: venta, corte y retiro NO preguntan; en producción van a la propia computadora, no a la torre', async () => {
    expect(urlCaja('/imprimir', false)).toBe('http://localhost:6789/imprimir');
    const espia = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ ok: true }) });
    vi.stubGlobal('fetch', espia);
    await imprimirTicketTermico({ items: [], cliente: 'X', pagos: [], total: 1, folio: 'A1B2C3D4', sucursal: { nombre: 'X', rfc: '', direccion: '', telefono: '' } });
    await imprimirCorteTermico('C1', [], 'CORTE DE CAJA');
    expect(dialogo()).toBeNull();
    expect(espia.mock.calls.map(c => c[0])).toEqual([urlCaja('/imprimir'), urlCaja('/imprimir-corte')]);
  });

  it('pregunta, espera la respuesta y quita el diálogo', async () => {
    const promesa = rutaTermica('/imprimir');
    expect(dialogo().hasAttribute('open')).toBe(true);
    boton('abajo').click();
    await expect(promesa).resolves.toBe('/print/imprimir?destino=abajo');
    expect(dialogo()).toBeNull();
  });

  it('Esc (el navegador cierra el diálogo) = cancelar: null, sin diálogo, nada colgado', async () => {
    // 08-dic: obligar a escoger ciclaba la pantalla; antes, la promesa colgada trababa Guardar/Ticket/Confirmar.
    const promesa = rutaTermica('/imprimir-camioneta');
    dialogo().close();
    await expect(promesa).resolves.toBeNull();
    expect(dialogo()).toBeNull();
  });

  it('botón Cancelar = null (pantalla táctil, sin Esc)', async () => {
    const promesa = rutaTermica('/imprimir-camioneta');
    boton('').click();
    await expect(promesa).resolves.toBeNull();
    expect(dialogo()).toBeNull();
  });

  it('cancelar NO manda nada al print-server', async () => {
    const fetchEspia = vi.fn();
    vi.stubGlobal('fetch', fetchEspia);
    const promesa = imprimirTicketHoja({ destino: 'MARTIN', es_camioneta: false, fecha: '2026-12-08', hora: '11:33' } as any);
    boton('').click();
    await expect(promesa).resolves.toBeNull();
    expect(fetchEspia).not.toHaveBeenCalled();
  });
});
