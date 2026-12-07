/**
 * FrappeInventoryService
 *
 * Versión optimizada: usa endpoints @frappe.whitelist() en gestion_panaderia
 * para consultas de inventario, y la API REST estándar de Frappe para
 * catálogos y operaciones de escritura (crear/editar ítems).
 *
 * Requiere: apps/gestion_panaderia/gestion_panaderia/api/inventory_api.py
 */

import FrappeBase from './FrappeBase';
import { getTasa, buildTaxes } from '../config/impuestos';

const FRAPPE_METHOD = (fn: string) =>
  `/api/method/gestion_panaderia.api.inventory_api.${fn}`;

// 07-dic (Diemar): «las velas son abarrote pero con su propia categoría». Reventa = precio de venta Y de compra;
// misma lista que el backend (sales_invoice.GRUPOS_DE_TIENDA), que es quien manda.
const GRUPOS_PARA_VENTA = ["ABARROTES", "VELAS"];

interface InventoryFiltros {
  warehouse?: string;
  itemGroup?: string;
  search?: string;
  departamento?: string;
  tipoItem?: string;
  minStock?: number;
}
type ItemForm = Record<string, any>; // dict del formulario NuevoInsumo (muchos custom_*)

/** Un insumo de una sucursal frente al ritmo con que se le repone. */
export interface RenglonReposicion {
  almacen: string;
  sucursal: string;
  clave: string;
  producto: string;
  /** unidad base del item: sin ella el renglón sale al Stock Entry en blanco */
  uom: string;
  /** lo que hay en Bodega Central, para topar la sugerencia */
  disponible: number;
  envios: number;
  ultima: string;
  dias: number;
  /** cada cuántos días se repone, en mediana. null = menos de 2 envíos, no se sabe */
  ritmo: number | null;
  cantidad_tipica: number;
  estado: 'vencido' | 'pronto' | 'al_dia' | 'sin_ritmo';
}

export interface Reposicion {
  renglones: RenglonReposicion[];
  /** almacenes que reciben insumo pero no tienen tipo: quedan fuera del cálculo */
  sin_tipo: string[];
}

class FrappeInventoryService extends FrappeBase {
  /** Cuándo le toca a cada sucursal su siguiente carga de insumos.
   *
   * El saldo de bolsas es ficción —solo hay entradas, usar una bolsa no genera
   * movimiento—, pero el ritmo con que se reponen sí es real y contesta la
   * pregunta que importa: a quién se le está por acabar.
   */
  async getReposicion(soloPendientes = false): Promise<Reposicion> {
    const r = await this._fetch(
      `/api/method/gestion_panaderia.api.inventory_api.reposicion_insumos`,
      { method: 'POST', body: JSON.stringify({ solo_pendientes: soloPendientes ? 1 : 0 }) },
    );
    if (!r) throw new Error('Sin conexión con el servidor.');
    return { renglones: [], sin_tipo: [], ...(r.message ?? {}) };
  }

  /** Clave interna N+1 de la serie de la categoría (VELAS → B0026), o null si
   * la categoría no tiene serie. Sin caché: la siguiente cambia con cada alta. */
  async siguienteCodigoInterno(itemGroup: string): Promise<string | null> {
    const r = await this._fetch(
      `/api/method/gestion_panaderia.api.inventory_api.siguiente_codigo_interno?item_group=${encodeURIComponent(itemGroup)}`,
    );
    return r?.message?.codigo ?? null;
  }

  #cache: Record<string, any> = {};

  async #cachedFetch(key: string, fetchFn: () => Promise<any>): Promise<any> {
    if (this.#cache[key]) return this.#cache[key];
    const result = await fetchFn();
    this.#cache[key] = result;
    return result;
  }

  async #callMethod(methodName: string, params: Record<string, any> = {}, signal?: AbortSignal): Promise<any[]> {
    const queryString = Object.entries(params)
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&");

    const path = `${FRAPPE_METHOD(methodName)}${queryString ? "?" + queryString : ""}`;
    const json = await this._fetch(path, signal ? { signal } : undefined);
    return json?.message ?? [];
  }

  // ─────────────────────────────────────────────
  // CATÁLOGOS
  // ─────────────────────────────────────────────

  /**
   * Obtiene la lista de almacenes disponibles.
   * @returns {Promise<Array<Object>>} Lista de almacenes
   */
  async getWarehouses() {
    return this.#cachedFetch('warehouse', async () => {
      const data = await this._fetch(
        `/api/resource/Warehouse?fields=["name","warehouse_name"]&filters=[["is_group","=",0],["disabled","=",0]]&limit_page_length=100`
      );
      return data.data || [];
    });
  }

  /**
   * Obtiene el árbol de categorías COMPLETO: hojas y carpetas, con su nested set.
   *
   * Trae las carpetas a propósito. El árbol de producto terminado tiene dos
   * niveles (departamento → categoría) y sin los nodos intermedios no se puede
   * saber a qué rama pertenece una hoja. Quien solo quiera hojas filtra por
   * `!is_group`; para separar por rama está `utils/itemGroups`.
   * @returns {Promise<Array<Object>>} Lista de Item Groups
   */
  async getItemGroups() {
    return this.#cachedFetch('itemGroups', async () => {
      const data = await this._fetch(
        `/api/resource/Item Group?fields=["name","parent_item_group","is_group","lft","rgt"]&limit_page_length=200&order_by=lft`
      );
      return data.data || [];
    });
  }

  /**
   * Obtiene Unidades de Medida activas.
   * @returns {Promise<Array<Object>>} Lista de UoM
   */
  async getUOMs() {
    return this.#cachedFetch('uoms', async () => {
      const data = await this._fetch(
        `/api/resource/UOM?fields=["name","enabled"]&filters=[["enabled","=",1]]&limit_page_length=100`
      );
      return data.data || [];
    });
  }

  /**
   * Obtiene dinámicamente los departamentos mapeando desde los Almacenes de ERPNext.
   * Selecciona los que contienen 'ALMACEN -' y extrae la parte central (Ej: 'ALMACEN - PAN BLANCO - PG' -> 'PAN BLANCO').
   * @returns {Promise<Array<Object>>} Lista de departamentos
   */
  async getDepartamentos() {
    try {
      const warehouses = await this.getWarehouses();
      const depts = warehouses
        .filter((w: any) => w.name && w.name.includes('ALMACEN -'))
        .map((w: any) => {
          const parts = w.name.split('-');
          return { name: parts.length >= 2 ? parts[1].trim() : w.name };
        });

      if (depts.length > 0) {
        depts.push({ name: "ABARROTES" });
        return depts;
      }
    } catch (e) {
      console.warn("Error cargando departamentos desde ERPNext", e);
    }
    // Fallback original para evitar pantalla vacía
    return [
      { name: "PAN BLANCO" },
      { name: "PAN DULCE" },
      { name: "PANQUELERIA" },
      { name: "REPOSTERIA" },
      { name: "PIZZERIA" },
      { name: "ABARROTES" }
    ];
  }

  /**
   * Obtiene las presentaciones (opciones del campo de Item) por endpoint propio: lo lee cualquier nivel de oficina.
   * @returns {Promise<Array<Object>>} Lista de presentaciones
   */
  async getPresentaciones() {
    return this.#cachedFetch('presentaciones', async () => {
      try {
        // 01-dic: por endpoint, no por `Custom Field` (solo lo leen System Manager / Admin Sucursal: a Guillermo
        // le llegaba vacío y «Unidad de medida» se le llenaba de presentaciones).
        const data = await this._fetch('/api/method/gestion_panaderia.api.inventory_api.presentaciones');
        if (Array.isArray(data?.message)) return data.message.map((name: string) => ({ name }));
      } catch (e) {
        console.warn("Error cargando presentaciones desde ERPNext", e);
        return [];
      }
      // Respuesta OK pero sin options: sin este return la función devolvía
      // undefined → el .map del caller truena y #cachedFetch guarda undefined
      // (refetch en cada llamada).
      return [];
    });
  }

  /**
   * Valida si un grupo de ítem específico es de venta pública.
   * @param {string} itemGroup - El grupo del artículo.
   * @returns {boolean} True si es para venta, False si es consumo interno.
   */
  esProductoParaVenta(itemGroup: string) { return GRUPOS_PARA_VENTA.includes(itemGroup); }

  // ─────────────────────────────────────────────
  // OBTENER ÍTEM COMPLETO PARA EDICIÓN
  // ─────────────────────────────────────────────

  /**
   * Recupera la totalidad de los campos de un ítem. Útil para rellenar formularios de edición.
   * @param {string} itemCode - `item_code` identificador en Frappe.
   * @returns {Promise<Object>} Definición exhaustiva del Item.
   */
  async getItemCompleto(itemCode: string) {
    const fields = [
      "item_code", "item_name", "item_group", "stock_uom", "disabled", "description",
      "custom_código_interno", "custom_tipo_item", "custom_departamento",
      "custom_presentación", "custom_cantidad_por_presentación",
      "custom_precio_de_compra", "custom_impuesto", "custom_precio_por_kg", "custom_precio_final",
      "custom_precio_de_venta", "custom_precio_de_venta_pueblos",
      "custom_precio_de_venta_camioneta", "custom_costo_estimado",
      "custom_costo_provisional",
      "custom_porcentaje_de_ganancia", "custom_ganancia",
      "custom_vendible_b2b",
    ].join('","');

    const data = await this._fetch(
      `/api/resource/Item/${encodeURIComponent(itemCode)}?fields=["${fields}"]`
    );
    return data.data;
  }

  // ── CONSULTAS DE INVENTARIO ─────────────────────────────────────────────

  /**
   * Obtiene stock general de todos los productos en una bodega determinada.
   * Agrega metadata para simplificar vistas consolidadas.
   * @param {string|null} warehouse - Almacén a consultar
   * @param {string|null} itemGroup - Grupo a prefiltrar
   * @returns {Promise<Array<Object>>} Lista de existencias
   */
  async getStock(warehouse: string | null = null, itemGroup: string | null = null) {
    const items = await this.#callMethod("get_items_con_stock", { warehouse, item_group: itemGroup });
    return items.map((item) => ({
      ...item,
      tipo_vista: "con_stock",
      tiene_stock: true,
    }));
  }

  /**
   * Obtiene todos los artículos registrados. Se muestra su estado base 
   * omitiendo cálculos de saldo (útil para administración del catálogo maestro).
   * @param {Object} filtros - Filtros como `itemGroup`, `search`.
   * @returns {Promise<Array<Object>>} Lista cruda de items registrados.
   */
  async getProductosRegistrados(filtros: InventoryFiltros = {}, signal?: AbortSignal) {
    const { itemGroup, search, departamento, tipoItem, warehouse } = filtros;
    let items = await this.#callMethod("get_inventory_view", {
      vista: "registrado", item_group: itemGroup, departamento, search, tipo_item: tipoItem,
      warehouse,  // sin almacén = suma todos (catálogo); con almacén = solo ese (conteo físico)
    }, signal);

    return items.map((item) => {
      const compra = parseFloat(item.custom_precio_de_compra) || 0;
      const tasa = getTasa(item.custom_impuesto);
      const actual = parseFloat(item.actual_qty) || 0;
      return {
        ...item,
        custom_total_presentacion: compra > 0 ? compra * (1 + tasa) : null,
        tipo_vista: "registrado",
        actual_qty: actual,
        stock_total: actual,
        tiene_stock: actual > 0,
      };
    });
  }

  /**
   * Solo retorna ítems cuyo saldo supera el parámetro minStock (>0 por defecto).
   * @param {Object} filtros - `warehouse`, `itemGroup`, `minStock`.
   * @returns {Promise<Array<Object>>} Lista con disponibilidad positiva.
   */
  async getProductosConStock(filtros: InventoryFiltros = {}) {
    const { warehouse, itemGroup, minStock = 0, departamento } = filtros;
    const items = await this.#callMethod("get_items_con_stock", {
      warehouse, item_group: itemGroup, min_stock: minStock, departamento,
    });
    return items.map((item) => ({ ...item, tipo_vista: "con_stock", tiene_stock: true }));
  }

  /**
   * Retorna ítems descontinuados / marcados como `disabled=1`.
   * @param {Object} filtros - Opciones de filtrado (grupo, texto).
   * @returns {Promise<Array<Object>>} Lista de items inactivos.
   */
  async getProductosDeshabilitados(filtros: InventoryFiltros = {}, signal?: AbortSignal) {
    const { itemGroup, search, tipoItem } = filtros;
    let items = await this.#callMethod("get_inventory_view", {
      vista: "deshabilitado", item_group: itemGroup, search, tipo_item: tipoItem,
    }, signal);

    return items.map((item) => {
      const compra = parseFloat(item.custom_precio_de_compra) || 0;
      const tasa = getTasa(item.custom_impuesto);
      return {
        ...item,
        custom_total_presentacion: compra > 0 ? compra * (1 + tasa) : null,
        tipo_vista: "deshabilitado",
        fecha_deshabilitado: item.modified,
        stock_restante: 0,
      };
    });
  }

  /**
   * Consulta ítems cuyo stock está en 0 de forma estricta (o es negativo).
   * @param {Object} filtros - Bodega y Grupo específico.
   * @returns {Promise<Array<Object>>} Lista de productos agotados.
   */
  async getProductosAgotados(filtros: InventoryFiltros = {}) {
    const { warehouse, itemGroup, departamento } = filtros;
    const items = await this.#callMethod("get_items_sin_stock", {
      warehouse, item_group: itemGroup, departamento,
    });
    return items.map((item) => ({ ...item, tipo_vista: "agotado", ultimo_stock: 0, fecha_agotado: "Desconocida" }));
  }

  // ─────────────────────────────────────────────
  // ESCRITURA
  // ─────────────────────────────────────────────

  /**
   * Registra un nuevo Item en el catálogo de Frappe.
   * Mapea todas las variables personalizadas (custom_*).
   * @param {Object} formData - Objeto con valores del formulario NuevoInsumo.
   * @returns {Promise<Object>} Datos creados por el ERP.
   */
  async createItem(formData: ItemForm) {
    const esProductoTerminado = formData.custom_tipo_item === 'PRODUCTO TERMINADO';
    const payload = {
      doctype: "Item",
      item_code: formData.item_code?.trim().toUpperCase(),
      item_name: formData.item_name?.trim(),
      item_group: formData.item_group,
      stock_uom: formData.stock_uom,
      custom_código_interno: formData.custom_código_interno || "",
      custom_departamento: formData.custom_departamento || "",
      // Presentación solo aplica a Materia Prima / Insumo General
      custom_presentación: esProductoTerminado
        ? null
        : (formData.custom_presentación || null),
      custom_cantidad_por_presentación: esProductoTerminado
        ? null
        : (parseFloat(formData.custom_cantidad_por_presentación) || null),
      custom_precio_de_compra: esProductoTerminado ? null : (parseFloat(formData.custom_precio_de_compra) || null),
      custom_tipo_item: formData.custom_tipo_item || "MATERIA PRIMA",
      custom_impuesto: formData.custom_impuesto || "tasa0",
      custom_precio_por_kg: esProductoTerminado ? null : (parseFloat(formData.custom_precio_por_kg) || null),
      custom_precio_final: parseFloat(formData.custom_precio_final) || null,
      custom_precio_de_venta: parseFloat(formData.custom_precio_de_venta) || null,
      custom_precio_de_venta_pueblos: parseFloat(formData.custom_precio_de_venta_pueblos) || null,
      custom_precio_de_venta_camioneta: parseFloat(formData.custom_precio_de_venta_camioneta) || null,
      custom_costo_estimado: esProductoTerminado ? (parseFloat(formData.custom_costo_estimado) || null) : null,
      custom_porcentaje_de_ganancia: parseFloat(formData.custom_porcentaje_de_ganancia) || null,
      custom_ganancia: parseFloat(formData.custom_ganancia) || null,
      custom_vendible_b2b: formData.custom_vendible_b2b ? 1 : 0,
      disabled: formData.disabled ? 1 : 0,
      description: formData.description || "",
      is_stock_item: 1,
      // Asignar automáticamente el Item Tax Template según el impuesto seleccionado
      taxes: buildTaxes(formData.custom_impuesto || 'tasa0'),
    };

    const data = await this._fetch("/api/resource/Item", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return data.data;
  }

  /**
   * Actualiza los datos de un ítem existente en Frappe (Método PUT).
   * @param {string} itemCode - PK original en Frappe.
   * @param {Object} formData - Objetos modificados desde el Front.
   * @returns {Promise<Object>} Datos actualizados.
   */
  async updateItem(itemCode: string, formData: ItemForm) {
    const esProductoTerminado = formData.custom_tipo_item === 'PRODUCTO TERMINADO';
    const payload = {
      item_name: formData.item_name?.trim(),
      item_group: formData.item_group,
      stock_uom: formData.stock_uom,
      custom_código_interno: formData.custom_código_interno || "",
      custom_departamento: formData.custom_departamento || "",
      // Presentación solo aplica a Materia Prima / Insumo General
      custom_presentación: esProductoTerminado
        ? null
        : (formData.custom_presentación || null),
      custom_cantidad_por_presentación: esProductoTerminado
        ? null
        : (parseFloat(formData.custom_cantidad_por_presentación) || null),
      custom_precio_de_compra: esProductoTerminado ? null : (parseFloat(formData.custom_precio_de_compra) || null),
      custom_tipo_item: formData.custom_tipo_item || "MATERIA PRIMA",
      custom_impuesto: formData.custom_impuesto || "tasa0",
      custom_precio_por_kg: esProductoTerminado ? null : (parseFloat(formData.custom_precio_por_kg) || null),
      custom_precio_final: parseFloat(formData.custom_precio_final) || null,
      custom_precio_de_venta: parseFloat(formData.custom_precio_de_venta) || null,
      custom_precio_de_venta_pueblos: parseFloat(formData.custom_precio_de_venta_pueblos) || null,
      custom_precio_de_venta_camioneta: parseFloat(formData.custom_precio_de_venta_camioneta) || null,
      custom_costo_estimado: esProductoTerminado ? (parseFloat(formData.custom_costo_estimado) || null) : null,
      custom_porcentaje_de_ganancia: parseFloat(formData.custom_porcentaje_de_ganancia) || null,
      custom_ganancia: parseFloat(formData.custom_ganancia) || null,
      custom_vendible_b2b: formData.custom_vendible_b2b ? 1 : 0,
      disabled: formData.disabled ? 1 : 0,
      description: formData.description || "",
      // Reasignar el template fiscal si se cambia el impuesto en edición
      taxes: buildTaxes(formData.custom_impuesto || 'tasa0'),
    };

    const data = await this._fetch(
      `/api/resource/Item/${encodeURIComponent(itemCode)}`,
      { method: "PUT", body: JSON.stringify(payload) }
    );
    return data.data;
  }

  // ── ELIMINAR / DESHABILITAR ─────────────────────────────────────────────

  /**
   * Renombra (cambia la PK) de un Item en Frappe usando rename_doc.
   * @param {string} oldCode - `item_code` original.
   * @param {string} newCode - Nuevo `item_code` deseado.
   * @returns {Promise<string>} El nuevo nombre asignado por Frappe.
   */
  async renameItem(oldCode: string, newCode: string) {
    const json = await this._fetch('/api/method/frappe.client.rename_doc', {
      method: 'POST',
      body: JSON.stringify({
        doctype: 'Item',
        old_name: oldCode,
        new_name: newCode.trim().toUpperCase(),
        merge: 0,
      }),
    });
    return json.message;
  }

  /**
   * Elimina un registro base de Frappe (sólo permitido si no tiene historial de movimientos).
   * @param {string} itemCode 
   * @returns {Promise<void>}
   */
  async deleteItem(itemCode: string) {
    // ERPNext rechaza el DELETE si el item tiene transacciones vinculadas
    await this._fetch(
      `/api/resource/Item/${encodeURIComponent(itemCode)}`,
      { method: "DELETE" }
    );
  }

  /**
   * Desactiva lógicamente el producto marcando 'disabled = 1'.
   * @param {string} itemCode 
   * @returns {Promise<Object>}
   */
  async disableItem(itemCode: string) {
    const data = await this._fetch(
      `/api/resource/Item/${encodeURIComponent(itemCode)}`,
      { method: "PUT", body: JSON.stringify({ disabled: 1 }) }
    );
    return data.data;
  }

  /**
   * Reactiva lógicamente el producto marcando 'disabled = 0'.
   * @param {string} itemCode 
   * @returns {Promise<Object>}
   */
  async enableItem(itemCode: string) {
    const data = await this._fetch(
      `/api/resource/Item/${encodeURIComponent(itemCode)}`,
      { method: "PUT", body: JSON.stringify({ disabled: 0 }) }
    );
    return data.data;
  }

  /**
   * Invalida el caché interno. Llamar al hacer logout para que el siguiente
   * usuario no herede datos de almacenes/grupos de la sesión anterior.
   */
  clearCache() {
    this.#cache = {};
  }
}

export const inventory = new FrappeInventoryService();
export default FrappeInventoryService;