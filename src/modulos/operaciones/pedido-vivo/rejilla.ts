// PURO: arma las secciones de la rejilla (como los bloques de la pestaña PRODUCCIÓN) en una pasada O(n).
import { hoyISO } from '../../../compartido/utils/hora';
import type { AvisoTanda, CeldaGuardada, PanPedido, Parte, Presencia, Rejilla } from './frappePedidoVivo';
import { aplicarTanda } from './tandasBolillo';

export interface Seccion<T = PanPedido> { nombre: string; panes: T[] }

/** Agrupa por sección respetando el orden en que llegan (el `orden` del Excel ya viene del servidor). */
export function agruparPorSeccion<T extends Pick<PanPedido, 'seccion'> = PanPedido>(panes: T[]): Seccion<T>[] {
  const porNombre = new Map<string, Seccion<T>>();
  for (const p of panes) {
    const nombre = p.seccion || 'OTROS';
    let s = porNombre.get(nombre);
    if (!s) { s = { nombre, panes: [] }; porNombre.set(nombre, s); }
    s.panes.push(p);
  }
  return [...porNombre.values()];
}

/** Lo tecleado → piezas válidas (enteras 0–9999) o null si no se debe mandar. */
export function piezasDeTexto(texto: string): number | null {
  const t = texto.trim();
  if (t === '') return 0;
  if (!/^\d{1,4}$/.test(t)) return null;
  return Number(t);
}

/** Una celda guardada (mía o de otro, por socket) sobre la rejilla. O(1): solo copia la columna de ese destino. */
export function aplicarCelda(g: Rejilla, c: CeldaGuardada): Rejilla {
  const cambio = (g.piezas[c.destino]?.[c.item_code] ?? 0) !== c.piezas;
  // 16-dic: un pastel del jueves que cambia prende también `pasteles_pendiente` (el servidor igual): sin esto, mandado y
  // corregido, «Mandar corrección» no aparecía hasta recargar. O(panes) por celda guardada, no por tecla.
  const sec = g.partes?.pasteles?.seccion;
  const base = cambio && sec && g.panes.find(p => p.item_code === c.item_code)?.seccion === sec ? marcarParte(g, 'pasteles') : g;
  return {
    ...base, pedido: c.pedido,
    // = `pendiente_envio` del servidor: cualquier cambio de piezas lo prende; solo un envío lo apaga
    pendiente: g.pendiente || cambio,
    piezas: { ...g.piezas, [c.destino]: { ...g.piezas[c.destino], [c.item_code]: c.piezas } },
    // sin `total` = columna ajena: su $ no se ve (el servidor no lo manda), así que tampoco se inventa
    totales: c.total === undefined ? g.totales : { ...g.totales, [c.destino]: c.total },
  };
}

/** PURO (16-dic): «cambió desde el último envío» de una parte (= `<parte>_pendiente` del servidor). Solo un envío lo
 *  apaga (relee). Sin esa parte ese día, igual. */
export function marcarParte(g: Rejilla, parte: Parte): Rejilla {
  const p = g.partes?.[parte];
  if (!p || p.pendiente || !g.partes) return g;
  return { ...g, partes: { ...g.partes, [parte]: { ...p, pendiente: true } } };
}

/** PURO (16-dic): una tanda guardada (por mí o por socket) entra al bolillo y, si cambió, prende `bolillo_pendiente`. */
export function aplicarAvisoTanda(g: Rejilla, a: Pick<AvisoTanda, 'destino' | 'tanda' | 'item_code' | 'piezas'>): Rejilla {
  if (!g.bolillo) return g;
  const antes = g.bolillo.destinos.find(d => d.destino === a.destino)?.tandas.find(t => t.tanda === a.tanda)?.piezas[a.item_code] ?? 0;
  const con = { ...g, bolillo: aplicarTanda(g.bolillo, a) };
  return antes !== a.piezas ? marcarParte(con, 'bolillo') : con;
}

/** CHAROLAS · PIEZAS de un pan (04-dic): 80 de 12 → [6, 8]; 60 de 12 → [5, 0]. Sin charola (1, vacío o 0: pasteles,
 *  gelatinas, pan por pieza) → [null, todas]. MISMA regla que `pedido_api._charolas_y_piezas` (PDF de Telegram). */
export function charolasYPiezas(piezas: number, porCharola?: number | null): [number | null, number] {
  const n = Math.round(piezas || 0);
  if (!porCharola || porCharola <= 1) return [null, n];
  const enteras = Math.floor(n / porCharola);
  return [enteras, Math.round(n - enteras * porCharola)];
}

/** Piezas de un pan sumando TODAS las columnas (lo guardado). O(destinos). */
export function piezasDelPan(g: Pick<Rejilla, 'piezas' | 'destinos'>, item: string): number {
  let s = 0;
  for (const d of g.destinos) s += g.piezas[d]?.[item] || 0;
  return s;
}

export const OLVIDO_MS = 25_000;      // quien no late en 25 s (latido c/10 s) ya se fue

/** Los que siguen aquí, y quién está en cada celda (llave `destino|item`). O(p). */
export function vigentes(presentes: Record<string, Presencia & { visto: number }>, ahora: number) {
  const vivos = Object.values(presentes).filter(p => ahora - p.visto < OLVIDO_MS);
  const porCelda = new Map<string, Presencia[]>();
  for (const p of vivos) if (p.celda) porCelda.set(p.celda, [...(porCelda.get(p.celda) ?? []), p]);
  return { vivos, porCelda };
}

export const COLORES = 6;   // clases pv-c0…pv-c5 en PedidoVivo.css
/** Color fijo por usuario (el mismo en todas las pantallas). ponytail: hash simple, dos pueden coincidir; con ~6 personas basta. */
export function colorDe(usuario: string): number {
  let h = 0;
  for (const ch of usuario) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % COLORES;
}

/** Nombre corto para la etiqueta de la celda: «DIEGO GALVAN MARTINEZ» → «DIEGO G.». */
export function nombreCorto(nombre: string): string {
  const [a, b] = nombre.trim().split(/\s+/);
  return b ? `${a} ${b[0]}.` : a ?? '';
}

/** Espejo de `CIERRE` / `LIMITE_REABIERTO` en pedido_vivo.py (09-dic: 6:45 → 9:00 para la prueba en vivo). */
export const CIERRE_MIN = 9 * 60;
export const HORA_CIERRE = '9:00';
export const HORA_REABIERTO = '9:15';

/** Pedido que se está armando: antes del cierre el de HOY (se captura de noche/madrugada); desde el cierre el de mañana. */
export function diaDelPedido(ahora: Date = new Date()): string {
  const d = new Date(ahora);
  if (d.getHours() * 60 + d.getMinutes() >= CIERRE_MIN) d.setDate(d.getDate() + 1);
  return hoyISO(d);
}

/** Reabierto y sin mandar, quien puede mandar no debe irse: el cron no lo manda hasta HORA_REABIERTO y el panadero
 *  se quedaría con el PDF viejo. */
/** 11-dic: estado de una casilla al guardar. `pendiente` = no llegó por red (o 5xx): se reintenta sola; `error` = el
 *  servidor la rechazó (4xx) o el texto es inválido: se queda en rojo hasta corregirla. */
export type EstadoCelda = 'guardando' | 'error' | 'pendiente';

/** 11-dic (cola de salida): una casilla pendiente por red, como se respalda en la tablet: lo tecleado y lo que valía
 *  en el servidor al teclearlo (`antes`). */
export interface Pendiente { texto: string; antes: number }
export interface Respaldo { celdas: Record<string, Pendiente>; tandas: Record<string, Pendiente> }

/** PURO: qué se respalda en IndexedDB: SOLO las pendientes (ámbar). Sin ninguna → null (se borra el respaldo). O(p). */
export function respaldoDePendientes(
  celdas: { estado: Record<string, EstadoCelda>; texto: Record<string, string>; antes: Record<string, number> },
  tandas: { estado: Record<string, EstadoCelda>; texto: Record<string, string>; antes: Record<string, number> },
): Respaldo | null {
  const tomar = ({ estado, texto, antes }: typeof celdas) => {
    const out: Record<string, Pendiente> = {};
    for (const [k, v] of Object.entries(estado)) {
      if (v === 'pendiente' && texto[k] !== undefined) out[k] = { texto: texto[k], antes: antes[k] ?? 0 };
    }
    return out;
  };
  const r = { celdas: tomar(celdas), tandas: tomar(tandas) };
  return Object.keys(r.celdas).length || Object.keys(r.tandas).length ? r : null;
}

/** PURO: ¿alguien cambió la casilla en el servidor desde que se tecleó? Entonces NO se manda sola: pisaría su cambio. */
export const cambioMientrasTanto = (antes: number | undefined, ahora: number): boolean =>
  antes !== undefined && antes !== ahora;

export function hayQueAvisarAlSalir(g: Pick<Rejilla, 'reabierto' | 'pendiente' | 'puede_enviar'> | null): boolean {
  return !!g && g.reabierto && g.pendiente && g.puede_enviar;
}

type Estado = Pick<Rejilla, 'pedido' | 'cerrado' | 'enviado' | 'enviado_por' | 'enviado_a' | 'pendiente' | 'reabierto' | 'puede_enviar'>;

/** PURO (14-dic): ¿va el botón de mandar? Abierto y con algo que mandar: nunca mandado, o cambió desde el último envío.
 *  Mandado y sin cambios: no (sería un PDF repetido en Telegram). */
export function puedeMandar(g: Estado | null): boolean {
  return !!g && g.puede_enviar && !!g.pedido && !g.cerrado && (!g.enviado || g.pendiente);
}

/** PURO (14-dic): la píldora de estado. Mandado y abierto dice que se sigue corrigiendo hasta las 9. */
export function textoEstado(g: Estado): string {
  const quien = `${g.enviado_a ?? ''} · ${g.enviado_por ?? ''}`;
  if (g.cerrado) return g.enviado ? `Cerrado · mandado ${quien}` : g.reabierto ? 'Cerrado' : `Cerrado (${HORA_CIERRE})`;
  if (g.enviado && g.pendiente) return `Mandado ${quien} · con cambios SIN MANDAR`;
  if (g.enviado) return g.reabierto ? `Reabierto · mandado ${quien}` : `Mandado ${quien} · se corrige hasta las ${HORA_CIERRE}`;
  return g.reabierto ? 'Reabierto · falta Guardar y enviar' : g.pedido ? 'Abierto' : 'Sin capturar';
}

/** PURO (16-dic): los pasteles del jueves se piden el MIÉRCOLES en la mañana, cuando la pantalla todavía enseña el pedido
 *  del miércoles (`diaDelPedido`: antes de las 9 = hoy). Por eso el miércoles también lleva la pestaña, que salta al jueves.
 *  Mediodía local: sin cambio de día por zona horaria. */
export const esMiercoles = (fecha: string) => new Date(`${fecha}T12:00:00`).getDay() === 3;
export function diaSiguiente(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** PURO (16-dic): la píldora de bolillo / pasteles. La hora es la del servidor (`cierre`, del día anterior). */
export function textoParte(p: { abierta: boolean; cierre: string; enviado: boolean; enviado_a: string | null;
  enviado_por: string | null; pendiente: boolean }): string {
  const quien = `${p.enviado_a ?? ''} · ${p.enviado_por ?? ''}`;
  if (!p.abierta) return p.enviado ? `Cerrado · mandado ${quien}` : `Cerrado (${p.cierre})`;
  if (p.enviado && p.pendiente) return `Mandado ${quien} · con cambios SIN MANDAR`;
  if (p.enviado) return `Mandado ${quien} · se corrige hasta las ${p.cierre}`;
  return `Sin mandar · a las ${p.cierre} sale solo`;
}

const PASOS: Record<string, [number, number]> = {
  Enter: [0, 1], ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};
/** Flechas y Enter: [columnas, filas] que se mueve el cursor. null = la tecla no mueve (se teclea normal). */
export function pasoDeTecla(tecla: string): [number, number] | null {
  return PASOS[tecla] ?? null;
}

export const MARGEN_ABAJO = 16;   // px entre el marco y el borde de la ventana
export const ALTO_MINIMO = 320;   // ventana muy chica: mejor que la página se desplace a que la rejilla desaparezca
/** Alto del marco para que su pie (el renglón «Total $», sticky) quede SIEMPRE dentro de la ventana.
 *  `arriba` = dónde empieza el marco medido desde el tope del documento. */
export function altoDelMarco(ventana: number, arriba: number): number {
  return Math.max(ALTO_MINIMO, Math.floor(ventana - arriba - MARGEN_ABAJO));
}
