// PURO (17-dic): una fila de «Producción realizada». DIFERENCIA = salió − debían (+ azul, − rojo); QUEDAN = salió −
// lo ya ENVIADO en la Hoja (lo que todavía se puede repartir). Sin captura, todo en null: «no ha salido».
import { charolasYPiezas } from './rejilla';
import type { PanRealizado, RealizadoGuardado } from './frappePedidoVivo';

export interface FilaRealizado { charolas: number | null; piezas: number; diferencia: number | null; quedan: number | null }

export function filaRealizado(p: Pick<PanRealizado, 'deben' | 'realizadas' | 'enviado' | 'por_charola'>): FilaRealizado {
  const [charolas, piezas] = charolasYPiezas(p.deben, p.por_charola);
  if (p.realizadas === null) return { charolas, piezas, diferencia: null, quedan: null };
  return { charolas, piezas, diferencia: p.realizadas - p.deben, quedan: p.realizadas - p.enviado };
}

/** «+5» / «−3» / «0». */
export const conSigno = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** Lo que devolvió el servidor sobre la lista. O(n). */
export function aplicarRealizado(panes: PanRealizado[], g: RealizadoGuardado): PanRealizado[] {
  return panes.map(p => p.item_code === g.item_code
    ? { ...p, realizadas: g.realizadas, enviado: g.enviado, capturado_por: g.capturado_por, capturado_a: g.capturado_a }
    : p);
}

/** Aviso en vivo `hoja_existencia` (la Hoja guardó ENVIADO u otra pantalla capturó realizadas). Sin cambios = la MISMA
 *  lista. O(n). */
export function conAvisoExistencia(panes: PanRealizado[], aviso: { enviado?: Record<string, number>; realizadas?: Record<string, number> }): PanRealizado[] {
  const env = aviso.enviado ?? {}, hechas = aviso.realizadas ?? {};
  let cambio = false;
  const nuevas = panes.map(p => {
    if (!(p.item_code in env) && !(p.item_code in hechas)) return p;
    cambio = true;
    return { ...p, enviado: env[p.item_code] ?? p.enviado, realizadas: hechas[p.item_code] ?? p.realizadas };
  });
  return cambio ? nuevas : panes;
}
