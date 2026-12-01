// 01-dic: Guillermo (Item Manager, sin System Manager) veía BIDON/PAQUETE… en «Unidad de medida»: las presentaciones
// se leían de `Custom Field`, que él no puede leer → lista vacía → el filtro de unidades no quitaba nada.
import FrappeInventoryService from './frappeInventory';

const conRespuesta = (respuesta: unknown) => {
  const s = new FrappeInventoryService();
  const fetch = vi.spyOn(s as unknown as { _fetch: (u: string) => Promise<unknown> }, '_fetch').mockResolvedValue(respuesta);
  return { s, fetch };
};

describe('getPresentaciones', () => {
  it('pide el endpoint propio, NO el doctype Custom Field (solo System Manager lo lee)', async () => {
    const { s, fetch } = conRespuesta({ message: ['BIDON', 'CAJA'] });
    await s.getPresentaciones();
    expect(fetch).toHaveBeenCalledWith('/api/method/gestion_panaderia.api.inventory_api.presentaciones');
    expect(fetch.mock.calls.some(([u]) => String(u).includes('Custom'))).toBe(false);
  });
  it('convierte la lista del servidor en {name}: así las quita de «Unidad de medida»', async () => {
    const { s } = conRespuesta({ message: ['BIDON', 'PAQUETE'] });
    expect(await s.getPresentaciones()).toEqual([{ name: 'BIDON' }, { name: 'PAQUETE' }]);
  });
});
