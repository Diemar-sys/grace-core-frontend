import { afterEach, expect, it, vi } from 'vitest';
import { stockService } from './frappeStock';

afterEach(() => { vi.restoreAllMocks(); });
const BINS = Array.from({ length: 400 }, (_, i) => ({ item_code: String(7500000000000 + i), actual_qty: 5 }));

it('🔴 400 productos: ninguna URL pasa del límite del servidor (4,094) y salen los 400', async () => {
  const urls: string[] = [];
  vi.spyOn(stockService, '_fetch').mockImplementation(async (url: string, o?: RequestInit) => {
    urls.push(url);
    if (url.includes('/Bin?')) return { data: BINS };
    const pedidos = JSON.parse(String(o?.body)).filters[0][2] as string[];
    return { message: pedidos.map(item_code => ({ item_code, item_name: item_code })) };
  });
  expect(await stockService.getStockPorAlmacen('TIENDA')).toHaveLength(400);
  expect(Math.max(...urls.map(u => u.length))).toBeLessThan(4000);
});

it('🔴 se va la red a media lectura: truena, no dice que no hay nada', async () => {
  vi.spyOn(stockService, '_fetch').mockImplementation(async (url: string) => (url.includes('/Bin?') ? { data: BINS } : null));
  await expect(stockService.getStockPorAlmacen('TIENDA')).rejects.toThrow('Sin conexión');
});

it('🔴 solo la caja pide los negativos: Inventario y Producción siguen leyendo lo que hay', async () => {
  const filtros: string[] = [];
  vi.spyOn(stockService, '_fetch').mockImplementation(async (url: string) => {
    filtros.push(JSON.parse(new URLSearchParams(url.split('?')[1]).get('filters')!)[1][1]);
    return { data: [] };
  });
  await stockService.getStockPorAlmacen('TIENDA');
  await stockService.getStockPorAlmacen('TIENDA', true);
  expect(filtros).toEqual(['>', '!=']);
});
