// Pedido en vivo (27-nov, adiós Drive): la rejilla del día y el guardado celda por celda.
// Quién edita qué columna lo decide el SERVIDOR por la sesión; aquí solo se pinta `editables`.
import FrappeBase from '../../../compartido/services/FrappeBase';

const RUTA = '/api/method/gestion_panaderia.api.pedido_vivo';

export interface PanPedido {
  item_code: string; producto: string; seccion: string | null; orden: number | null;
  por_charola?: number;                                                 // CHAROLAS · PIEZAS (04-dic)
}
export interface Rejilla {
  fecha: string; pedido: string | null; cerrado: boolean; editables: string[];
  sitio: string; yo: string;
  enviado: boolean; cerrado_por: string | null; puede_enviar: boolean;   // «Guardar y enviar» (fase 3)
  reabierto: boolean; puede_reabrir: boolean;                           // corregir lo mandado, hasta HORA_REABIERTO (01-dic)
  grupos: Record<string, string[]>; destinos: string[]; panes: PanPedido[];
  etiquetas?: Record<string, string>;                                   // MILA se enseña «MILAGRO» (04-dic)
  piezas: Record<string, Record<string, number>>;
  precios: Record<string, Record<string, number>>;
  totales: Record<string, number>;
}
export interface CeldaGuardada {
  fecha: string; destino: string; item_code: string; piezas: number; total?: number; pedido: string; usuario: string;
}
/** Latido de presencia que llega por socket: `celda` = `destino|item` o vacío (está en la pantalla, en ninguna celda). */
export interface Presencia { fecha: string; usuario: string; nombre: string; celda: string }

/** PDF de las hojas de producción por sucursal (formato del Drive, solo lo pedido). El navegador manda la cookie. */
export const urlHojas = (fecha: string) => `${RUTA}.imprimir?fecha=${encodeURIComponent(fecha)}`;

class FrappePedidoVivoService extends FrappeBase {
  async abrir(fecha: string): Promise<Rejilla> {
    const r = await this._fetch(`${RUTA}.abrir`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  async guardarCelda(fecha: string, destino: string, item_code: string, piezas: number): Promise<CeldaGuardada> {
    const r = await this._fetch(`${RUTA}.guardar_celda`, {
      method: 'POST', body: JSON.stringify({ fecha, destino, item_code, piezas }),
    });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** Cierra el pedido y manda el PDF por Telegram. Si Telegram falla, el servidor lo deja ABIERTO y truena. */
  async guardarYEnviar(fecha: string): Promise<{ cerrado_por: string }> {
    const r = await this._fetch(`${RUTA}.guardar_y_enviar`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** Reabre lo ya mandado para corregirlo. Se vuelve a cerrar con «Guardar y enviar» (PDF «CORREGIDO»). */
  async reabrir(fecha: string): Promise<void> {
    const r = await this._fetch(`${RUTA}.reabrir`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
  }

  /** «Estoy aquí» (cada 10 s y al cambiar de celda). Si falla no pasa nada: el siguiente latido lo repone. */
  async estoy(fecha: string, celda: string): Promise<void> {
    await this._fetch(`${RUTA}.estoy`, { method: 'POST', body: JSON.stringify({ fecha, celda }) });
  }
}

export const pedidoVivoService = new FrappePedidoVivoService();
