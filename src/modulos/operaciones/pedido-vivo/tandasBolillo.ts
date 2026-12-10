// PURO (10-dic): bolillo por tandas del pedido en vivo — como la pestaña BOLILLO del Excel. Se captura en CHAROLAS,
// se guarda en piezas; la casilla de la rejilla es la suma de las tandas (eso lo hace el servidor).
import type { AvisoTanda, BolilloVivo } from './frappePedidoVivo';

export const llaveTanda = (destino: string, tanda: number, item: string) => `${destino}|${tanda}|${item}`;

/** Casillas `destino|item` de la rejilla que NO se teclean: salen de las tandas. Recibe los destinos y panes del
 *  bloque en texto («P.REAL,DELI» · «3001,3002»): así la pantalla lo memoriza por la plantilla, no por lo pedido.
 *  O(destinos × panes de bolillo). */
export function casillasDeTandas(destinos: string, panes: string): Set<string> {
  const out = new Set<string>();
  const items = panes.split(',').filter(Boolean);
  for (const d of destinos.split(',').filter(Boolean)) for (const i of items) out.add(`${d}|${i}`);
  return out;
}

/** Lo tecleado en charolas → piezas enteras, o null (rojo). ESPEJO de `bolillo.piezas_de_charolas`: «1.5» de 16 = 24;
 *  ½ de telera sí (6), ⅓ de bolillo no; 0–999 charolas; vacío = 0. */
export function piezasDeCharolas(texto: string, porCharola: number): number | null {
  const t = texto.trim();
  if (t === '') return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t) || !porCharola) return null;
  const piezas = Number(t) * porCharola;
  return Math.abs(piezas - Math.round(piezas)) > 1e-6 ? null : Math.round(piezas);
}

/** Piezas → charolas para enseñar: 48 de 16 → «3», 24 → «1.5», 0 → «». */
export function enCharolas(piezas: number, porCharola: number): string {
  if (!piezas) return '';
  if (!porCharola) return String(piezas);
  return String(Math.round(piezas / porCharola * 100) / 100);
}

/** Una tanda guardada (mía o de otro, por socket) sobre el bloque. Copia solo el destino tocado. */
export function aplicarTanda(b: BolilloVivo, a: Pick<AvisoTanda, 'destino' | 'tanda' | 'item_code' | 'piezas'>): BolilloVivo {
  return {
    ...b,
    destinos: b.destinos.map(d => d.destino !== a.destino ? d : {
      ...d,
      tandas: d.tandas.map(t => {
        if (t.tanda !== a.tanda) return t;
        const { [a.item_code]: _, ...resto } = t.piezas;
        return { ...t, piezas: a.piezas ? { ...resto, [a.item_code]: a.piezas } : resto };
      }),
    }),
  };
}

/** Piezas por pan de un destino (su renglón de suma) o de todos, por tipo: HORNEADO… + «G.TOTAL». O(tandas). */
export function totalesPorTipo(b: BolilloVivo): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const k of [...b.totales, 'G.TOTAL']) out[k] = {};
  for (const d of b.destinos) {
    for (const t of d.tandas) {
      for (const [item, pz] of Object.entries(t.piezas)) {
        out['G.TOTAL'][item] = (out['G.TOTAL'][item] ?? 0) + pz;
        if (b.totales.includes(t.total)) out[t.total][item] = (out[t.total][item] ?? 0) + pz;   // O(4)
      }
    }
  }
  return out;
}

/** Suma de un destino por pan (el renglón gris al pie de su bloque). */
export function sumaDestino(tandas: BolilloVivo['destinos'][number]['tandas']): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tandas) for (const [item, pz] of Object.entries(t.piezas)) out[item] = (out[item] ?? 0) + pz;
  return out;
}

/** «HORNEADO · 07:00», «TABLA · CRECIDO 09:00», «—» si no trae nada. */
export function etiquetaTanda(t: { tipo: string; segundo: string; horario: string }): string {
  const resto = [t.segundo, t.horario].filter(Boolean).join(' ');
  return [t.tipo, resto].filter(Boolean).join(' · ') || '—';
}
