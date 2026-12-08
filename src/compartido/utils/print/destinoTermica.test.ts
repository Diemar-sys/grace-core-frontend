import { describe, it, expect, beforeAll } from 'vitest';
import { urlTermica, rutaTermica } from './destinoTermica';

beforeAll(() => {
  // jsdom no trae showModal/close de <dialog>
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

describe('destino de la térmica (07-dic)', () => {
  it('arriba = la ruta de siempre; abajo = ?destino=abajo', () => {
    expect(urlTermica('/imprimir-venta-b2b', 'arriba')).toBe('/print/imprimir-venta-b2b');
    expect(urlTermica('/imprimir-venta-b2b', 'abajo')).toBe('/print/imprimir-venta-b2b?destino=abajo');
  });

  it('pregunta, espera la respuesta y quita el diálogo', async () => {
    const promesa = rutaTermica('/imprimir');
    const dlg = document.querySelector('dialog.dialogo-impresora')!;
    expect(dlg.hasAttribute('open')).toBe(true);
    const esc = new Event('cancel', { cancelable: true });
    dlg.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);   // Esc no la cierra: hay que escoger
    (dlg.querySelector('button[value="abajo"]') as HTMLButtonElement).click();
    await expect(promesa).resolves.toBe('/print/imprimir?destino=abajo');
    expect(document.querySelector('dialog.dialogo-impresora')).toBeNull();
  });

  it('Esc dos veces: el navegador lo cierra a la fuerza → se vuelve a abrir y la pantalla no se traba', async () => {
    // Firefox/Chrome solo dejan frenar el PRIMER Esc; el segundo cierra el <dialog> sin pasar por los botones
    // y la promesa quedaba colgada (Guardar/Ticket/Confirmar trabados, Hoja 08-dic).
    const promesa = rutaTermica('/imprimir-camioneta');
    const dlg = document.querySelector('dialog.dialogo-impresora') as HTMLDialogElement;
    dlg.close();
    dlg.dispatchEvent(new Event('close'));
    expect(dlg.hasAttribute('open')).toBe(true);
    (dlg.querySelector('button[value="arriba"]') as HTMLButtonElement).click();
    await expect(promesa).resolves.toBe('/print/imprimir-camioneta');
    expect(document.querySelector('dialog.dialogo-impresora')).toBeNull();
  });
});
