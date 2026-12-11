// 11-dic: al volver la red, el aviso verde «Recarga» NO sale en las pantallas que se recuperan solas
// (pedido en vivo, Hoja); en las demás sí. El rojo de «sin conexión» sale en todas.
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BannerConexion from './BannerConexion';
import { useConexion } from '../compartido/hooks/useConexion';

vi.mock('../compartido/hooks/useConexion', () => ({ useConexion: vi.fn() }));
const conexion = vi.mocked(useConexion);
const en = (ruta: string) => render(<MemoryRouter initialEntries={[ruta]}><BannerConexion /></MemoryRouter>);

describe('BannerConexion', () => {
  it('volvió en /pedido-vivo y /hoja: no pide recargar', () => {
    conexion.mockReturnValue('volvio');
    en('/pedido-vivo');
    expect(screen.queryByText(/Recarga/)).toBeNull();
    en('/hoja');
    expect(screen.queryByText(/Recarga/)).toBeNull();
  });
  it('volvió en otra pantalla: sí pide recargar', () => {
    conexion.mockReturnValue('volvio');
    en('/compras');
    expect(screen.getByText(/Recarga para seguir/)).toBeInTheDocument();
  });
  it('sin conexión: el rojo sale también en /pedido-vivo', () => {
    conexion.mockReturnValue('sin-conexion');
    en('/pedido-vivo');
    expect(screen.getByText(/Sin conexión. Revisa el WiFi/)).toBeInTheDocument();
  });
});
