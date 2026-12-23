import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ user: {} as { email: string; role: string; puedeCorte?: boolean } }));
vi.mock('../compartido/services/frappeAuth', () => ({ auth: { getUser: () => s.user } }));
vi.mock('../compartido/services/appConfig', () => ({ loadAppConfig: vi.fn().mockResolvedValue(null) }));
vi.mock('../compartido/services/sucursalesConfig', () => ({ loadSucursalesConfig: vi.fn().mockResolvedValue(null) }));
import ProtectedRoute from './ProtectedRoute';
import { modulosConsulta } from './roles';

const entrar = (ruta: string, role: string, puedeCorte?: boolean) => {
  s.user = { email: 'x', role, puedeCorte };
  render(<MemoryRouter initialEntries={[ruta]}><Routes>
    <Route path="/panel" element={<p>panel</p>} />
    <Route path={ruta} element={<ProtectedRoute><p>adentro</p></ProtectedRoute>} />
  </Routes></MemoryRouter>);
  return !!screen.queryByText('adentro');
};
afterEach(cleanup);

describe('Historial y Corte: por persona, no por nivel', () => {
  it('🔴 alguien de Operaciones con rol de corte entra; Guillermo es Gerente y no corta: no', () => {
    expect(entrar('/consultas/pos', 'Operaciones', true)).toBe(true); cleanup();
    expect(entrar('/consultas/pos', 'Gerente', false)).toBe(false);
  });
  it('🔴 el vendedor vende pero no ve movimientos', () => {
    expect(entrar('/pos', 'Vendedor', false)).toBe(true); cleanup();
    expect(entrar('/consultas/pos', 'Vendedor', false)).toBe(false);
    expect(modulosConsulta({ role: 'Vendedor', puedeCorte: false })).toEqual([]);
  });
  it('las demás consultas siguen por nivel', () => {
    expect(modulosConsulta({ role: 'Gerente', puedeCorte: false })).toContain('inventario');
    expect(entrar('/consultas/kardex', 'Vendedor', true)).toBe(false);
  });
});
