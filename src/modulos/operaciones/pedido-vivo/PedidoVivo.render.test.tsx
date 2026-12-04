// «Guardar y enviar»: lo tecleado se guarda ANTES de mandar, y con una celda en rojo no se manda (el panadero
// recibiría un pedido sin ese pan). Quién manda y el cierre los decide el servidor (pedido_vivo_dev.py).
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PedidoVivo from './PedidoVivo';
import { pedidoVivoService, type Rejilla } from './frappePedidoVivo';

vi.mock('../../../app/Layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('react-router-dom', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a> }));
vi.mock('./realtime', () => ({ escucharRealtime: () => () => {} }));
vi.mock('./frappePedidoVivo', () => ({
  urlHojas: (f: string) => `/hojas?fecha=${f}`,
  pedidoVivoService: { abrir: vi.fn(), guardarCelda: vi.fn(), guardarYEnviar: vi.fn(), estoy: vi.fn(), reabrir: vi.fn() },
}));
const s = vi.mocked(pedidoVivoService);

const rejilla = (extra: Partial<Rejilla> = {}): Rejilla => ({
  fecha: '2026-12-01', pedido: 'PED-1', cerrado: false, editables: ['DELI'], sitio: 's', yo: 'luis',
  enviado: false, cerrado_por: null, puede_enviar: true, reabierto: false, puede_reabrir: false, grupos: { CLIENTES: ['DELI'] }, destinos: ['DELI'],
  panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 }],
  piezas: { DELI: {} }, precios: { DELI: { '1001': 10 } }, totales: { DELI: 0 }, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  s.estoy.mockResolvedValue(undefined);
  s.abrir.mockResolvedValue(rejilla());
});

const teclear = async (valor: string) => {
  const celda = await screen.findByLabelText('MANTECADA DELI');
  fireEvent.change(celda, { target: { value: valor } });     // sin blur: queda tecleado, sin guardar
};
const mandar = async () => {
  fireEvent.click(screen.getByText('Guardar y enviar'));
  const botones = await screen.findAllByText('Guardar y enviar');
  fireEvent.click(botones[botones.length - 1]);              // el del modal
};

describe('PedidoVivo — precio junto al producto', () => {
  it('cliente: «Precio» de SU columna', async () => {
    render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.getByText('Precio')).toBeInTheDocument();
    expect(screen.getByText('$10.00')).toBeInTheDocument();
  });
  it('quien edita varias: el $ sigue a la columna donde está', async () => {
    s.abrir.mockResolvedValue(rejilla({ editables: ['DELI', 'P.REAL'], destinos: ['DELI', 'P.REAL'],
      piezas: { DELI: {}, 'P.REAL': {} }, precios: { DELI: { '1001': 10 }, 'P.REAL': { '1001': 14 } } }));
    render(<PedidoVivo />);
    await screen.findByText('$ DELI');
    expect(screen.getByText('$10.00')).toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText('MANTECADA P.REAL'));
    await screen.findByText('$ P.REAL');
    expect(screen.getByText('$14.00')).toBeInTheDocument();
  });
});

describe('PedidoVivo — cruz de foco (fila por CSS, columna por <style>)', () => {
  const reglaViva = () => document.querySelector('style')?.textContent ?? '';
  it('pinta la columna donde está el cursor y la suelta al salir', async () => {
    s.abrir.mockResolvedValue(rejilla({ editables: ['DELI', 'P.REAL'], destinos: ['DELI', 'P.REAL'],
      piezas: { DELI: {}, 'P.REAL': {} }, precios: { DELI: { '1001': 10 }, 'P.REAL': { '1001': 14 } } }));
    s.guardarCelda.mockResolvedValue(undefined as never);
    render(<PedidoVivo />);
    const real = await screen.findByLabelText('MANTECADA P.REAL');
    expect(reglaViva()).toBe('');
    fireEvent.focus(real);
    await waitFor(() => expect(reglaViva()).toContain('[data-col="P.REAL"]'));
    expect(reglaViva()).not.toContain('"DELI"');
    expect(real.closest('td')).toHaveAttribute('data-col', 'P.REAL');
    expect(screen.getByText('P.REAL', { selector: 'th' })).toHaveAttribute('data-col', 'P.REAL');
    fireEvent.blur(real);
    await waitFor(() => expect(reglaViva()).toBe(''));
  });
});

describe('PedidoVivo — Guardar y enviar', () => {
  it('guarda lo tecleado y DESPUÉS manda; queda «Mandado»', async () => {
    const orden: string[] = [];
    s.guardarCelda.mockImplementation(async () => {
      orden.push('celda');
      return { fecha: '2026-12-01', destino: 'DELI', item_code: '1001', piezas: 7, total: 70, pedido: 'PED-1', usuario: 'luis' };
    });
    s.guardarYEnviar.mockImplementation(async () => { orden.push('enviar'); return { cerrado_por: 'LUIS' }; });
    render(<PedidoVivo />);
    await teclear('7');
    await mandar();
    await screen.findByText('Mandado · LUIS');
    expect(orden).toEqual(['celda', 'enviar']);
    expect(screen.queryByText('← Mi cuenta')).toBeNull();                 // Luis/Diemar tienen su menú
    expect(s.guardarCelda).toHaveBeenCalledWith('2026-12-01', 'DELI', '1001', 7);
    expect(screen.queryByText('Guardar y enviar')).toBeNull();
    expect(screen.queryByLabelText('MANTECADA DELI')).toBeNull();          // cerrado: ya no se edita
  });

  it('con una celda en rojo NO manda y lo dice', async () => {
    render(<PedidoVivo />);
    await teclear('abc');
    await mandar();
    await screen.findByText(/celdas en rojo/);
    expect(s.guardarYEnviar).not.toHaveBeenCalled();
  });

  it('si el servidor falla (Telegram), no finge que se mandó', async () => {
    s.guardarYEnviar.mockRejectedValue(new Error('No se pudo contactar a Telegram'));
    render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    await mandar();
    await screen.findByText(/No se pudo contactar a Telegram/);
    expect(screen.queryByText(/Mandado/)).toBeNull();
  });

  it('sin permiso de mandar (DELI) o ya mandado: no hay botón', async () => {
    s.abrir.mockResolvedValue(rejilla({ puede_enviar: false }));
    const { unmount } = render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByText('Guardar y enviar')).toBeNull();
    expect(screen.getByText('← Mi cuenta')).toHaveAttribute('href', '/mi-cuenta');   // el cliente no tiene otro regreso
    unmount();
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, cerrado_por: 'DIEGO' }));
    render(<PedidoVivo />);
    await waitFor(() => expect(screen.getByText('Mandado · DIEGO')).toBeInTheDocument());
    expect(screen.queryByText('Guardar y enviar')).toBeNull();
  });
});

describe('PedidoVivo — Reabrir (01-dic)', () => {
  const salir = () => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;                                   // true = el navegador pregunta «¿salir?»
  };

  it('mandado y antes de las 7: Reabrir → servidor → relee; queda «Reabierto» y salir pregunta', async () => {
    s.abrir.mockResolvedValueOnce(rejilla({ enviado: true, cerrado: true, cerrado_por: 'LUIS', puede_reabrir: true }))
      .mockResolvedValue(rejilla({ reabierto: true }));
    s.reabrir.mockResolvedValue(undefined);
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByText('Reabrir'));
    const botones = await screen.findAllByText('Reabrir');
    fireEvent.click(botones[botones.length - 1]);              // el del modal
    await screen.findByText('Reabierto · falta Guardar y enviar');
    expect(s.reabrir).toHaveBeenCalledWith('2026-12-01');
    expect(salir()).toBe(true);
  });

  it('reabierto: el menú pregunta con NUESTRO texto; Cancelar no navega, Aceptar sí', async () => {
    s.abrir.mockResolvedValue(rejilla({ reabierto: true }));
    render(<PedidoVivo />);
    await screen.findByText('Reabierto · falta Guardar y enviar');
    const menu = document.createElement('a');
    menu.href = '/panel'; document.body.appendChild(menu);
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const clic = () => { const e = new MouseEvent('click', { bubbles: true, cancelable: true }); menu.dispatchEvent(e); return e.defaultPrevented; };
    expect(clic()).toBe(true);                                         // Cancelar: se queda
    expect(confirmar.mock.calls[0][0]).toMatch(/REABIERTO.*7:00/s);
    confirmar.mockReturnValue(true);
    expect(clic()).toBe(false);                                        // Aceptar: se va
    confirmar.mockRestore(); menu.remove();
  });

  it('reabierto y vuelto a mandar: ya no pregunta al salir', async () => {
    s.abrir.mockResolvedValue(rejilla({ reabierto: true }));
    s.guardarYEnviar.mockResolvedValue({ cerrado_por: 'LUIS' });
    render(<PedidoVivo />);
    await screen.findByText('Reabierto · falta Guardar y enviar');
    expect(salir()).toBe(true);
    await mandar();
    await screen.findByText('Mandado · LUIS');
    // waitFor: el listener se quita en el cleanup del useEffect (después del pintado); con la suite cargada
    // findByText llegaba antes y el test tronaba al azar (preflight 04-dic).
    await waitFor(() => expect(salir()).toBe(false));
    expect(screen.getByText('Reabrir')).toBeInTheDocument();    // antes de las 7 se puede volver a corregir
  });

  it('sin permiso de reabrir (DELI, o ya son las 7): no hay botón', async () => {
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, cerrado_por: 'LUIS', puede_reabrir: false }));
    render(<PedidoVivo />);
    await screen.findByText('Mandado · LUIS');
    expect(screen.queryByText('Reabrir')).toBeNull();
  });
});

describe('PedidoVivo — flechas como en Excel (01-dic)', () => {
  // 3 columnas, la de en medio AJENA (sin input): → desde DELI tiene que saltarla y caer en MARTIN
  const tres = () => s.abrir.mockResolvedValue(rejilla({
    editables: ['DELI', 'MARTIN'], destinos: ['DELI', 'P.REAL', 'MARTIN'],
    panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 },
            { item_code: '1002', producto: 'CHINOS', seccion: 'MANTECA', orden: 2 }],
    piezas: { DELI: { '1002': 12 }, 'P.REAL': {}, MARTIN: {} },
    precios: { DELI: { '1001': 10, '1002': 12 }, MARTIN: { '1001': 10, '1002': 12 } }, totales: { DELI: 0, MARTIN: 0 },
  }));
  const tecla = (etiqueta: string, key: string) => fireEvent.keyDown(screen.getByLabelText(etiqueta), { key });

  it('→ salta la columna ajena; ← regresa; ↓ ↑ cambian de fila; en el borde se queda', async () => {
    tres();
    render(<PedidoVivo />);
    (await screen.findByLabelText('MANTECADA DELI')).focus();
    tecla('MANTECADA DELI', 'ArrowRight');
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA MARTIN'));
    tecla('MANTECADA MARTIN', 'ArrowRight');                     // borde derecho
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA MARTIN'));
    tecla('MANTECADA MARTIN', 'ArrowLeft');
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA DELI'));
    tecla('MANTECADA DELI', 'ArrowUp');                          // borde de arriba
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA DELI'));
    tecla('MANTECADA DELI', 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByLabelText('CHINOS DELI'));
    tecla('CHINOS DELI', 'ArrowUp');
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA DELI'));
  });

  it('al llegar selecciona: teclear 5 sobre «12» deja 5, no 125', async () => {
    tres();
    render(<PedidoVivo />);
    (await screen.findByLabelText('MANTECADA DELI')).focus();
    tecla('MANTECADA DELI', 'ArrowDown');
    const c = screen.getByLabelText('CHINOS DELI') as HTMLInputElement;
    expect([c.selectionStart, c.selectionEnd]).toEqual([0, 2]);
  });

  it('una letra no mueve', async () => {
    tres();
    render(<PedidoVivo />);
    (await screen.findByLabelText('MANTECADA DELI')).focus();
    tecla('MANTECADA DELI', 'a');
    expect(document.activeElement).toBe(screen.getByLabelText('MANTECADA DELI'));
  });
});

describe('PedidoVivo — Imprimir hojas (01-dic)', () => {
  it('ya mandado y quien manda: liga al PDF del día, en otra pestaña', async () => {
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, cerrado_por: 'LUIS' }));
    render(<PedidoVivo />);
    const liga = await screen.findByText('Imprimir hojas');
    expect(liga).toHaveAttribute('href', '/hojas?fecha=2026-12-01');
    expect(liga).toHaveAttribute('target', '_blank');
  });
  it('sin mandar, o DELI/P.REAL: no hay liga', async () => {
    const { unmount } = render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByText('Imprimir hojas')).toBeNull();
    unmount();
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, cerrado_por: 'LUIS', puede_enviar: false }));
    render(<PedidoVivo />);
    await screen.findByText('Mandado · LUIS');
    expect(screen.queryByText('Imprimir hojas')).toBeNull();
  });
});

describe('PedidoVivo — CHAROLAS · PIEZAS y etiquetas (04-dic)', () => {
  it('suma todas las columnas (OTROS incluido) y parte en charolas + sueltas; MILA se ve «MILAGRO»', async () => {
    s.abrir.mockResolvedValue(rejilla({
      grupos: { X: ['DELI', 'MILA', 'OTROS'] }, destinos: ['DELI', 'MILA', 'OTROS'], etiquetas: { MILA: 'MILAGRO' },
      panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1, por_charola: 12 }],
      piezas: { DELI: { '1001': 24 }, MILA: { '1001': 12 }, OTROS: { '1001': 44 } },
    }));
    render(<PedidoVivo />);
    await screen.findByText('MILAGRO');
    const fila = screen.getByText('MANTECADA').closest('tr')!;
    const [charolas, piezas] = [...fila.querySelectorAll('td.pv-cp')].map(td => td.textContent);
    expect([charolas, piezas]).toEqual(['6', '8']);              // 80 de 12
    expect(screen.queryByText('MILA')).toBeNull();
  });
});
