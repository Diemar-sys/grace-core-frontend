/** PURO: tipos y cuentas de «Recibir pan». La existencia la escribe el servidor (recepcion_api.py). */
export interface RenglonRecibir { item_code: string; producto: string; departamento: string; enviado: number; recibido: number; }
export interface PorRecibir {
  fecha: string; destino: string; sitio: string; abierta: boolean; puede_deshacer: boolean; duplicada?: boolean; renglones: RenglonRecibir[];
  viajes: { name: string; hora: string; quien: string; piezas: number }[];
}
export type Contado = Record<string, string>;

/** Lo que falta por llegar hoy. De más no es negativo: es 0. */
export const falta = (r: RenglonRecibir): number => Math.max(0, r.enviado - r.recibido);

/** Panes que matriz mandó y la tienda no ha recibido (el número del botón). */
export const porContar = (d: PorRecibir | null): number => (d?.abierta ? d.renglones.filter(r => falta(r) > 0).length : 0);

/** Lo contado contra lo que falta. Vacío = todavía no se cuenta (NO es «llegaron 0»). */
export function estado(r: RenglonRecibir, texto = ''): { tono: 'ok' | 'falta' | 'sobra' | ''; texto: string } {
  if (texto === '') return falta(r) === 0 ? { tono: 'ok', texto: 'Completo' } : { tono: '', texto: '' };
  const dif = r.recibido + Number(texto) - r.enviado;
  if (dif === 0) return { tono: 'ok', texto: 'Completo' };
  return dif < 0 ? { tono: 'falta', texto: `Faltan ${-dif}` } : { tono: 'sobra', texto: `${dif} de más` };
}

/** Lo que se manda (solo panes de la lista con piezas), cuántas piezas son y los que vienen de más. */
export function resumen(renglones: RenglonRecibir[], contado: Contado) {
  const llenos = renglones.filter(r => Number(contado[r.item_code]) > 0);
  return {
    enviar: llenos.map(r => ({ item_code: r.item_code, contado: Number(contado[r.item_code]) })),
    piezas: llenos.reduce((s, r) => s + Number(contado[r.item_code]), 0),
    deMas: llenos.filter(r => estado(r, contado[r.item_code]).tono === 'sobra'),
  };
}
