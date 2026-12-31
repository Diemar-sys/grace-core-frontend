/** Cobro del POS en un navegador de verdad: login, IndexedDB, cola sin internet y ticket. Las pruebas de `src/` simulan la
 *  base local; aquí es la real. El servidor es de mentira: lo que no esté en `RESPUESTAS` contesta 404, nada sale a dev. */
import { expect, test, type Page } from '@playwright/test';

const PANES = [['1003', 'CONCHA', 14], ['1010', 'OREJA', 16]].map(([item_code, item_name, custom_precio_de_venta]) =>
  ({ item_code, item_name, custom_precio_de_venta, stock_uom: 'Nos', custom_departamento: 'PAN DULCE', factor: 1 }));
const RESPUESTAS: Record<string, unknown> = {
  login: 'Logged In', 'frappe.auth.get_logged_user': 'cajera@prueba.mx',
  'pos_api.get_user_app_role': 'Vendedor', 'pos_api.puede_corte': false, 'cuentas_api.puede_administrar_cuentas': false,
  'pos_api.get_pos_profile_usuario': { name: 'Caja de prueba', warehouse: 'TIENDA - PRUEBA', ticket: null },
  'pos_api.get_productos_venta': PANES,
};
type Venta = { uuid: string; items: { item_code: string; qty: number; rate: number }[]; payments: { mode_of_payment: string; amount: number }[] };

/** `servidor.responde = false` = sin internet. `ventas` = cada POST de venta que llegó. */
async function abrirCaja(page: Page) {
  const servidor = { responde: true, ventas: [] as Venta[], tickets: [] as { total: number; cambio: number }[] };
  await page.route(/^http:\/\/localhost:4173\/(api|files|assets|socket\.io)/, async route => {
    const url = new URL(route.request().url());
    if (!servidor.responde) return route.abort('internetdisconnected');
    const metodo = url.pathname.replace('/api/method/', '').replace('gestion_panaderia.api.', '');
    if (metodo === 'pos_api.registrar_venta_pos') {
      servidor.ventas.push(route.request().postDataJSON());
      return route.fulfill({ json: { message: { name: `VENTA-${servidor.ventas.length}`, duplicada: false } } });
    }
    return metodo in RESPUESTAS ? route.fulfill({ json: { message: RESPUESTAS[metodo] } }) : route.fulfill({ status: 404, json: {} });
  });
  // la térmica de la caja: print-server en su misma computadora (otro puerto → CORS)
  await page.route('http://localhost:6789/**', async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'POST') servidor.tickets.push(route.request().postDataJSON());
    return route.fulfill({ headers, json: { ok: true } });
  });
  await page.goto('/login');
  await page.getByLabel('Usuario').fill('cajera@prueba.mx');
  await page.locator('input[type=password]').fill('de-mentira');
  await page.locator('button[type=submit]').click();
  await page.getByRole('link', { name: /Punto de Venta/ }).click();
  await expect(page.locator('#prod-1003')).toBeVisible();
  return servidor;
}
const vender = async (page: Page, codigo: string) => {
  await page.locator('#pos-busqueda').fill(codigo);
  await page.keyboard.press('Enter');
};
const enCola = (page: Page) => page.evaluate(() => new Promise<number>((ok, mal) => {
  const abrir = indexedDB.open('grace_pos');
  abrir.onerror = () => mal(abrir.error);
  abrir.onsuccess = () => {
    const cuenta = abrir.result.transaction('outbox').objectStore('outbox').count();
    cuenta.onsuccess = () => { abrir.result.close(); ok(cuenta.result); };
  };
}));

test('cobra 3 conchas y 1 oreja con $100: total, cambio y ticket', async ({ page }) => {
  const servidor = await abrirCaja(page);
  await vender(page, '3*1003');
  await vender(page, '1010');
  await page.keyboard.press('F10');
  const cobro = page.getByRole('dialog', { name: 'Cobrar venta' });
  await expect(cobro.locator('.cobro-total')).toContainText('$58.00');

  await page.getByLabel('Pago con efectivo').fill('50');
  await expect(cobro.locator('.cobro-cambio')).toContainText('$8.00');
  await expect(cobro.locator('#pos-modal-confirmar')).toBeDisabled();   // falta dinero

  await page.getByLabel('Pago con efectivo').fill('100');
  await expect(cobro.locator('.cobro-cambio')).toContainText('$42.00');
  await page.keyboard.press('Enter');
  await expect(cobro).toBeHidden();

  await expect.poll(() => servidor.ventas.length).toBe(1);
  const [venta] = servidor.ventas;
  expect(venta.items.map(i => [i.item_code, i.qty, i.rate])).toEqual([['1003', 3, 14], ['1010', 1, 16]]);
  expect(venta.payments).toEqual([{ mode_of_payment: 'Cash', amount: 100 }]);
  expect(servidor.tickets).toHaveLength(1);
  expect(servidor.tickets[0]).toMatchObject({ total: 58, cambio: 42 });
  await expect.poll(() => enCola(page)).toBe(0);
});

test('sin internet: la venta sobrevive a recargar y sube UNA vez, con su mismo identificador', async ({ page }) => {
  const servidor = await abrirCaja(page);
  servidor.responde = false;
  await vender(page, '1003');
  await page.keyboard.press('F10');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pos-toast')).toContainText('Venta registrada');
  expect(await enCola(page)).toBe(1);
  expect(servidor.tickets).toHaveLength(1);   // el cliente se lleva su ticket

  await page.reload();
  await expect(page.locator('#prod-1003')).toBeVisible();   // el catálogo guardado sigue vendiendo
  expect(await enCola(page)).toBe(1);
  expect(servidor.ventas).toHaveLength(0);

  servidor.responde = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => enCola(page)).toBe(0);
  await page.reload();
  await expect(page.locator('#prod-1003')).toBeVisible();
  expect(servidor.ventas).toHaveLength(1);
  expect(servidor.ventas[0].uuid).toMatch(/^[0-9a-f-]{36}$/);
});

test('🔴 cobrar rápido: el campo del código no le quita el cursor a la ventana de cobro', async ({ page }) => {
  // el cuadro llega tarde A PROPÓSITO: así la carrera ocurre siempre, no solo en una máquina lenta
  await page.addInitScript(() => { window.requestAnimationFrame = f => window.setTimeout(() => f(performance.now()), 150); });
  const servidor = await abrirCaja(page);
  await vender(page, '1003');
  await page.keyboard.press('F10');
  await page.waitForTimeout(300);
  await expect(page.getByLabel('Pago con efectivo')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => servidor.ventas.length).toBe(1);
  expect(servidor.ventas[0].items.map(i => i.qty)).toEqual([1]);
});
