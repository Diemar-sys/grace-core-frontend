// Lógica PURA de la Hoja del día. Lo tecleado son cadenas (lección del 04-sep):
// se convierten aquí, no en el input.
import type { DestinoDia, Existencia, Hoja, RenglonHoja } from '../services/frappeHoja';
import { cantidad } from './cierreRuta';

export { cantidad };

const centavos = (n: number) => Math.round(Number((n * 100).toPrecision(12))) / 100;

export interface Bloque { categoria: string; renglones: RenglonHoja[]; subtotal: number }

/** O(n): el servidor ya ordena por departamento → categoría; aquí solo se corta. */
export function bloquesDeHoja(renglones: RenglonHoja[]): Bloque[] {
  const bloques: Bloque[] = [];
  for (const r of renglones) {
    let b = bloques[bloques.length - 1];
    if (!b || b.categoria !== r.categoria) bloques.push(b = { categoria: r.categoria, renglones: [], subtotal: 0 });
    b.renglones.push(r);
    b.subtotal = centavos(b.subtotal + r.importe);
  }
  return bloques;
}

/**
 * Acomodo de la hoja en 4 columnas, dictado por Diemar el 23-sep (como el Excel).
 * Nombres = el Item Group del catálogo. Es acomodo de pantalla, no regla de negocio.
 */
export const COLUMNAS_HOJA: string[][] = [
  ['PAN MANTECA', 'PAN POLVORON', 'PAN DONAS Y FRITAS', 'PAN DANES', 'PAN CONCHA'],
  ['PAN FEITE', 'PAN OTROS', 'PAN SURTIDO', 'PIZZERIA', 'PAN RELLENO'],
  ['GALLETAS', 'GELATINAS Y FLANES', 'POSTRES', 'PAN POSTRE', 'PAN TEMPORADA ROSCA DE REYES'],
  ['PASTELES', 'PAN BLANCO', 'PAN TEMPORADA MUERTO'],
];

/** Lo que la camioneta casi nunca lleva (Diemar 23-sep). */
export const FUERA_DE_CAMIONETA = new Set(['PIZZERIA']);

const seMovio = (b: Pick<Bloque, 'renglones'>) => b.renglones.some(r => r.pedido > 0 || r.enviado > 0);

/**
 * Reparte los bloques en las columnas de COLUMNAS_HOJA. O(n) con un Map. Una
 * categoría que no está en el acomodo (nueva en el catálogo) va al final de la
 * última columna: nunca se esconde, o se cobraría en 0 sin que nadie la vea.
 * En camioneta se quita FUERA_DE_CAMIONETA, salvo que ese día sí se haya pedido
 * o enviado algo de ahí: esconderlo lo cobraría en 0.
 */
export function columnasDeHoja<T extends Pick<Bloque, 'categoria' | 'renglones'>>(bloques: T[], camioneta = false): T[][] {
  const visibles = camioneta ? bloques.filter(b => !FUERA_DE_CAMIONETA.has(b.categoria) || seMovio(b)) : bloques;
  const porCategoria = new Map(visibles.map(b => [b.categoria, b]));
  const columnas = COLUMNAS_HOJA.map(cats => cats.flatMap(c => {
    const b = porCategoria.get(c);
    if (!b) return [];
    porCategoria.delete(c);
    return [b];
  }));
  columnas[columnas.length - 1].push(...porCategoria.values());
  return columnas;
}

const enviadoDe = (r: RenglonHoja, captura: Record<string, string>) =>
  r.item_code in captura ? cantidad(captura[r.item_code]) : r.enviado;

export function totalCapturado(renglones: RenglonHoja[], captura: Record<string, string>): number {
  return centavos(renglones.reduce((s, r) => s + enviadoDe(r, captura) * r.precio, 0));
}

/** 15-oct: lo que se le cobraría a un cliente con descuento (DELI 40%, ZAKIA 20%) sobre lo
 *  TECLEADO, para el aviso de «Cobrar». Solo vista previa: la factura la arma el servidor
 *  con la misma regla (`hoja_calculo.armar_factura`): total × %, a centavos. */
export function conDescuento(total: number, pct: number) {
  const descuento = centavos(total * pct);
  return { descuento, seDebe: centavos(total - descuento) };
}

export interface FilaTicket { producto: string; piezas: number; precio: number; importe: number }

/** 14-oct: lo que se LLEVA el destino (ENVIADO guardado × $ del servidor), para el ticket
 *  que se firma al salir (23-oct: cualquier destino, no solo camioneta). Lo tecleado sin
 *  guardar no cuenta: el ticket dice lo mismo que se va a cobrar. Subtotal = redondear la
 *  suma (como `totalCapturado`); con descuento (DELI/ZAKIA) la misma regla que el aviso de
 *  «Cobrar» (`conDescuento`). O(n). */
export function ticketDeHoja(renglones: RenglonHoja[], pctDescuento = 0) {
  const llevados = renglones.filter(r => r.enviado > 0);
  const filas: FilaTicket[] = llevados.map(r => ({
    producto: r.producto, piezas: r.enviado, precio: r.precio, importe: centavos(r.enviado * r.precio),
  }));
  const subtotal = totalCapturado(llevados, {});
  const { descuento, seDebe } = conDescuento(subtotal, pctDescuento);
  return { filas, piezas: llevados.reduce((s, r) => s + r.enviado, 0), subtotal, descuento_pct: pctDescuento, descuento, total: seDebe };
}

/** Lo tecleado en MERMA que difiere de lo guardado (camioneta ya liquidada, 23-sep). */
export function cambiosMerma(renglones: RenglonHoja[], captura: Record<string, string>) {
  return renglones
    .filter(r => r.item_code in captura && cantidad(captura[r.item_code]) !== r.merma)
    .map(r => ({ item_code: r.item_code, merma: cantidad(captura[r.item_code]) }));
}

/** 22-dic: «vie» de «2026-12-18» — el día de la última salida de la camioneta (gris del Pedido en vivo) (al mediodía: sin brinco de zona). */
export const diaCorto = (iso: string) => ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][new Date(`${iso}T12:00:00`).getDay()];

export function cambiosEnviado(renglones: RenglonHoja[], captura: Record<string, string>) {
  return renglones
    .filter(r => r.item_code in captura && cantidad(captura[r.item_code]) !== r.enviado)
    .map(r => ({ item_code: r.item_code, enviado: cantidad(captura[r.item_code]) }));
}

/**
 * Camioneta, paso 3 (12-oct): Héctor corrige ENVIADO y MERMA con un solo «Guardar». Un renglón
 * por pan cambiado, con solo los campos que cambió: el que no va, el servidor lo deja como estaba.
 */
export function cambiosPaso3(renglones: RenglonHoja[], enviado: Record<string, string>, merma: Record<string, string>) {
  const porItem = new Map<string, { item_code: string; enviado?: number; merma?: number }>();
  for (const c of cambiosEnviado(renglones, enviado)) porItem.set(c.item_code, c);
  for (const c of cambiosMerma(renglones, merma)) porItem.set(c.item_code, { ...porItem.get(c.item_code), ...c });
  return [...porItem.values()];
}

/**
 * Lo tecleado sin guardar (25-sep): fecha → destino → campo → item_code → texto.
 * Vive en IndexedDB (`useBorradorLocal`): cambiar de destino o recargar ya no lo tira,
 * y «Guardar» queda para el final de la ronda. Solo cantidades, nunca precio.
 */
export type CampoHoja = 'enviado' | 'merma';
export type BorradorHoja = Record<string, Record<string, Partial<Record<CampoHoja, Record<string, string>>>>>;

export function conTecleado(b: BorradorHoja, fecha: string, destino: string, campo: CampoHoja, item: string, valor: string): BorradorHoja {
  const d = b[fecha]?.[destino] ?? {};
  return { ...b, [fecha]: { ...b[fecha], [destino]: { ...d, [campo]: { ...d[campo], [item]: valor } } } };
}

/** Quita esos campos del destino y poda lo que queda vacío. Sin nada que quitar, devuelve el MISMO objeto. */
export function sinTecleado(b: BorradorHoja, fecha: string, destino: string, campos: CampoHoja[]): BorradorHoja {
  const d = b[fecha]?.[destino];
  if (!d || !campos.some(c => c in d)) return b;
  const resto = { ...d };
  for (const c of campos) delete resto[c];
  const dia = { ...b[fecha] };
  if (Object.keys(resto).length) dia[destino] = resto; else delete dia[destino];
  const nuevo = { ...b };
  if (Object.keys(dia).length) nuevo[fecha] = dia; else delete nuevo[fecha];
  return nuevo;
}

const SE_CAPTURA = new Set<DestinoDia['estado']>(['sin_capturar', 'sin_confirmar']);

/**
 * Lo que manda «Guardar todo» (25-sep): el ENVIADO tecleado de cada destino que todavía
 * se captura. Los que ya salieron o se cobraron van en `fijos` (el servidor los rechazaría
 * y tumbaría la ronda entera). Un destino que no está en la lista no va a ningún lado:
 * sin saber su estado no se manda, pero tampoco se tira. O(n) con un Map.
 */
export function rondaPorGuardar(dia: BorradorHoja[string] | undefined, destinos: DestinoDia[]) {
  const estado = new Map(destinos.map(d => [d.destino, d.estado]));
  const capturas: Record<string, { item_code: string; enviado: number }[]> = {};
  const fijos: string[] = [];
  for (const [destino, t] of Object.entries(dia ?? {})) {
    const e = estado.get(destino);
    if (!t.enviado || !e) continue;
    if (e === 'regreso') continue; // 12-oct: su ENVIADO se guarda en el paso 3, no aquí; no se tira
    if (!SE_CAPTURA.has(e)) { fijos.push(destino); continue; }
    capturas[destino] = Object.entries(t.enviado).map(([item_code, v]) => ({ item_code, enviado: cantidad(v) }));
  }
  return { capturas, fijos };
}

const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * La semana (lunes a domingo) que contiene `iso`, más `mover` semanas. Fechas locales:
 * `toISOString()` es UTC y en México adelanta el día después de las 18:00 (ver hoyISO).
 */
export function semanaDe(iso: string, mover = 0): { desde: string; hasta: string } {
  const [a, m, d] = iso.split('-').map(Number);
  const dia = new Date(a, m - 1, d + 7 * mover);
  const lunes = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate() - ((dia.getDay() + 6) % 7));
  const domingo = new Date(lunes.getFullYear(), lunes.getMonth(), lunes.getDate() + 6);
  return { desde: isoLocal(lunes), hasta: isoLocal(domingo) };
}

/** Color de ENVIADO contra PEDIDO (08-oct): ámbar si se mandó menos, verde si cuadra, azul si
 *  de más. Sin pedido y sin envío no hay nada que comparar (null). Pedido > 0 y nada enviado
 *  es «falta»: al arrancar el día todo lo pedido sale en ámbar y se va poniendo verde. */
export type EstadoEnviado = 'falta' | 'exacto' | 'demas';
export function estadoEnviado(pedido: number, enviado: number): EstadoEnviado | null {
  if (!pedido && !enviado) return null;
  if (enviado < pedido) return 'falta';
  return enviado === pedido ? 'exacto' : 'demas';
}

/** Orden dictado por Diemar (08-oct); un departamento fuera de la lista (PIZZERIA…) va al final. */
export const ORDEN_DEPARTAMENTOS = ['PAN DULCE', 'PAN BLANCO', 'REPOSTERIA', 'PANQUELERIA'];

export interface TotalDepartamento { departamento: string; pedido: number; enviado: number; importe: number }

/** Piezas pedidas/enviadas e importe por departamento, con lo TECLEADO (sin guardar), igual que
 *  `totalCapturado`. Una pasada con Map, O(n). El total final NO se suma de aquí: lo da
 *  `totalCapturado` (redondear la suma, no sumar redondeados). */
export function totalesPorDepartamento(renglones: RenglonHoja[], captura: Record<string, string>): TotalDepartamento[] {
  const porDepto = new Map<string, TotalDepartamento & { bruto: number }>();
  for (const r of renglones) {
    const enviado = enviadoDe(r, captura);
    if (!r.pedido && !enviado) continue;
    const t = porDepto.get(r.departamento)
      ?? { departamento: r.departamento, pedido: 0, enviado: 0, importe: 0, bruto: 0 };
    t.pedido += r.pedido;
    t.enviado += enviado;
    t.bruto += enviado * r.precio;
    porDepto.set(r.departamento, t);
  }
  const lugar = (d: string) => (ORDEN_DEPARTAMENTOS.includes(d) ? ORDEN_DEPARTAMENTOS.indexOf(d) : ORDEN_DEPARTAMENTOS.length);
  return [...porDepto.values()]
    .sort((a, b) => lugar(a.departamento) - lugar(b.departamento) || a.departamento.localeCompare(b.departamento))
    .map(({ bruto, ...t }) => ({ ...t, importe: centavos(bruto) }));
}

/** Lo que trae `pedido_celda` por socket (pedido en vivo) y le importa a la Hoja. */
export interface CeldaPedidoVivo { clave_destino?: string; item_code: string; piezas: number }

/** 11-dic: una celda del pedido en vivo sobre la Hoja abierta: copia SOLO `pedido` de ese pan (ENVIADO,
 *  merma y totales no dependen de él). Otro destino → la misma hoja. Un pan que la Hoja no trae → null:
 *  que se relea completa. O(n) sobre los panes del destino. */
export function conPedidoVivo(hoja: Hoja, celda: CeldaPedidoVivo): Hoja | null {
  if (!hoja.clave_destino || celda.clave_destino !== hoja.clave_destino) return hoja;
  const i = hoja.renglones.findIndex(r => r.item_code === celda.item_code);
  if (i < 0) return null;
  const renglones = hoja.renglones.slice();
  renglones[i] = { ...renglones[i], pedido: celda.piezas };
  return { ...hoja, renglones };
}

/** 29-oct: de una hoja releída copia SOLO lo que el destino anotó (LLEGÓ); ENVIADO, merma y
 *  totales se quedan como estaban en pantalla. O(n) con un Map por item_code. */
export function conLlegadas(actual: Hoja, fresca: Hoja): Hoja {
  const porItem = new Map(fresca.renglones.map(r => [r.item_code, r]));
  return {
    ...actual,
    renglones: actual.renglones.map(r => {
      const f = porItem.get(r.item_code);
      return f ? { ...r, llego: f.llego, llego_supuesto: f.llego_supuesto } : r;
    }),
  };
}

/** 05-nov (Diemar): «Ajustar a lo que llegó» — los panes cuyo LLEGÓ (lo que el destino ANOTÓ en
 *  Mi cuenta) no es el ENVIADO de la pantalla (tecleado o guardado). Fuera: lo supuesto (no lo
 *  anotó), lo que no anotó (null) y el bolillo (su ENVIADO sale de las tandas). Solo llena las
 *  casillas: se cobra hasta que alguien guarda. O(n). */
export function ajustesALoQueLlego(renglones: RenglonHoja[], captura: Record<string, string>) {
  const ajustes: { item_code: string; llego: number }[] = [];
  for (const r of renglones) {
    if (r.llego == null || r.llego_supuesto || r.de_bolillo) continue;
    const enviado = r.item_code in captura ? cantidad(captura[r.item_code]) : r.enviado;
    if (r.llego !== enviado) ajustes.push({ item_code: r.item_code, llego: r.llego });
  }
  return ajustes;
}


/** 17-dic: aviso en vivo (`hoja_existencia`): alguien guardó ENVIADO o capturó realizadas. Trae los números nuevos por
 *  pan; solo se aplican los panes que esta hoja ya trae con tope. O(cambios); sin cambios devuelve la MISMA hoja. */
export interface AvisoExistencia { fecha: string; enviado?: Record<string, number>; realizadas?: Record<string, number> }
export function conExistencia(hoja: Hoja, aviso: AvisoExistencia): Hoja {
  const actual = hoja.existencia;
  if (!actual) return hoja;
  let nueva: Record<string, Existencia> | null = null;
  const poner = (item: string, cambio: Partial<Existencia>) => {
    if (!actual[item]) return;
    nueva ??= { ...actual };
    nueva[item] = { ...nueva[item], ...cambio };
  };
  for (const [item, n] of Object.entries(aviso.enviado ?? {})) poner(item, { enviado: n });
  for (const [item, n] of Object.entries(aviso.realizadas ?? {})) poner(item, { realizadas: n });
  return nueva ? { ...hoja, existencia: nueva } : hoja;
}

/**
 * 22-dic: lo tecleado SIN guardar en las OTRAS camionetas/destinos de la ronda, por pan, menos lo que ya tenían
 * guardado (neto de lo que regresó ayer). Ex:N lo resta: tecleaste 4 en ISMA y al pasar a MARTIN ya no dice que hay 4.
 * ponytail: el guardado por destino viene de la última carga de la hoja; el socket solo mueve el total. Si OTRA
 * persona guarda un destino que tú también tienes tecleado, el número se desfasa hasta recargar (el tope del servidor manda).
 */
export function tecleadoEnOtros(capturas: Record<string, { item_code: string; enviado: number }[]>, actual: string,
                                existencia: Record<string, Existencia> | undefined): Record<string, number> {
  const extra: Record<string, number> = {};
  if (!existencia) return extra;
  for (const [destino, filas] of Object.entries(capturas)) {
    if (destino === actual) continue;
    for (const { item_code, enviado } of filas) {
      const ex = existencia[item_code];
      if (!ex) continue;
      const [e, b] = ex.destinos?.[destino] ?? [0, 0];
      extra[item_code] = (extra[item_code] ?? 0) + Math.max(0, enviado - b) - Math.max(0, e - b);
    }
  }
  return extra;
}

/** 17-dic: cuántas piezas de ese pan quedan por repartir si ESTE destino se lleva `enviadoActual` (lo tecleado).
 *  Lo enviado de los demás = total − lo guardado aquí. null = pan sin tope; 'sin' = todavía no se captura lo realizado. */
export function quedanDe(ex: Existencia | undefined, guardadoAqui: number, enviadoActual: number): number | 'sin' | null {
  if (!ex) return null;
  if (ex.realizadas === null) return 'sin';
  return ex.realizadas - (ex.enviado - guardadoAqui) - enviadoActual;
}
