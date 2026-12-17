// 30-nov (Diemar: «lo siento muy lento»): 227 panes × 13 destinos = 2,951 celdas. Una tecla NO debe repintar la
// rejilla entera, solo su fila. Se cuenta con `pesos()`: cada fila la llama una vez para su precio, así que las
// llamadas tras una tecla = filas repintadas (+ la cabecera). Exacto, sin cronómetro.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PedidoVivo from './PedidoVivo';
import { pedidoVivoService, type Rejilla } from './frappePedidoVivo';

const cuenta = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../../compartido/utils/formato', async orig => {
  const real = await orig<typeof import('../../../compartido/utils/formato')>();
  return { ...real, pesos: (v: number) => { cuenta.n++; return real.pesos(v); } };
});
vi.mock('../../../app/Layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('react-router-dom', () => ({ Link: () => null }));
vi.mock('./realtime', () => ({ escucharRealtime: () => () => {} }));
vi.mock('./frappePedidoVivo', () => ({
  pedidoVivoService: { abrir: vi.fn(), guardarCelda: vi.fn(), guardarYEnviar: vi.fn(), estoy: vi.fn(), panesParaAgregar: vi.fn(async () => []) },
}));
const s = vi.mocked(pedidoVivoService);

const PANES = 227;
const DESTINOS = ['P.BOSQUE', 'SANTUARIO', 'PIRAMIDES', 'P.REAL', 'DELI', 'ZAKIA', 'GUSTAVO', 'MILA', 'LAGUNI', 'VEGIL', 'ISMA', 'FER/ROSY', 'MARTIN'];
const panes = Array.from({ length: PANES }, (_, i) => ({ item_code: String(1001 + i), producto: `PAN ${i}`, seccion: `S${Math.floor(i / 20)}`, orden: i }));
const precios = Object.fromEntries(DESTINOS.map(d => [d, Object.fromEntries(panes.map(p => [p.item_code, 14]))]));
const rejilla: Rejilla = {
  fecha: '2026-12-02', pedido: 'PED-1', cerrado: false, editables: DESTINOS, sitio: 's', yo: 'diemar', enviado: false,
  enviado_por: null, enviado_a: null, pendiente: false, puede_enviar: true, reabierto: false, puede_reabrir: false, grupos: { TODOS: DESTINOS }, destinos: DESTINOS, panes,
  piezas: Object.fromEntries(DESTINOS.map(d => [d, {}])), precios, totales: Object.fromEntries(DESTINOS.map(d => [d, 0])),
};

it('una tecla repinta su fila, no las 227', async () => {
  s.estoy.mockResolvedValue(undefined);
  s.abrir.mockResolvedValue(rejilla);
  render(<PedidoVivo />);
  const celda = await screen.findByLabelText('PAN 100 P.REAL');
  fireEvent.focus(celda);
  cuenta.n = 0;
  fireEvent.change(celda, { target: { value: '7' } });
  expect((celda as HTMLInputElement).value).toBe('7');
  expect(cuenta.n).toBeLessThanOrEqual(5);              // su fila + total de la cabecera; antes: ~240
  // guardar copia la rejilla (piezas/totales nuevos): tampoco debe repintar las 227
  s.guardarCelda.mockResolvedValue({ fecha: '2026-12-02', destino: 'P.REAL', item_code: '1100', piezas: 7, total: 98, pedido: 'PED-1', usuario: 'diemar' });
  cuenta.n = 0;
  fireEvent.blur(celda);
  await waitFor(() => expect(screen.getAllByText('$98.00').length).toBeGreaterThan(0));
  expect(cuenta.n).toBeLessThanOrEqual(12);             // su fila + cabecera/total en cada paso del guardado
}, 60_000);              // dibujar 2,951 celdas en jsdom tarda: es la prueba, no el código
