// «Guardar y enviar»: lo tecleado se guarda ANTES de mandar, y con una celda en rojo no se manda (el panadero
// recibiría un pedido sin ese pan). Quién manda y el cierre los decide el servidor (pedido_vivo_dev.py).
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import PedidoVivo from './PedidoVivo';
import { pedidoVivoService, type Rejilla } from './frappePedidoVivo';

vi.mock('../../../app/Layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('react-router-dom', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a> }));
const socket = vi.hoisted(() => ({ oyentes: null as any }));
vi.mock('./realtime', () => ({ escucharRealtime: (_s: string, o: any) => { socket.oyentes = o; return () => { socket.oyentes = null; }; } }));
vi.mock('./frappePedidoVivo', () => ({
  urlHojas: (f: string) => `/hojas?fecha=${f}`,
  pedidoVivoService: { abrir: vi.fn(), guardarCelda: vi.fn(), guardarTanda: vi.fn(), guardarYEnviar: vi.fn(), estoy: vi.fn(), reabrir: vi.fn(), enviarParte: vi.fn(), panesParaAgregar: vi.fn(), agregarPan: vi.fn() },
}));
const s = vi.mocked(pedidoVivoService);
// IndexedDB en memoria (11-dic, cola de salida): sobrevive al desmontar = «cerrar y volver a abrir la pantalla»
const almacen = vi.hoisted(() => new Map<string, any>());
vi.mock('../../../compartido/db/borradorLocal', () => ({
  cargarBorradorForm: async (k: string) => almacen.get(k),
  guardarBorradorForm: async (k: string, datos: any) => { if (datos == null) almacen.delete(k); else almacen.set(k, { datos, actualizado: 'x' }); },
  borrarBorradorForm: async (k: string) => { almacen.delete(k); },
}));

const rejilla = (extra: Partial<Rejilla> = {}): Rejilla => ({
  fecha: '2026-12-01', pedido: 'PED-1', cerrado: false, editables: ['DELI'], sitio: 's', yo: 'luis',
  enviado: false, enviado_por: null, enviado_a: null, pendiente: false, puede_enviar: true, reabierto: false, puede_reabrir: false, grupos: { CLIENTES: ['DELI'] }, destinos: ['DELI'],
  panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 }],
  piezas: { DELI: {} }, precios: { DELI: { '1001': 10 } }, totales: { DELI: 0 }, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  almacen.clear();
  s.estoy.mockResolvedValue(undefined);
  s.abrir.mockResolvedValue(rejilla());
  s.panesParaAgregar.mockResolvedValue([]);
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
    s.guardarYEnviar.mockImplementation(async () => { orden.push('enviar'); return { enviado_por: 'LUIS' }; });
    s.abrir.mockResolvedValueOnce(rejilla())                               // después de mandar, relee del servidor
      .mockResolvedValue(rejilla({ pedido: 'PED-1', enviado: true, enviado_por: 'LUIS', enviado_a: '7:12' }));
    render(<PedidoVivo />);
    await teclear('7');
    await mandar();
    await screen.findByText('Mandado 7:12 · LUIS · se corrige hasta las 9:00');
    expect(orden).toEqual(['celda', 'enviar']);
    expect(screen.queryByText('← Mi cuenta')).toBeNull();                 // Luis/Diemar tienen su menú
    expect(s.guardarCelda).toHaveBeenCalledWith('2026-12-01', 'DELI', '1001', 7);
    expect(screen.queryByText('Guardar y enviar')).toBeNull();             // sin cambios: nada que mandar
    expect(screen.queryByText('Mandar corrección')).toBeNull();
    expect(screen.getByLabelText('MANTECADA DELI')).toBeInTheDocument();  // 14-dic: mandado NO es cerrado
  });

  it('mandado y antes de las 9: corregir una celda trae «Mandar corrección», y el aviso dice CORREGIDO', async () => {
    s.abrir.mockResolvedValue(rejilla({ pedido: 'PED-1', enviado: true, enviado_por: 'LUIS', enviado_a: '7:12' }));
    s.guardarCelda.mockResolvedValue({ fecha: '2026-12-01', destino: 'DELI', item_code: '1001', piezas: 9, total: 90, pedido: 'PED-1', usuario: 'luis' });
    render(<PedidoVivo />);
    await screen.findByText('Mandado 7:12 · LUIS · se corrige hasta las 9:00');
    expect(screen.queryByText('Mandar corrección')).toBeNull();
    await teclear('9');
    fireEvent.blur(screen.getByLabelText('MANTECADA DELI'));               // al salir de la celda se guarda
    await waitFor(() => expect(s.guardarCelda).toHaveBeenCalledWith('2026-12-01', 'DELI', '1001', 9));
    fireEvent.click(await screen.findByText('Mandar corrección'));
    await screen.findByText(/sale otra vez por Telegram marcado/);
    expect(screen.getByText('Mandado 7:12 · LUIS · con cambios SIN MANDAR')).toBeInTheDocument();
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
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, enviado_por: 'DIEGO', enviado_a: '7:12' }));
    render(<PedidoVivo />);
    await waitFor(() => expect(screen.getByText('Cerrado · mandado 7:12 · DIEGO')).toBeInTheDocument());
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
    s.abrir.mockResolvedValueOnce(rejilla({ enviado: true, cerrado: true, enviado_por: 'LUIS', puede_reabrir: true }))
      .mockResolvedValue(rejilla({ reabierto: true, pendiente: true }));
    s.reabrir.mockResolvedValue(undefined);
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByText('Reabrir'));
    const botones = await screen.findAllByText('Reabrir');
    fireEvent.click(botones[botones.length - 1]);              // el del modal
    await screen.findByText('Reabierto · falta Guardar y enviar');
    expect(s.reabrir).toHaveBeenCalledWith('2026-12-01');
    await waitFor(() => expect(salir()).toBe(true));          // el listener entra en el useEffect, después del pintado
  });

  it('reabierto: el menú pregunta con NUESTRO texto; Cancelar no navega, Aceptar sí', async () => {
    s.abrir.mockResolvedValue(rejilla({ reabierto: true, pendiente: true }));
    render(<PedidoVivo />);
    await screen.findByText('Reabierto · falta Guardar y enviar');
    const menu = document.createElement('a');
    menu.href = '/panel'; document.body.appendChild(menu);
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const clic = () => { const e = new MouseEvent('click', { bubbles: true, cancelable: true }); menu.dispatchEvent(e); return e.defaultPrevented; };
    await waitFor(() => expect(clic()).toBe(true));                    // Cancelar: se queda (listener del useEffect, preflight 18-dic)
    expect(confirmar.mock.calls[0][0]).toMatch(/REABIERTO.*9:15/s);
    confirmar.mockReturnValue(true);
    expect(clic()).toBe(false);                                        // Aceptar: se va
    confirmar.mockRestore(); menu.remove();
  });

  it('reabierto y vuelto a mandar: ya no pregunta al salir', async () => {
    s.abrir.mockResolvedValueOnce(rejilla({ reabierto: true, pendiente: true }))
      .mockResolvedValue(rejilla({ enviado: true, cerrado: true, enviado_por: 'LUIS', enviado_a: '9:10', puede_reabrir: true }));
    s.guardarYEnviar.mockResolvedValue({ enviado_por: 'LUIS' });
    render(<PedidoVivo />);
    await screen.findByText('Reabierto · falta Guardar y enviar');
    await waitFor(() => expect(salir()).toBe(true));          // mismo motivo que abajo (preflight 18-dic)
    await mandar();
    await screen.findByText('Cerrado · mandado 9:10 · LUIS');
    // waitFor: el listener se quita en el cleanup del useEffect (después del pintado); con la suite cargada
    // findByText llegaba antes y el test tronaba al azar (preflight 04-dic).
    await waitFor(() => expect(salir()).toBe(false));
    expect(screen.getByText('Reabrir')).toBeInTheDocument();    // antes de las 7 se puede volver a corregir
  });

  it('sin permiso de reabrir (DELI, o ya son las 7): no hay botón', async () => {
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, enviado_por: 'LUIS', enviado_a: '7:12', puede_reabrir: false }));
    render(<PedidoVivo />);
    await screen.findByText('Cerrado · mandado 7:12 · LUIS');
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
    s.abrir.mockResolvedValue(rejilla({ enviado: true, enviado_por: 'LUIS', enviado_a: '7:12' }));   // mandado, aún abierto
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
    s.abrir.mockResolvedValue(rejilla({ enviado: true, cerrado: true, enviado_por: 'LUIS', enviado_a: '7:12', puede_enviar: false }));
    render(<PedidoVivo />);
    await screen.findByText('Cerrado · mandado 7:12 · LUIS');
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

// 10-dic: bolillo por tandas. La casilla de la rejilla NO se teclea (sale de las tandas); en «Bolillo» se captura en
// CHAROLAS, se manda tal cual y la rejilla queda con la suma que devuelve el servidor. «Guardar y enviar» guarda antes
// lo que quedó tecleado en Bolillo; con una tanda en rojo, no manda.
describe('PedidoVivo — Bolillo por tandas', () => {
  const conBolillo = (extra: Partial<Rejilla> = {}) => rejilla({
    panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 },
      { item_code: '3001', producto: 'BOLILLO', seccion: 'PAN BLANCO', orden: 2 }],
    piezas: { DELI: { '3001': 48 } }, precios: { DELI: { '1001': 10, '3001': 5 } },
    bolillo: {
      items: [{ item_code: '3001', nombre: 'BOLILLO', por_charola: 16 }, { item_code: '3002', nombre: 'TELERA', por_charola: 12 }],
      totales: ['HORNEADO', 'CRECIDO T'],
      destinos: [{ destino: 'DELI', tandas: [
        { tanda: 1, tipo: 'HORNEADO', segundo: '', horario: '07:00', total: 'HORNEADO', piezas: { '3001': 48 } },
        { tanda: 2, tipo: 'TABLA', segundo: 'CRECIDO', horario: '09:00', total: 'CRECIDO T', piezas: {} }] }],
    }, ...extra,
  });
  const aBolillo = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Bolillo' }));

  it('en la rejilla el bolillo de DELI no se teclea (y la MANTECADA sí)', async () => {
    s.abrir.mockResolvedValue(conBolillo());
    render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByLabelText('BOLILLO DELI')).toBeNull();
    expect(document.querySelector('[data-celda="DELI|3001"]')).toHaveTextContent('48');
  });

  it('en Bolillo enseña CHAROLAS (48 de 16 = 3) y guarda lo tecleado; la rejilla queda con la suma del servidor', async () => {
    s.abrir.mockResolvedValue(conBolillo());
    s.guardarTanda.mockResolvedValue({ fecha: '2026-12-01', destino: 'DELI', item_code: '3001', piezas: 72, total: 360,
      pedido: 'PED-1', usuario: 'luis', tanda: 2, piezas_tanda: 24 });
    render(<PedidoVivo />);
    await aBolillo();
    expect(await screen.findByLabelText('DELI HORNEADO · 07:00 BOLILLO')).toHaveValue('3');
    const t2 = screen.getByLabelText('DELI TABLA · CRECIDO 09:00 BOLILLO');
    fireEvent.change(t2, { target: { value: '1.5' } });
    fireEvent.blur(t2);
    await waitFor(() => expect(s.guardarTanda).toHaveBeenCalledWith('2026-12-01', 'DELI', 2, '3001', '1.5'));
    await waitFor(() => expect(t2).toHaveValue('1.5'));
    expect(screen.getByText('Total DELI').closest('tr')).toHaveTextContent('4.5');        // 3 + 1.5 charolas
    fireEvent.click(screen.getByRole('tab', { name: 'Pedido' }));
    await waitFor(() => expect(document.querySelector('[data-celda="DELI|3001"]')).toHaveTextContent('72'));   // rejilla = suma del servidor
  });

  it('charolas que no dan piezas enteras: rojo y no se manda al servidor', async () => {
    s.abrir.mockResolvedValue(conBolillo());
    render(<PedidoVivo />);
    await aBolillo();
    const t2 = await screen.findByLabelText('DELI TABLA · CRECIDO 09:00 BOLILLO');
    fireEvent.change(t2, { target: { value: '0.3' } });
    fireEvent.blur(t2);
    await waitFor(() => expect(t2.closest('td')).toHaveClass('error'));
    expect(s.guardarTanda).not.toHaveBeenCalled();
  });

  it('«Guardar y enviar» guarda primero la tanda tecleada; con una en rojo NO manda', async () => {
    s.abrir.mockResolvedValue(conBolillo());
    s.guardarTanda.mockRejectedValue(new Error('DELI ya se cobró'));
    render(<PedidoVivo />);
    await aBolillo();
    fireEvent.change(await screen.findByLabelText('DELI TABLA · CRECIDO 09:00 TELERA'), { target: { value: '2' } });
    await mandar();
    await waitFor(() => expect(s.guardarTanda).toHaveBeenCalledWith('2026-12-01', 'DELI', 2, '3002', '2'));
    await waitFor(() => expect(screen.getAllByText(/celdas en rojo/).length).toBeGreaterThan(0));
    expect(s.guardarYEnviar).not.toHaveBeenCalled();
  });

  it('sin bolillo en la respuesta (servidor viejo) no hay pestaña Bolillo', async () => {
    render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByRole('tab', { name: 'Bolillo' })).toBeNull();
  });
});

// 11-dic (2b): la red se cae o brinca entre dos redes → la casilla queda en ÁMBAR con aviso fijo y se reintenta sola;
// un rechazo del servidor (4xx: cerrado, cobrado) queda en ROJO y no se reintenta (repetirlo no cambia nada).
// 16-dic: bolillo y pasteles salen APARTE, con su propio estado; el bloqueo por hora lo decide el servidor (`abierta`).
describe('PedidoVivo — bolillo y pasteles aparte', () => {
  const parte = (extra = {}) => ({ abierta: true, cierre: '19:00', enviado: false, enviado_por: null, enviado_a: null,
    pendiente: false, ...extra });
  const base = (extra: Partial<Rejilla> = {}) => rejilla({
    panes: [{ item_code: '1001', producto: 'MANTECADA', seccion: 'MANTECA', orden: 1 },
      { item_code: '2001', producto: 'PASTEL OREO', seccion: 'PASTELES', orden: 2 }],
    precios: { DELI: { '1001': 10, '2001': 300 } },
    bolillo: { items: [{ item_code: '3001', nombre: 'BOLILLO', por_charola: 16 }], totales: ['HORNEADO'],
      destinos: [{ destino: 'DELI', tandas: [{ tanda: 1, tipo: 'HORNEADO', segundo: '', horario: '07:00', total: 'HORNEADO', piezas: {} }] }] },
    partes: { bolillo: parte(), pasteles: null }, ...extra,
  });

  it('«Enviar bolillo» manda SOLO el bolillo (no el pedido) y relee', async () => {
    s.abrir.mockResolvedValue(base());
    s.enviarParte.mockResolvedValue(undefined);
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Bolillo' }));
    expect(screen.getByText(/Bolillo · Sin mandar · a las 19:00 sale solo/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar bolillo' }));
    const botones = await screen.findAllByText('Enviar bolillo');
    fireEvent.click(botones[botones.length - 1]);
    await waitFor(() => expect(s.enviarParte).toHaveBeenCalledWith('2026-12-01', 'bolillo'));
    expect(s.guardarYEnviar).not.toHaveBeenCalled();
    await waitFor(() => expect(s.abrir).toHaveBeenCalledTimes(2));
  });

  it('mandado y corregido: aparece «Mandar corrección de bolillo» sin recargar', async () => {
    s.abrir.mockResolvedValue(base({ partes: { bolillo: parte({ enviado: true, enviado_a: '17:00', enviado_por: 'LUIS' }), pasteles: null } }));
    s.guardarTanda.mockResolvedValue({ fecha: '2026-12-01', destino: 'DELI', item_code: '3001', piezas: 32, total: 160,
      pedido: 'PED-1', usuario: 'luis', tanda: 1, piezas_tanda: 32 });
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Bolillo' }));
    expect(screen.queryByRole('button', { name: 'Mandar corrección de bolillo' })).toBeNull();
    const t1 = screen.getByLabelText('DELI HORNEADO · 07:00 BOLILLO');
    fireEvent.change(t1, { target: { value: '2' } });
    fireEvent.blur(t1);
    expect(await screen.findByRole('button', { name: 'Mandar corrección de bolillo' })).toBeInTheDocument();
    expect(s.abrir).toHaveBeenCalledTimes(1);                      // sin recargar
  });

  it('bolillo cerrado a las 9 (con el pedido): sin casillas ni botón', async () => {
    s.abrir.mockResolvedValue(base({ cerrado: true, partes: { bolillo: parte({ abierta: false, cierre: '9:00' }), pasteles: null } }));
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Bolillo' }));
    expect(screen.queryByLabelText('DELI HORNEADO · 07:00 BOLILLO')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enviar bolillo' })).toBeNull();
    expect(screen.getByText(/Bolillo · Cerrado \(9:00\)/)).toBeInTheDocument();
  });

  it('miércoles (antes de las 9 enseña el miércoles): «Pasteles del jueves» salta al jueves', async () => {
    // 23-dic: ninguna fecha que `diaDelPedido` dé hoy (con 16-dic el arranque YA pedía el 17 y la prueba no tronaba)
    s.abrir.mockResolvedValue(base({ fecha: '2026-12-23' }));
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Pasteles del jueves' }));
    await waitFor(() => expect(s.abrir).toHaveBeenLastCalledWith('2026-12-24'));
  });

  it('sin jueves no hay pestaña Pasteles', async () => {
    s.abrir.mockResolvedValue(base());
    render(<PedidoVivo />);
    await screen.findByRole('tab', { name: 'Bolillo' });
    expect(screen.queryByRole('tab', { name: 'Pasteles' })).toBeNull();
  });

  it('jueves: «Pasteles» enseña SOLO la sección PASTELES y manda los pasteles', async () => {
    s.abrir.mockResolvedValue(base({ partes: { bolillo: parte(), pasteles: parte({ cierre: '20:00', seccion: 'PASTELES' }) } }));
    s.enviarParte.mockResolvedValue(undefined);
    render(<PedidoVivo />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Pasteles' }));
    expect(await screen.findByLabelText('PASTEL OREO DELI')).toBeInTheDocument();
    expect(screen.queryByLabelText('MANTECADA DELI')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar pasteles' }));
    const botones = await screen.findAllByText('Enviar pasteles');
    fireEvent.click(botones[botones.length - 1]);
    await waitFor(() => expect(s.enviarParte).toHaveBeenCalledWith('2026-12-01', 'pasteles'));
  });

  it('pasteles cerrados (fuera del miércoles): en la rejilla no se teclean, el resto sí', async () => {
    s.abrir.mockResolvedValue(base({ partes: { bolillo: parte(), pasteles: parte({ abierta: false, cierre: '20:00', seccion: 'PASTELES' }) } }));
    render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByLabelText('PASTEL OREO DELI')).toBeNull();
  });
});

describe('PedidoVivo — sin conexión: pendiente y reintento solo', () => {
  const guardada = { fecha: '2026-12-01', destino: 'DELI', item_code: '1001', piezas: 7, total: 70, pedido: 'PED-1', usuario: 'luis' };
  const conStatus = (msg: string, status: number) => Object.assign(new Error(msg), { status });

  it('sin red: ámbar + aviso; vuelve la red y entra sola, sin modal de error', async () => {
    s.guardarCelda.mockRejectedValueOnce(new Error('Sin conexión con el servidor.')).mockResolvedValue(guardada);
    render(<PedidoVivo />);
    await teclear('7');
    fireEvent.blur(screen.getByLabelText('MANTECADA DELI'));
    await screen.findByText(/Sin conexión: 1 casilla SIN GUARDAR/);
    expect(screen.getByLabelText('MANTECADA DELI').closest('td')).toHaveClass('pendiente');
    expect(screen.queryByText('Sin conexión con el servidor.')).toBeNull();     // no es culpa de quien captura
    await waitFor(() => expect(s.guardarCelda).toHaveBeenCalledTimes(2), { timeout: 7000 });
    await waitFor(() => expect(screen.queryByText(/SIN GUARDAR/)).toBeNull());
    expect(s.guardarCelda).toHaveBeenLastCalledWith('2026-12-01', 'DELI', '1001', 7);
    expect(screen.getByLabelText('MANTECADA DELI').closest('td')).not.toHaveClass('pendiente');
  }, 10000);

  it('5xx (deploy) también se reintenta', async () => {
    s.guardarCelda.mockRejectedValueOnce(conStatus('HTTP 502', 502)).mockResolvedValue(guardada);
    render(<PedidoVivo />);
    await teclear('7');
    fireEvent.blur(screen.getByLabelText('MANTECADA DELI'));
    await screen.findByText(/SIN GUARDAR/);
    await waitFor(() => expect(screen.queryByText(/SIN GUARDAR/)).toBeNull(), { timeout: 7000 });
  }, 10000);

  it('4xx (ya cerró): rojo con su mensaje y NO se reintenta', async () => {
    s.guardarCelda.mockRejectedValue(conStatus('El pedido del 2026-12-01 ya cerró (9:00).', 417));
    render(<PedidoVivo />);
    await teclear('7');
    fireEvent.blur(screen.getByLabelText('MANTECADA DELI'));
    await screen.findByText(/ya cerró/);
    expect(screen.getByLabelText('MANTECADA DELI').closest('td')).toHaveClass('error');
    expect(screen.queryByText(/SIN GUARDAR/)).toBeNull();
    await new Promise(r => setTimeout(r, 5600));
    expect(s.guardarCelda).toHaveBeenCalledTimes(1);
  }, 10000);

  it('con una pendiente, «Guardar y enviar» no manda', async () => {
    s.guardarCelda.mockRejectedValue(new Error('Sin conexión con el servidor.'));
    render(<PedidoVivo />);
    await teclear('7');
    await mandar();
    await screen.findByText(/en ámbar \(sin conexión\)/);
    expect(s.guardarYEnviar).not.toHaveBeenCalled();
  });
});

describe('PedidoVivo — cola de salida en la tablet (IndexedDB)', () => {
  const guardada = (piezas: number) => ({ fecha: '2026-12-01', destino: 'DELI', item_code: '1001', piezas, total: piezas * 10, pedido: 'PED-1', usuario: 'luis' });
  const sinRed = () => new Error('Sin conexión con el servidor.');
  const pendienteYCerrar = async () => {
    s.guardarCelda.mockRejectedValue(sinRed());
    const { unmount } = render(<PedidoVivo />);
    await teclear('7');
    fireEvent.blur(screen.getByLabelText('MANTECADA DELI'));
    await screen.findByText(/SIN GUARDAR/);
    await waitFor(() => expect([...almacen.keys()].some(k => k.startsWith('pedido-vivo|2026-12-01'))).toBe(true));
    unmount();                                                             // se cerró la pestaña / se acabó la batería
  };

  it('cerrar con una pendiente y volver a abrir: regresa en ámbar y entra sola; el respaldo se borra', async () => {
    await pendienteYCerrar();
    s.guardarCelda.mockReset().mockResolvedValue(guardada(7));
    render(<PedidoVivo />);
    await screen.findByText(/1 casilla SIN GUARDAR/);
    await waitFor(() => expect(s.guardarCelda).toHaveBeenCalledWith('2026-12-01', 'DELI', '1001', 7), { timeout: 7000 });
    await waitFor(() => expect(screen.queryByText(/SIN GUARDAR/)).toBeNull());
    await waitFor(() => expect([...almacen.keys()].some(k => k.startsWith('pedido-vivo|'))).toBe(false));
  }, 12000);

  it('si alguien la cambió mientras tanto (0 → 24): rojo con aviso y NO se manda', async () => {
    await pendienteYCerrar();
    s.guardarCelda.mockReset().mockResolvedValue(guardada(7));
    s.abrir.mockResolvedValue(rejilla({ piezas: { DELI: { '1001': 24 } }, totales: { DELI: 240 } }));
    render(<PedidoVivo />);
    await screen.findByText(/cambió mientras no estabas \(ahora 24\)/, undefined, { timeout: 7000 });
    expect(screen.getByLabelText('MANTECADA DELI').closest('td')).toHaveClass('error');
    expect(s.guardarCelda).not.toHaveBeenCalled();
  }, 12000);

  it('varias pendientes se mandan UNA tras otra, no de golpe', async () => {
    s.abrir.mockResolvedValue(rejilla({ editables: ['DELI', 'P.REAL'], destinos: ['DELI', 'P.REAL'],
      piezas: { DELI: {}, 'P.REAL': {} }, precios: { DELI: { '1001': 10 }, 'P.REAL': { '1001': 14 } } }));
    s.guardarCelda.mockRejectedValue(sinRed());
    render(<PedidoVivo />);
    for (const col of ['DELI', 'P.REAL']) {
      const c = await screen.findByLabelText(`MANTECADA ${col}`);
      fireEvent.change(c, { target: { value: '5' } });
      fireEvent.blur(c);
    }
    await screen.findByText(/2 casillas SIN GUARDAR/);
    let enVuelo = 0, maximo = 0;
    s.guardarCelda.mockReset().mockImplementation(async (_f, destino, item, piezas) => {
      enVuelo++; maximo = Math.max(maximo, enVuelo);
      await new Promise(r => setTimeout(r, 50));
      enVuelo--;
      return { ...guardada(piezas), destino, item_code: item };
    });
    await waitFor(() => expect(s.guardarCelda).toHaveBeenCalledTimes(2), { timeout: 7000 });
    await waitFor(() => expect(screen.queryByText(/SIN GUARDAR/)).toBeNull());
    expect(maximo).toBe(1);
  }, 12000);
});

describe('PedidoVivo — «+ Agregar pan» (17-dic)', () => {
  it('manda SOLO la clave de la sugerencia y relee la rejilla sin tirar lo tecleado', async () => {
    s.panesParaAgregar.mockResolvedValue([{ item_code: '5858', item_name: 'CAJA GALLETAS NAVIDEÑAS CHICA', item_group: 'GALLETAS' }]);
    s.agregarPan.mockResolvedValue(undefined);
    render(<PedidoVivo />);
    await teclear('7');
    fireEvent.change(screen.getByLabelText('Pan a agregar'), { target: { value: '5858 · CAJA GALLETAS NAVIDEÑAS CHICA' } });
    fireEvent.click(screen.getByText('+ Agregar pan'));
    await waitFor(() => expect(s.agregarPan).toHaveBeenCalledWith('2026-12-01', '5858'));
    await waitFor(() => expect(s.abrir).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('MANTECADA DELI')).toHaveValue('7');
  });
  it('el error del servidor se ve', async () => {
    s.agregarPan.mockRejectedValue(new Error('CAJA ya está en el pedido.'));
    render(<PedidoVivo />);
    fireEvent.change(await screen.findByLabelText('Pan a agregar'), { target: { value: '5858' } });
    fireEvent.click(screen.getByText('+ Agregar pan'));
    expect(await screen.findByText('CAJA ya está en el pedido.')).toBeInTheDocument();
  });
  it('cliente (no manda): no aparece; pedido cerrado: SÍ (la caja de hoy se captura en la Hoja)', async () => {
    s.abrir.mockResolvedValue(rejilla({ puede_enviar: false }));
    const { unmount } = render(<PedidoVivo />);
    await screen.findByLabelText('MANTECADA DELI');
    expect(screen.queryByLabelText('Pan a agregar')).toBeNull();
    unmount();
    s.abrir.mockResolvedValue(rejilla({ cerrado: true }));
    render(<PedidoVivo />);
    expect(await screen.findByLabelText('Pan a agregar')).toBeInTheDocument();
  });
});

// 22-dic: Luis ve en gris, en la columna de la camioneta, lo que REGRESÓ en su última salida
describe('PedidoVivo — lo que regresó la camioneta (22-dic)', () => {
  const conIsma = (regreso: Rejilla['regreso']) => rejilla({ editables: ['DELI', 'ISMA'], destinos: ['DELI', 'ISMA'],
    piezas: { DELI: {}, ISMA: {} }, precios: { DELI: { '1001': 10 }, ISMA: { '1001': 10 } }, regreso, regreso_dia: { ISMA: '2026-11-30' } });
  it('🔴 el 5 va EN la casilla de ISMA, en gris (placeholder), sin prellenar; el socket de una salida ANTERIOR relee', async () => {
    s.abrir.mockResolvedValue(conIsma({ ISMA: { '1001': 5 } }));
    render(<PedidoVivo />);
    const isma = await screen.findByLabelText('MANTECADA ISMA');
    expect(isma).toHaveAttribute('placeholder', '5');
    expect(isma).toHaveValue('');
    expect(screen.getByLabelText('MANTECADA DELI')).not.toHaveAttribute('placeholder');
    await waitFor(() => expect(socket.oyentes).not.toBeNull());
    s.abrir.mockResolvedValue(conIsma({ ISMA: { '1001': 7 } }));
    act(() => socket.oyentes.alEvento('pedido_regreso', { salida: '2026-12-01' }));   // el mismo día: no le toca
    act(() => socket.oyentes.alEvento('pedido_regreso', { salida: '2026-12-05' }));   // después: tampoco
    expect(s.abrir).toHaveBeenCalledTimes(1);
    act(() => socket.oyentes.alEvento('pedido_regreso', { salida: '2026-11-30' }));   // la salida de ayer: relee
    await waitFor(() => expect(screen.getByLabelText('MANTECADA ISMA')).toHaveAttribute('placeholder', '7'));
  });
});
