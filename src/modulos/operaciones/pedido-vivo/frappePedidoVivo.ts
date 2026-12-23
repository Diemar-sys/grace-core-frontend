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
  // 14-dic: mandar ≠ cerrar. `enviado` = ya salió a Telegram (se sigue corrigiendo hasta las 9); `cerrado` = ya no se mueve;
  // `pendiente` = cambió algo desde el último envío (a las 9 se reenvía solo).
  enviado: boolean; enviado_por: string | null; enviado_a: string | null; pendiente: boolean;
  puede_enviar: boolean;                                                // «Guardar y enviar» (fase 3)
  reabierto: boolean; puede_reabrir: boolean;                           // corregir lo mandado, hasta HORA_REABIERTO (01-dic)
  grupos: Record<string, string[]>; destinos: string[]; panes: PanPedido[];
  etiquetas?: Record<string, string>;                                   // MILA se enseña «MILAGRO» (04-dic)
  piezas: Record<string, Record<string, number>>;
  precios: Record<string, Record<string, number>>;
  totales: Record<string, number>;
  bolillo?: BolilloVivo;                                                // 10-dic: bolillo por tandas
  partes?: { bolillo: EstadoParte | null; pasteles: EstadoParte | null }; // 16-dic: salen aparte y antes
  // 22-dic: lo que cada camioneta REGRESÓ en su última salida (gris en su columna) y el día de esa salida
  regreso?: Record<string, Record<string, number>>;
  regreso_dia?: Record<string, string>;
}
/** 16-dic: bolillo (19:00 del día anterior) y pasteles del jueves (miércoles 20:00) salen APARTE del general, con su
 *  propio estado. `abierta` = se puede capturar AHORA (lo decide el servidor: hora y, en pasteles, que sea miércoles).
 *  `pasteles` es null fuera de jueves. */
export interface EstadoParte {
  abierta: boolean; cierre: string; enviado: boolean; enviado_por: string | null; enviado_a: string | null;
  pendiente: boolean; seccion?: string;
}
export type Parte = 'bolillo' | 'pasteles';
/** 10-dic: una tanda de la plantilla de un destino. `piezas` = lo pedido por pan (solo lo que no es 0). */
export interface TandaVivo {
  tanda: number; tipo: string; segundo: string; horario: string; total: string; piezas: Record<string, number>;
}
export interface BolilloVivo {
  items: { item_code: string; nombre: string; por_charola: number }[];   // BOLILLO 16, TELERA 12, MINI 30, BAGUET 4
  totales: string[];                                                     // HORNEADO, CRECIDO, CRECIDO T, FRIO
  destinos: { destino: string; tandas: TandaVivo[] }[];
}
/** Lo que avisa el servidor al guardar una tanda (`pedido_tanda`): piezas de ESA tanda. */
export interface AvisoTanda { fecha: string; destino: string; tanda: number; item_code: string; piezas: number; usuario: string }
export interface CeldaGuardada {
  fecha: string; destino: string; item_code: string; piezas: number; total?: number; pedido: string; usuario: string;
}
/** Latido de presencia que llega por socket: `celda` = `destino|item` o vacío (está en la pantalla, en ninguna celda). */
export interface Presencia { fecha: string; usuario: string; nombre: string; celda: string }

/** 17-dic: «Producción realizada». Un pan de dulce/repostería/panquelería: lo que DEBEN sacar (Σ pedido de todos los
 *  destinos), lo que salió (`realizadas`, null = sin capturar) y lo ya ENVIADO en la Hoja. Lo decide el servidor. */
export interface PanRealizado {
  item_code: string; producto: string; seccion: string | null; por_charola: number;
  deben: number; realizadas: number | null; enviado: number; capturado_por: string | null; capturado_a: string | null;
  /** 22-dic: Σ lo que las camionetas regresaron en su última salida; `enviado` ya viene neto de eso (por camioneta) */
  regreso_ayer?: number;
  /** 22-dic: eso por camioneta ({ ISMA: 5, MARTIN: 2 }) */
  ayer_por?: Record<string, number>;
  /** de eso, lo que hoy no se le volvió a mandar a su camioneta: sigue en la panadería */
  sin_mandar?: number;
}
export interface HojaRealizado { fecha: string; pedido: string | null; tope: boolean; panes: PanRealizado[]; sitio?: string }
export interface RealizadoGuardado {
  fecha: string; item_code: string; realizadas: number; enviado: number; capturado_por: string; capturado_a: string;
}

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

  /** Bolillo (10-dic): lo pedido de un pan en una tanda, en CHAROLAS (como el Excel). Devuelve la casilla de la
   *  rejilla (la suma de las tandas, con su total $) y `piezas_tanda`. */
  async guardarTanda(fecha: string, destino: string, tanda: number, item_code: string, charolas: string)
    : Promise<CeldaGuardada & { tanda: number; piezas_tanda: number }> {
    const r = await this._fetch(`${RUTA}.guardar_tanda`, {
      method: 'POST', body: JSON.stringify({ fecha, destino, tanda, item_code, charolas }),
    });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** Manda el PDF por Telegram; antes de las 9 NO cierra (ya pasadas, reabierto, sí). Si Telegram falla, truena sin anotar nada. */
  async guardarYEnviar(fecha: string): Promise<{ enviado_por: string }> {
    const r = await this._fetch(`${RUTA}.guardar_y_enviar`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** 16-dic: «Enviar bolillo» / «Enviar pasteles». Se puede volver a mandar (sale CORREGIDO). No cierra nada. */
  async enviarParte(fecha: string, parte: Parte): Promise<void> {
    const r = await this._fetch(`${RUTA}.enviar_parte`, { method: 'POST', body: JSON.stringify({ fecha, parte }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
  }

  /** Reabre lo ya cerrado para corregirlo. Se vuelve a cerrar con «Guardar y enviar» (PDF «CORREGIDO»). */
  async reabrir(fecha: string): Promise<void> {
    const r = await this._fetch(`${RUTA}.reabrir`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
  }

  async abrirRealizado(fecha: string): Promise<HojaRealizado> {
    const r = await this._fetch(`${RUTA}.abrir_realizado`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** Una casilla de «Realizado». El servidor no deja bajarla de lo ya mandado. */
  async guardarRealizado(fecha: string, item_code: string, piezas: number): Promise<RealizadoGuardado> {
    const r = await this._fetch(`${RUTA}.guardar_realizado`, {
      method: 'POST', body: JSON.stringify({ fecha, item_code, piezas }),
    });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** 17-dic: pan del catálogo que todavía no está en la rejilla de ese día (solo los que editan todo). */
  async panesParaAgregar(fecha: string): Promise<PanParaAgregar[]> {
    const r = await this._fetch(`${RUTA}.panes_para_agregar`, { method: 'POST', body: JSON.stringify({ fecha }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
    return r.message;
  }

  /** Mete el pan en 0 a todos los destinos, al final de la sección que se llama como su categoría. */
  async agregarPan(fecha: string, item_code: string): Promise<void> {
    const r = await this._fetch(`${RUTA}.agregar_pan`, { method: 'POST', body: JSON.stringify({ fecha, item_code }) });
    if (!r) throw new Error('Sin conexión con el servidor.');
  }

  /** «Estoy aquí» (cada 10 s y al cambiar de celda). Si falla no pasa nada: el siguiente latido lo repone. */
  async estoy(fecha: string, celda: string): Promise<void> {
    await this._fetch(`${RUTA}.estoy`, { method: 'POST', body: JSON.stringify({ fecha, celda }) });
  }
}

export interface PanParaAgregar { item_code: string; item_name: string; item_group: string }

export const pedidoVivoService = new FrappePedidoVivoService();
