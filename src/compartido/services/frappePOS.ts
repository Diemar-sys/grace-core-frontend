/**
 * FrappePOSService
 *
 * Gestiona el flujo de Punto de Venta:
 * - Búsqueda de Productos Terminados disponibles.
 * - Creación y envío de Sales Invoice en ERPNext.
 * - Consulta del historial de ventas del día.
 * - Cancelación de ventas.
 */

import FrappeBase from './FrappeBase';
import { auth } from './frappeAuth';
import { DEFAULT_CUSTOMER } from '../config/constants';
import { TENANT } from '../config/tenant';
import type { PorRecibir } from '../../modulos/operaciones/punto-de-venta/recepcion';
import type { Canal, DetalleVenta } from '../../modulos/consultas/punto-de-venta/POSHistorial';
import type { OutboxVenta } from '../db/db';
import type { Caja, Contado, Corte, CorteResumen, Retiro } from '../../modulos/consultas/punto-de-venta/corteTicket';

/** Ruta base de los métodos whitelisted del POS */
const POS_METHOD = (fn: string) =>
  `/api/method/${TENANT.frappeApp}.api.pos_api.${fn}`;

/** Mapa de forma de pago (etiqueta UI → nombre exacto en ERPNext) */
const FORMAS_PAGO_MAP: Record<string, string> = {
  'Efectivo':      'Cash',
  'Tarjeta':       'Bank Draft',
  'Transferencia': 'Wire Transfer',
};

/** POS Profile de respaldo si el usuario no tiene uno asignado */
const DEFAULT_POS_PROFILE = TENANT.posProfileDefault;

/** Encabezado del ticket de una sucursal. Vacío = ese renglón no sale; nunca se rellena con el de otra. */
export interface DatosTicket { nombre: string; rfc: string; direccion: string; telefono: string; }
const TICKET_VACIO: DatosTicket = { nombre: '', rfc: '', direccion: '', telefono: '' };
const CLAVE_TICKET = 'pos_datos_ticket';

interface PosProfileData { name: string; warehouse: string | null; ticket?: DatosTicket; }
interface PagoInput { metodo: string; monto: number; }
interface ItemInput {
  item_code: string;
  item_name?: string;
  qty: number;
  precio: number | string;
  stock_uom?: string;
}
/**
 * Fecha LOCAL en formato YYYY-MM-DD ('sv' = sueco, da ISO por locale).
 * NUNCA usar toISOString().split('T')[0] para fechas contables: eso es UTC,
 * y en México (UTC-6) toda venta después de ~18:00 caería al día siguiente —
 * el corte de caja no cuadraría. Misma familia del bug tabSessions.lastupdate.
 */
const fechaLocal = (d: Date = new Date()): string => d.toLocaleDateString('sv');

/** «$1,500» → «1500»: el servidor valida el monto, no el formato. */
const sinFormato = (s: string): string => s.replace(/[$,\s]/g, '');
const contadoLimpio = (c: Contado) => Object.fromEntries(Object.entries(c).map(([f, v]) => [f, sinFormato(v)]));

class FrappePOSService extends FrappeBase {
  _posProfileData: PosProfileData | null = null;

  /**
   * Fetch + caché del POS Profile del usuario activo.
   * El backend devuelve {name, warehouse}. Un solo request, cacheado;
   * getPOSProfile() y getWarehouse() lo consumen sin duplicar la llamada.
   * @private
   * @returns {Promise<{name: string, warehouse: string|null}>}
   */
  async _getProfileData(): Promise<PosProfileData> {
    if (this._posProfileData) return this._posProfileData;
    const json = await this._fetch(POS_METHOD('get_pos_profile_usuario'));
    this._posProfileData = json?.message || { name: DEFAULT_POS_PROFILE, warehouse: null };
    return this._posProfileData!;
  }

  /** Nombre del POS Profile del usuario activo (string). */
  async getPOSProfile(): Promise<string> {
    const { name } = await this._getProfileData();
    return name;
  }

  /** Warehouse del POS Profile del usuario activo (de dónde vende su sucursal). */
  async getWarehouse(): Promise<string | null> {
    const { warehouse } = await this._getProfileData();
    return warehouse;
  }

  /** Al abrir el POS: deja en esta computadora el encabezado de SU sucursal, para que el ticket salga bien sin internet. */
  async guardarDatosTicket(): Promise<void> {
    const { ticket } = await this._getProfileData();
    if (ticket) localStorage.setItem(CLAVE_TICKET, JSON.stringify({ usuario: auth.getUser()?.email, ticket }));
  }

  /** Sin red. 🔴 Solo los del usuario de la sesión: los que dejó otra sucursal en esta computadora no se imprimen. */
  datosTicketGuardados(): DatosTicket {
    try {
      const { usuario, ticket } = JSON.parse(localStorage.getItem(CLAVE_TICKET) || '{}');
      return usuario && usuario === auth.getUser()?.email ? { ...TICKET_VACIO, ...ticket } : TICKET_VACIO;
    } catch {
      return TICKET_VACIO;
    }
  }

  /** Limpia el caché de sesión. Llamar desde logout() para evitar que un usuario
   *  herede el POS Profile de la sesión anterior. */
  clearCache() {
    this._posProfileData = null;
  }

  // ─────────────────────────────────────────────────
  // CATÁLOGO DE PRODUCTOS PARA VENTA
  // ─────────────────────────────────────────────────

  /**
   * Carga todos los productos terminados usando el endpoint dedicado del backend.
   * El filtrado por búsqueda y departamento se hace en el cliente.
   * @returns {Promise<Array>} Lista completa de productos con precio de venta.
   */
  async buscarProductos(): Promise<any[]> {
    const json = await this._fetch(POS_METHOD('get_productos_venta'));
    return json?.message || [];
  }

  // ─────────────────────────────────────────────
  // REGISTRO DE VENTA
  // ─────────────────────────────────────────────
  // NOTA: el antiguo crearVenta() (camino online directo, SIN uuid de
  // idempotencia) se eliminó a propósito: no tenía callers y revivirlo
  // reabriría la puerta a ventas duplicadas. TODA venta pasa por el outbox.

  /**
   * Empuja una venta del outbox al endpoint idempotente del backend.
   * Reenviar el mismo uuid NO duplica: el server devuelve la factura original.
   * @param {Object} venta - Fila del outbox {uuid, items, cliente, pagos, total, created_at}.
   * @returns {Promise<Object|null>} {name, duplicada} o null si no hay red.
   */
  async crearVentaOffline(venta: OutboxVenta) {
    // OutboxVenta es un bag laxo ([k]: unknown); cast honesto en la frontera.
    const pagos = (venta.pagos as PagoInput[] | undefined) || [];
    const items = (venta.items as ItemInput[] | undefined) || [];
    const payments = pagos
      .filter(p => p.monto > 0)
      .map(p => ({
        mode_of_payment: FORMAS_PAGO_MAP[p.metodo] || 'Cash',
        amount: p.monto,
      }));
    if (payments.length === 0) {
      payments.push({ mode_of_payment: 'Cash', amount: Number(venta.total) || 0 });
    }

    const json = await this._fetch(POS_METHOD('registrar_venta_pos'), {
      method: 'POST',
      body: JSON.stringify({
        uuid:         venta.uuid,
        customer:     venta.cliente || DEFAULT_CUSTOMER,
        // La venta conserva SU fecha aunque se drene días después.
        // created_at es toISOString() (UTC): convertir a fecha LOCAL o toda
        // venta vespertina se contabiliza al día siguiente. Convertir aquí
        // (y no al encolar) corrige también las filas ya encoladas.
        posting_date: venta.created_at ? fechaLocal(new Date(venta.created_at as string)) : undefined,
        items: items.map(i => {
          // En dinero, `|| 0` es el default equivocado: un precio malformado
          // vendería el producto en $0 y quedaría submitted en ERPNext.
          const rate = parseFloat(String(i.precio));
          const qty  = parseFloat(String(i.qty));
          if (!(rate >= 0)) throw new Error(`Precio inválido en ${i.item_code}`);
          if (!(qty > 0))   throw new Error(`Cantidad inválida en ${i.item_code}`);
          return {
            item_code: i.item_code,
            qty,
            rate,
            uom:       i.stock_uom || 'Nos',
          };
        }),
        payments,
      }),
    });
    return json === null ? null : json?.message;
  }

  // ─────────────────────────────────────────────────
  // CORTE DE CAJA Y REPORTES (endpoints Python)
  // ─────────────────────────────────────────────────

  /** corte_api: _fetch devuelve null sin red; aquí eso es un error que se dice, no un corte vacío. */
  private async _corte(fn: string, body?: object, modulo = 'corte_api'): Promise<any> {
    const json = await this._fetch(`/api/method/${TENANT.frappeApp}.api.${modulo}.${fn}`,
      body ? { method: 'POST', body: JSON.stringify(body) } : {});
    if (!json) throw new Error('Sin conexión. Revisa la red y vuelve a intentar.');
    return json.message;
  }
  /** «Recibir pan»: la tienda la pone el servidor por la sesión. */
  porRecibir(): Promise<PorRecibir> { return this._corte('por_recibir', undefined, 'recepcion_api'); }
  recibirPan(uuid: string, renglones: { item_code: string; contado: number }[]): Promise<PorRecibir> {
    return this._corte('recibir', { uuid, renglones }, 'recepcion_api');
  }
  deshacerRecepcion(recepcion: string): Promise<PorRecibir> { return this._corte('deshacer', { recepcion }, 'recepcion_api'); }
  cajasCorte(): Promise<Caja[]> { return this._corte('cajas'); }
  verCorte(corte: string): Promise<Corte> { return this._corte(`ver?corte=${encodeURIComponent(corte)}`); }
  historialCortes(): Promise<CorteResumen[]> {
    return this._corte(`historial?desde=${fechaLocal(new Date(Date.now() - 6 * 86_400_000))}`);
  }
  /** Sin `caja` el servidor usa la de la sesión. `uuid`: reintentar el mismo retiro no lo guarda dos veces. */
  retirarCaja(importe: string, motivo: string, uuid: string, caja?: string): Promise<Retiro> {
    return this._corte('retirar', { importe: sinFormato(importe), motivo, uuid, caja });
  }
  contarCaja(caja: string, contado: Contado): Promise<Corte> {
    return this._corte('contar', { caja, contado: contadoLimpio(contado) });
  }
  cerrarCorte(corte: string, contado: Contado, nota: string): Promise<Corte> {
    return this._corte('cerrar', { corte, contado: contadoLimpio(contado), nota });
  }

  /**
   * Genera un reporte de ventas por rango de fechas libre.
   * @param {string} fechaInicio - Fecha inicio ISO YYYY-MM-DD.
   * @param {string} fechaFin    - Fecha fin ISO YYYY-MM-DD.
   * @returns {Promise<Object>} Datos del reporte.
   */
  async getReporteVentas(fechaInicio: string, fechaFin: string, canal: Canal) {
    const posProfile = await this.getPOSProfile();
    const params = new URLSearchParams({ fecha_inicio: fechaInicio, fecha_fin: fechaFin, pos_profile: posProfile, canal });
    const json = await this._fetch(`${POS_METHOD('get_reporte_ventas')}?${params}`);
    return json?.message;
  }

  // ─────────────────────────────────────────────
  // HISTORIAL
  // ─────────────────────────────────────────────

  /** El ticket de una venta. Sin red es un error que se dice, no un ticket vacío. */
  async getVentaDetalle(venta: string): Promise<DetalleVenta> {
    const json = await this._fetch(`${POS_METHOD('get_venta_detalle')}?venta=${encodeURIComponent(venta)}`);
    if (!json) throw new Error('Sin conexión. Revisa la red y vuelve a intentar.');
    return json.message;
  }

  /**
   * Obtiene las ventas registradas en una fecha dada (hoy por defecto).
   * @param {string|null} [fecha] - Fecha ISO YYYY-MM-DD.
   * @returns {Promise<Array>} Lista de Sales Invoices.
   */
  async getVentasDelDia(fechaInicio: string | null = null, fechaFin: string | null = null, canal: Canal = 'publico'): Promise<any[]> {
    const hoy = fechaLocal(); // local, no UTC: después de las 18:00 "hoy" ya no sería hoy

    const desde = fechaInicio || hoy;
    const hasta = fechaFin || desde;
    const posProfile = await this.getPOSProfile();
    const params = new URLSearchParams({ fecha_inicio: desde, fecha_fin: hasta, pos_profile: posProfile, canal });
    const json = await this._fetch(`${POS_METHOD('get_ventas_historial')}?${params}`);
    return json?.message || [];
  }

  /**
   * Cancela una Sales Invoice existente (docstatus → 2).
   * @param {string} name - ID del documento (Ej: "ACC-SINV-2026-00001").
   * @returns {Promise<void>}
   */
  async cancelarVenta(name: string) {
    await this._fetch(`/api/resource/Sales Invoice/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body:   JSON.stringify({ docstatus: 2 }),
    });
  }
}

export const posService = new FrappePOSService();
export default FrappePOSService;
