// /pedido-vivo — Pedido en vivo (27-nov, adiós Drive). La pestaña PRODUCCIÓN con una columna por destino.
// Cada celda se guarda sola al salir de ella (o con Enter, que baja a la siguiente). Precio, totales y quién edita
// qué columna los manda el SERVIDOR; aquí solo se pintan. Fase 2 (30-nov): lo que guardan los demás llega por socket
// (`realtime.ts`) y la presencia es un latido c/10 s: quién está y en qué celda. Al reconectar se relee todo.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../../../app/Layout';
import ConfirmModal from '../../../compartido/components/modals/ConfirmModal';
import useConfirmModal from '../../../compartido/hooks/useConfirmModal';
import { fechaCorta } from '../../../compartido/utils/hora';
import { diaCorto } from '../../../compartido/utils/hojaDia';
import { pesos } from '../../../compartido/utils/formato';
import { pedidoVivoService, urlHojas, type AvisoTanda, type CeldaGuardada, type PanPedido, type Parte, type Presencia, type Rejilla } from './frappePedidoVivo';
import BolilloVivo from './BolilloVivo';
import AgregarPanVivo from './AgregarPanVivo';
import { casillasDeTandas, llaveTanda, piezasDeCharolas } from './tandasBolillo';
import useAvisoSinGuardar from '../hoja/useAvisoSinGuardar';
import useBorradorLocal from '../../../compartido/hooks/useBorradorLocal';
import { type EstadoCelda, type Respaldo, aplicarAvisoTanda, diaSiguiente, esMiercoles, cambioMientrasTanto, respaldoDePendientes, agruparPorSeccion, altoDelMarco, aplicarCelda, charolasYPiezas, diaDelPedido, HORA_CIERRE, HORA_REABIERTO, hayQueAvisarAlSalir, pasoDeTecla, puedeMandar, textoEstado, textoParte, colorDe, nombreCorto, piezasDeTexto, piezasDelPan, vigentes } from './rejilla';
import { escucharRealtime } from './realtime';
import { esFallaTransitoria } from '../../../compartido/utils/errorFrappe';
import '../../../compartido/styles/global.css';
import './PedidoVivo.css';

const llave = (destino: string, item: string) => `${destino}|${item}`;
const AVISO_REABIERTO = `El pedido está REABIERTO y no se ha mandado. Si sales, a las ${HORA_REABIERTO} se manda solo con lo que tenga.`
  + '\n\n¿Salir de todos modos?';
const idCelda = (col: number, fila: number) => `pv-${col}-${fila}`;
const LATIDO_MS = 10_000;
// 11-dic: una celda que no llegó por RED (o 5xx) queda «pendiente» (ámbar) y se reintenta sola c/5 s y al volver el
// socket; un 4xx (cerrado, cobrado) sigue en rojo. ponytail: en memoria: cerrar la pantalla la pierde (por eso avisa).
const REINTENTO_MS = 5_000;
// 22-dic: misma identidad cuando el servidor no manda gris (no rompe el memo de Fila)
const SIN_REGRESO: NonNullable<Rejilla['regreso']> = {};
const SIN_DIA: NonNullable<Rejilla['regreso_dia']> = {};
const AVISO_PENDIENTES = 'Hay celdas SIN GUARDAR por falta de conexión (en ámbar). Si sales ahora, NO llegan al pedido.\n\n¿Salir de todos modos?';
const callar = () => { /* la presencia es de cortesía: si un latido falla, el siguiente lo repone */ };
const NOMBRE_PARTE: Record<Parte, string> = { bolillo: 'bolillo', pasteles: 'pasteles' };

interface Acciones {
  teclear: (k: string, valor: string) => void;
  entrar: (k: string) => void;
  salir: (destino: string, item: string) => void;
  mover: (e: KeyboardEvent<HTMLInputElement>, col: number, fila: number) => void;
}
interface FilaProps {
  pan: PanPedido; fila: number; destinos: string[]; editables: Set<string>; cerrado: boolean; precio: number;
  piezas: Rejilla['piezas']; texto: Record<string, string>; estado: Record<string, EstadoCelda>;
  porCelda: Map<string, Presencia[]>; acciones: MutableRefObject<Acciones>;
  deTandas: Set<string>;                                               // 10-dic: bolillo = suma de tandas, no se teclea
  regreso: NonNullable<Rejilla['regreso']>; regresoDia: NonNullable<Rejilla['regreso_dia']>;   // 22-dic: gris de la camioneta
}

/** Una fila de la rejilla. 30-nov (Diemar: «lo siento muy lento»): 227 panes × 13 destinos; sin esto una tecla
 *  repintaba las 227 filas. Las maps llegan enteras pero solo se comparan SUS 13 celdas → una tecla repinta 1 fila.
 *  Las acciones van por ref (siempre las últimas, misma identidad) para no romper la comparación. */
const Fila = memo(function Fila({ pan, fila, destinos, editables, cerrado, precio, piezas, texto, estado, porCelda, acciones, deTandas, regreso, regresoDia }: FilaProps) {
  return (
    <tr>
      <td className="pv-fija pv-clave">{pan.item_code}</td>
      <td className="pv-fija pv-producto">{pan.producto}</td>
      <td className="pv-precio">{pesos(precio)}</td>
      {destinos.map((d, col) => {
        const k = llave(d, pan.item_code);
        const valor = texto[k] ?? String(piezas[d]?.[pan.item_code] || '');
        const otros = porCelda.get(k);
        const marca = otros ? ` pv-otro pv-c${colorDe(otros[0].usuario)}` : '';
        const titulo = otros?.map(o => o.nombre).join(', ');
        const etiqueta = otros && (
          <span className="pv-etiqueta">{nombreCorto(otros[0].nombre)}{otros.length > 1 ? ` +${otros.length - 1}` : ''}</span>
        );
        // 22-dic (Diemar: «sustituir el valor en gris, no arriba»): lo que la camioneta REGRESÓ en su última salida ocupa
        // la casilla VACÍA en gris (placeholder); al teclear, lo tecleado la sustituye. Aviso: no se guarda ni se suma.
        // Héctor decide al mandar (ENVIADO) si sale todo o no.
        const b = regreso[d]?.[pan.item_code];
        const avisoRegreso = b ? `Regresó ${regresoDia[d] ? `el ${diaCorto(regresoDia[d])}` : 'en su última salida'}: ${b}` : undefined;
        const gris = b && !valor ? <span className="pv-regreso">{b}</span> : valor;
        if (deTandas.has(k)) {
          return <td key={d} data-celda={k} data-col={d} className={'pv-ajena pv-de-tandas' + marca} title="Se captura en «Bolillo», por tandas">{etiqueta}{gris}</td>;
        }
        if (!editables.has(d) || cerrado) {
          return <td key={d} data-celda={k} data-col={d} className={'pv-ajena' + marca} title={titulo ?? avisoRegreso}>{etiqueta}{gris}</td>;
        }
        return (
          <td key={d} data-celda={k} data-col={d} className={'pv-celda ' + (estado[k] ?? '') + marca} title={titulo ?? avisoRegreso}>
            {etiqueta}
            <input
              id={idCelda(col, fila)} inputMode="numeric" value={valor} placeholder={b ? String(b) : undefined}
              aria-label={`${pan.producto} ${d}`}
              onChange={e => acciones.current.teclear(k, e.target.value)}
              onFocus={() => acciones.current.entrar(k)}
              onBlur={() => acciones.current.salir(d, pan.item_code)}
              onKeyDown={e => acciones.current.mover(e, col, fila)}
            />
          </td>
        );
      })}
      {(() => {
        const [charolas, sueltas] = charolasYPiezas(piezasDelPan({ piezas, destinos }, pan.item_code), pan.por_charola);
        return <><td className="pv-cp">{charolas || ''}</td><td className="pv-cp">{sueltas || ''}</td></>;
      })()}
    </tr>
  );
}, (a, b) => {
  if (a.pan !== b.pan || a.fila !== b.fila || a.destinos !== b.destinos || a.editables !== b.editables
    || a.cerrado !== b.cerrado || a.precio !== b.precio || a.deTandas !== b.deTandas) return false;
  // 22-dic: `regreso` no se compara: solo cambia al releer (`abrir`), y releer trae `pan` nuevos → la fila ya se repinta
  // O(13) por fila: más barato que repintarla
  return a.destinos.every(d => {
    const k = llave(d, a.pan.item_code);
    return a.piezas[d]?.[a.pan.item_code] === b.piezas[d]?.[b.pan.item_code] && a.texto[k] === b.texto[k]
      && a.estado[k] === b.estado[k] && a.porCelda.get(k) === b.porCelda.get(k);
  });
});

export default function PedidoVivo() {
  const [fecha, setFecha] = useState(() => diaDelPedido());
  const [rejilla, setRejilla] = useState<Rejilla | null>(null);
  const [error, setError] = useState('');
  const [texto, setTexto] = useState<Record<string, string>>({});      // lo tecleado sin guardar
  const [estado, setEstado] = useState<Record<string, EstadoCelda>>({});
  const [presentes, setPresentes] = useState<Record<string, Presencia & { visto: number }>>({});
  const [ahora, setAhora] = useState(Date.now);
  const [enVivo, setEnVivo] = useState(false);
  const [colPrecio, setColPrecio] = useState('');                       // de qué columna es el $ que se enseña
  const [colViva, setColViva] = useState('');                           // columna donde está el cursor: se pinta entera
  const foco = useRef('');                                             // celda donde estoy (`destino|item`)
  // 10-dic: la pestaña BOLILLO; 16-dic: PASTELES (solo un jueves: los que se piden el miércoles)
  const [vista, setVista] = useState<'pedido' | Parte>('pedido');
  const [textoBol, setTextoBol] = useState<Record<string, string>>({}); // charolas tecleadas sin guardar (`destino|tanda|item`)
  const [estadoBol, setEstadoBol] = useState<Record<string, EstadoCelda>>({});
  // 11-dic (cola de salida): lo que valía la casilla en el servidor cuando se tecleó lo que quedó pendiente
  const [base, setBase] = useState<Record<string, number>>({});
  const [baseBol, setBaseBol] = useState<Record<string, number>>({});

  const cargar = useCallback(async () => {
    setError('');
    try {
      setRejilla(await pedidoVivoService.abrir(fecha));
      setTexto({}); setEstado({}); setTextoBol({}); setEstadoBol({}); setBase({}); setBaseBol({});
    } catch (e) { setRejilla(null); setError((e as Error).message); }
  }, [fecha]);
  useEffect(() => { cargar(); }, [cargar]);

  // socket: celdas de los demás y presencia. Depende de strings, no del objeto: cada celda guardada NO reconecta.
  const sitio = rejilla?.sitio, yo = rejilla?.yo, dia = rejilla?.fecha;
  useEffect(() => {
    if (!sitio || !dia) return;
    setPresentes({});
    return escucharRealtime(sitio, {
      alEvento: (evento, datos) => {
        // 22-dic: una camioneta liquidó (o Héctor corrigió) lo que regresó de una salida ANTERIOR a este pedido → relee el gris
        if (evento === 'pedido_regreso') {
          const salida = (datos as { salida?: string })?.salida;
          if (salida && salida < dia) pedidoVivoService.abrir(dia).then(setRejilla, e => setError((e as Error).message));
          return;
        }
        const d = datos as { fecha?: string };
        if (d?.fecha !== dia) return;                                  // otro día abierto en otra pantalla
        if (evento === 'pedido_celda') setRejilla(g => g && aplicarCelda(g, datos as CeldaGuardada));
        if (evento === 'pedido_tanda') setRejilla(g => g && aplicarAvisoTanda(g, datos as AvisoTanda));
        // mandado, cerrado, reabierto o pan agregado: relee (quién, a qué hora, si se cierra o no lo decide el servidor)
        if (evento === 'pedido_mandado' || evento === 'pedido_cerrado' || evento === 'pedido_reabierto' || evento === 'pedido_parte' || evento === 'pedido_pan') {
          pedidoVivoService.abrir(dia).then(setRejilla, e => setError((e as Error).message));
        }
        if (evento === 'pedido_presencia') {
          const p = datos as Presencia;
          if (p.usuario !== yo) setPresentes(s => ({ ...s, [p.usuario]: { ...p, visto: Date.now() } }));
        }
      },
      alConectar: reconexion => {
        setEnVivo(true);
        pedidoVivoService.estoy(dia, foco.current).catch(callar);
        if (reconexion) reintentar.current();                          // 11-dic: lo pendiente por red, ya
        if (reconexion) {                                              // hubo hueco: relee, sin tirar lo tecleado
          pedidoVivoService.abrir(dia).then(setRejilla, e => setError((e as Error).message));
        }
      },
      alCaer: () => setEnVivo(false),
    });
  }, [sitio, yo, dia]);

  // latido c/10 s y reloj para olvidar a quien se fue
  useEffect(() => {
    if (!dia) return;
    const latido = setInterval(() => pedidoVivoService.estoy(dia, foco.current).catch(callar), LATIDO_MS);
    const reloj = setInterval(() => setAhora(Date.now()), 5_000);
    return () => { clearInterval(latido); clearInterval(reloj); };
  }, [dia]);

  // reabierto sin mandar: cerrar/recargar → cuadro del navegador (su texto); menú y «Salir» → confirm con el nuestro
  // 11-dic: celdas pendientes por red: reintento c/5 s mientras haya; el socket al reconectar también lo dispara
  const sinRed = Object.values(estado).filter(v => v === 'pendiente').length
    + Object.values(estadoBol).filter(v => v === 'pendiente').length;
  // Cola de salida (11-dic): UNA tras otra (no se forman en el candado del pedido). Si alguien cambió la casilla en
  // el servidor desde que se tecleó, NO se manda: rojo y aviso (mandarla pisaría su cambio).
  const enCurso = useRef(false);
  const cambio = (destino: string, item: string, ahora: number) => {
    const pan = rejilla?.panes.find(p => p.item_code === item)?.producto ?? item;
    setError(`«${pan}» de ${destino} cambió mientras no estabas (ahora ${ahora}). Revísalo y vuelve a teclearlo.`);
  };
  const reintentar = useRef(async () => { /* se llena abajo, con el render vigente */ });
  reintentar.current = async () => {
    if (enCurso.current || !rejilla) return;
    enCurso.current = true;
    try {
      for (const [k, v] of Object.entries(estado)) {
        if (v !== 'pendiente') continue;
        const [d, item] = k.split('|');
        const ahora = rejilla.piezas[d]?.[item] ?? 0;
        if (cambioMientrasTanto(base[k], ahora)) {
          setEstado(s => ({ ...s, [k]: 'error' })); setBase(({ [k]: _, ...r }) => r); cambio(d, item, ahora); continue;
        }
        await guardar(d, item);
      }
      for (const [k, v] of Object.entries(estadoBol)) {
        if (v !== 'pendiente') continue;
        const [d, n, item] = k.split('|');
        const ahora = rejilla.bolillo?.destinos.find(x => x.destino === d)?.tandas.find(t => t.tanda === Number(n))?.piezas[item] ?? 0;
        if (cambioMientrasTanto(baseBol[k], ahora)) {
          setEstadoBol(s => ({ ...s, [k]: 'error' })); setBaseBol(({ [k]: _, ...r }) => r); cambio(d, item, ahora); continue;
        }
        await guardarTanda(d, Number(n), item);
      }
    } finally { enCurso.current = false; }
  };

  // Respaldo en la tablet (IndexedDB, por usuario y día): cerrar la pantalla o quedarse sin batería ya no pierde lo
  // pendiente; al volver a abrir regresa en ámbar y la cola lo manda (con el mismo candado de arriba).
  const respaldo = useMemo(() => respaldoDePendientes({ estado, texto, antes: base }, { estado: estadoBol, texto: textoBol, antes: baseBol }),
    [estado, texto, base, estadoBol, textoBol, baseBol]);
  useBorradorLocal(rejilla ? `pedido-vivo|${rejilla.fecha}` : null, respaldo, (r: Respaldo) => {
    const poner = (p: Respaldo['celdas'], setT: typeof setTexto, setE: typeof setEstado, setB: typeof setBase) => {
      setT(t => ({ ...t, ...Object.fromEntries(Object.entries(p).map(([k, x]) => [k, x.texto])) }));
      setE(e => ({ ...e, ...Object.fromEntries(Object.keys(p).map(k => [k, 'pendiente' as const])) }));
      setB(b => ({ ...b, ...Object.fromEntries(Object.entries(p).map(([k, x]) => [k, x.antes])) }));
    };
    poner(r.celdas ?? {}, setTexto, setEstado, setBase);
    poner(r.tandas ?? {}, setTextoBol, setEstadoBol, setBaseBol);
  });
  const hayPendientes = sinRed > 0;
  useEffect(() => {
    if (!hayPendientes) return;
    const id = setInterval(() => reintentar.current(), REINTENTO_MS);
    return () => clearInterval(id);
  }, [hayPendientes]);

  useAvisoSinGuardar(hayQueAvisarAlSalir(rejilla) || hayPendientes, hayPendientes ? AVISO_PENDIENTES : AVISO_REABIERTO);

  const { vivos, porCelda } = useMemo(() => vigentes(presentes, ahora), [presentes, ahora]);

  // el marco llega justo al borde de abajo: el «Total $» (sticky) siempre a la vista. Se mide en vez de restar un
  // número fijo en CSS: la barra, los filtros y los conectados cambian de alto según pantalla y quién esté.
  const marco = useRef<HTMLDivElement>(null);
  const hayRejilla = !!rejilla;
  useEffect(() => {
    const el = marco.current;
    if (!el) return;
    const ajustar = () => {
      el.style.maxHeight = `${altoDelMarco(window.innerHeight, el.getBoundingClientRect().top + window.scrollY)}px`;
    };
    ajustar();
    window.addEventListener('resize', ajustar);
    return () => window.removeEventListener('resize', ajustar);
  }, [hayRejilla, vivos.length, error, vista]);
  // «seguir» a alguien: clic en su píldora → la rejilla se desplaza hasta su celda
  const irA = (celda: string) => {
    if (!celda) return;
    document.querySelector(`[data-celda="${CSS.escape(celda)}"]`)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  };
  const entrar = (k: string) => {
    foco.current = k;
    setColPrecio(k.slice(0, k.indexOf('|')));
    setColViva(k.slice(0, k.indexOf('|')));
    if (dia) pedidoVivoService.estoy(dia, k).catch(callar);
  };

  // dependen del arreglo, no de la rejilla: guardar una celda copia la rejilla pero no estos (si no, toda fila se repinta)
  const panes = rejilla?.panes, listaEditables = rejilla?.editables;
  const secciones = useMemo(() => agruparPorSeccion(panes ?? []), [panes]);
  const editables = useMemo(() => new Set(listaEditables ?? []), [listaEditables]);
  // depende de la PLANTILLA (destinos y panes, en texto), no de lo pedido: guardar una tanda no repinta las 227 filas
  const destinosBol = rejilla?.bolillo?.destinos.map(d => d.destino).join(',') ?? '';
  const panesBol = rejilla?.bolillo?.items.map(i => i.item_code).join(',') ?? '';
  const deTandas = useMemo(() => casillasDeTandas(destinosBol, panesBol), [destinosBol, panesBol]);
  // $ de la columna donde estoy; un cliente solo tiene la suya (el servidor no manda otras)
  const dp = editables.has(colPrecio) ? colPrecio : rejilla?.editables[0] ?? '';
  // índice de fila por pan, en un Map: buscarlo con indexOf dentro del render sería O(n²)
  const filaDe = useMemo(() => new Map(secciones.flatMap(s => s.panes).map((p, i) => [p.item_code, i])), [secciones]);

  /** Guarda una celda. Devuelve false si quedó en rojo (no se guardó). */
  const guardar = async (destino: string, item: string): Promise<boolean> => {
    const k = llave(destino, item);
    if (!rejilla || texto[k] === undefined) return true;
    const piezas = piezasDeTexto(texto[k]);
    const antes = rejilla.piezas[destino]?.[item] ?? 0;
    if (piezas === null) { setEstado(s => ({ ...s, [k]: 'error' })); return false; }
    if (piezas === antes) { setTexto(({ [k]: _, ...resto }) => resto); return true; }
    setEstado(s => ({ ...s, [k]: 'guardando' }));
    try {
      const r = await pedidoVivoService.guardarCelda(rejilla.fecha, destino, item, piezas);
      setRejilla(g => g && aplicarCelda(g, r));
      setTexto(({ [k]: _, ...resto }) => resto);
      setEstado(({ [k]: _, ...resto }) => resto);
      setBase(({ [k]: _, ...resto }) => resto);
      return true;
    } catch (e) {
      if (esFallaTransitoria(e)) {
        setEstado(s => ({ ...s, [k]: 'pendiente' }));
        setBase(b => (k in b ? b : { ...b, [k]: antes }));      // el valor de cuando se tecleó (no el de un reintento)
        return false;
      }
      setEstado(s => ({ ...s, [k]: 'error' }));
      setError((e as Error).message);
      return false;
    }
  };

  /** Guarda una tanda de bolillo (charolas). false = quedó en rojo. */
  const guardarTanda = async (destino: string, tanda: number, item: string): Promise<boolean> => {
    const k = llaveTanda(destino, tanda, item);
    const b = rejilla?.bolillo;
    if (!rejilla || !b || textoBol[k] === undefined) return true;
    const ppc = b.items.find(i => i.item_code === item)?.por_charola ?? 0;
    const antes = b.destinos.find(d => d.destino === destino)?.tandas.find(t => t.tanda === tanda)?.piezas[item] ?? 0;
    const piezas = piezasDeCharolas(textoBol[k], ppc);
    if (piezas === null) { setEstadoBol(s => ({ ...s, [k]: 'error' })); return false; }
    if (piezas === antes) { setTextoBol(({ [k]: _, ...resto }) => resto); return true; }
    setEstadoBol(s => ({ ...s, [k]: 'guardando' }));
    try {
      // se manda lo tecleado tal cual: el servidor decide con SU charola del catálogo
      const r = await pedidoVivoService.guardarTanda(rejilla.fecha, destino, tanda, item, textoBol[k]);
      setRejilla(g => g && aplicarAvisoTanda(aplicarCelda(g, r), { destino, tanda, item_code: item, piezas: r.piezas_tanda }));
      setTextoBol(({ [k]: _, ...resto }) => resto);
      setEstadoBol(({ [k]: _, ...resto }) => resto);
      setBaseBol(({ [k]: _, ...resto }) => resto);
      return true;
    } catch (e) {
      if (esFallaTransitoria(e)) {
        setEstadoBol(s => ({ ...s, [k]: 'pendiente' }));
        setBaseBol(b => (k in b ? b : { ...b, [k]: antes }));
        return false;
      }
      setEstadoBol(s => ({ ...s, [k]: 'error' }));
      setError((e as Error).message);
      return false;
    }
  };

  // Antes de mandar (el pedido o una parte) se guarda lo tecleado que falte; si algo quedó en rojo, no se manda
  const guardarTodo = async () => {
    const pendientes = Object.keys(texto).map(k => k.split('|') as [string, string]);
    const tandas = Object.keys(textoBol).map(k => k.split('|')).map(([d, n, item]) => guardarTanda(d, Number(n), item));
    const guardadas = await Promise.all([...pendientes.map(([d, item]) => guardar(d, item)), ...tandas]);
    if (guardadas.includes(false)) throw new Error('Hay celdas en rojo o en ámbar (sin conexión) que no se guardaron. Corrígelas o espera a que entren antes de mandar.');
  };
  const mandar = useConfirmModal<boolean>(async () => {
    if (!rejilla) return;
    await guardarTodo();
    await pedidoVivoService.guardarYEnviar(rejilla.fecha);
    await cargar();
  });
  // 16-dic: «Enviar bolillo» / «Enviar pasteles»: su PDF aparte, sin tocar el estado del pedido general
  const mandarParte = useConfirmModal<Parte>(async parte => {
    if (!rejilla || !parte) return;
    await guardarTodo();
    await pedidoVivoService.enviarParte(rejilla.fecha, parte);
    await cargar();
  });

  const reabrir = useConfirmModal<boolean>(async () => {
    if (!rejilla) return;
    await pedidoVivoService.reabrir(rejilla.fecha);
    await cargar();
  });

  // Flechas y Enter como en Excel. Salta las columnas sin input (ajenas); si no hay a dónde, se queda.
  // Al llegar SELECCIONA: teclear 5 sobre «12» deja 5, no 125.
  const mover = (e: KeyboardEvent<HTMLInputElement>, col: number, fila: number) => {
    const paso = pasoDeTecla(e.key);
    if (!paso || !rejilla) return;
    e.preventDefault();
    const [dc, df] = paso;
    for (let c = col + dc, f = fila + df; c >= 0 && c < rejilla.destinos.length && f >= 0 && f < filaDe.size; c += dc, f += df) {
      const destino = document.getElementById(idCelda(c, f)) as HTMLInputElement | null;
      if (destino) { destino.focus(); destino.select(); return; }
    }
    if (e.key === 'Enter') e.currentTarget.blur();                   // última fila: Enter guarda igual
  };

  const acciones = useRef<Acciones>(null as unknown as Acciones);
  acciones.current = {
    teclear: (k, valor) => setTexto(t => ({ ...t, [k]: valor })),
    entrar,
    salir: (d, item) => { foco.current = ''; setColViva(''); guardar(d, item); },
    mover,
  };

  const total = rejilla ? rejilla.destinos.reduce((s, d) => s + (rejilla.totales[d] || 0), 0) : 0;
  // pasteles solo existe un jueves: si cambian a otro día con esa pestaña abierta, se ve el pedido
  const vistaReal: 'pedido' | Parte = vista === 'pasteles' && !rejilla?.partes?.pasteles ? 'pedido' : vista;
  const parte = vistaReal === 'pedido' ? null : rejilla?.partes?.[vistaReal] ?? null;
  const pasteles = rejilla?.partes?.pasteles;
  const pastelesCerrados = !!pasteles && !pasteles.abierta;            // el servidor bloquea igual; esto solo pinta
  // miércoles: la pestaña existe aunque el pedido abierto sea el del miércoles; al tocarla salta al jueves
  const pastelesDeManana = !pasteles && !!rejilla && esMiercoles(rejilla.fecha);
  const vistas: ('pedido' | Parte)[] = ['pedido', ...(rejilla?.bolillo?.destinos.length ? ['bolillo' as const] : []),
    ...(pasteles || pastelesDeManana ? ['pasteles' as const] : [])];
  const elegirVista = (v: 'pedido' | Parte) => {
    if (v === 'pasteles' && pastelesDeManana && rejilla) setFecha(diaSiguiente(rejilla.fecha));
    setVista(v);
  };
  const seccionesVista = vistaReal === 'pasteles' ? secciones.filter(x => x.nombre === pasteles?.seccion) : secciones;

  return (
    <Layout>
      <div className="pv">
        {/* cabecera como Hoja/Compras: rombo + título + subtítulo; a la derecha el total y el envío */}
        <header className="pv-cabecera">
          <div className="pv-titulo">
            {rejilla && !rejilla.puede_enviar && <Link to="/mi-cuenta" className="pv-volver">← Mi cuenta</Link>}
            <h1>Pedido en vivo</h1>
            <span className="pv-sub">Captura del pedido · sin Drive</span>
          </div>
          <div className="pv-acciones">
            {rejilla && <span className="pv-total"><small>Total</small> {pesos(total)}</span>}
            {puedeMandar(rejilla) && (
              <button type="button" className="pv-enviar" onClick={() => mandar.open(true)}>
                {rejilla?.enviado ? 'Mandar corrección' : 'Guardar y enviar'}
              </button>
            )}
            {rejilla?.puede_enviar && rejilla.pedido && parte?.abierta && vistaReal !== 'pedido' && (!parte.enviado || parte.pendiente) && (
              <button type="button" className="pv-enviar" onClick={() => mandarParte.open(vistaReal)}>
                {parte.enviado ? `Mandar corrección de ${NOMBRE_PARTE[vistaReal]}` : `Enviar ${NOMBRE_PARTE[vistaReal]}`}
              </button>
            )}
            {rejilla?.puede_enviar && rejilla.enviado && (
              <a className="pv-imprimir" href={urlHojas(rejilla.fecha)} target="_blank" rel="noreferrer">Imprimir hojas</a>
            )}
            {rejilla?.puede_enviar && (   /* también cerrado: entra en 0; día pasado lo rechaza el servidor */
              <AgregarPanVivo fecha={rejilla.fecha} onError={setError}
                onAgregado={() => pedidoVivoService.abrir(rejilla.fecha).then(setRejilla, e => setError((e as Error).message))} />
            )}
            {rejilla?.puede_reabrir && rejilla.enviado && (
              <button type="button" className="pv-reabrir" onClick={() => reabrir.open(true)}>Reabrir</button>
            )}
          </div>
        </header>

        <section className="pv-filtros">
          <label className="pv-campo">
            <span className="pv-etq">Fecha</span>
            <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} />
          </label>
          {rejilla && (
            <div className="pv-campo">
              <span className="pv-etq">Estado</span>
              <div className="pv-fila">
                <span className={'pv-pildora' + (rejilla.cerrado ? ' cerrado'
                  : rejilla.reabierto || (rejilla.enviado && rejilla.pendiente) ? ' reabierto' : '')}>
                  {textoEstado(rejilla)}
                </span>
                {parte && (
                  <span className={'pv-pildora' + (!parte.abierta ? ' cerrado' : parte.enviado && parte.pendiente ? ' reabierto' : '')}
                    title={`${vistaReal === 'bolillo' ? 'Bolillo' : 'Pasteles'}: estado aparte del pedido general`}>
                    {vistaReal === 'bolillo' ? 'Bolillo' : 'Pasteles'} · {textoParte(parte)}
                  </span>
                )}
                <span className={'pv-pildora' + (enVivo ? '' : ' caido')}
                  title={enVivo ? 'Lo que guardan los demás aparece solo' : 'Sin conexión en vivo: reintentando'}>
                  {enVivo ? 'En vivo' : 'Sin vivo'}
                </span>
              </div>
            </div>
          )}
          {vistas.length > 1 ? (
            <div className="pv-campo">
              <span className="pv-etq">Ver</span>
              <div className="pv-fila pv-vistas" role="tablist">
                {vistas.map(v => (
                  <button key={v} type="button" role="tab" aria-selected={vistaReal === v}
                    className={'pv-vista' + (vistaReal === v ? ' activa' : '')} onClick={() => elegirVista(v)}
                    title={v === 'pasteles' && pastelesDeManana ? 'Los pasteles del jueves (se piden hoy, hasta las 9:00)' : undefined}>
                    {v === 'pedido' ? 'Pedido' : v === 'bolillo' ? 'Bolillo' : pastelesDeManana ? 'Pasteles del jueves' : 'Pasteles'}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {vivos.length > 0 && (
            <div className="pv-campo">
              <span className="pv-etq">Conectados</span>
              <div className="pv-fila">
                {vivos.map(p => (
                  <button key={p.usuario} type="button" className={`pv-quien pv-c${colorDe(p.usuario)}`}
                    onClick={() => irA(p.celda)} disabled={!p.celda}
                    title={p.celda ? 'Ir a donde está' : 'En la pantalla, sin celda'}>
                    {p.nombre}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        {error && <div className="pv-error" onClick={() => setError('')}>{error}</div>}
        {sinRed > 0 && (
          <div className="pv-sin-red" role="alert">
            ⚠ Sin conexión: {sinRed} {sinRed === 1 ? 'casilla' : 'casillas'} SIN GUARDAR (en ámbar). Se reintenta solo — no cierres esta pantalla.
          </div>
        )}
        {mandar.item && rejilla && (
          <ConfirmModal
            title={`Mandar el pedido del ${fechaCorta(rejilla.fecha)}`}
            description={rejilla.reabierto
              ? <>Se cierra otra vez y el PDF sale por Telegram marcado <strong>CORREGIDO</strong>.</>
              : rejilla.enviado
                ? <>El PDF sale otra vez por Telegram marcado <strong>CORREGIDO</strong>. Se sigue corrigiendo hasta las {HORA_CIERRE}.</>
                : <>El PDF sale por Telegram al panadero. Se sigue corrigiendo hasta las {HORA_CIERRE}: a esa hora se cierra solo y, si cambió algo, se manda otra vez.</>}
            subdescription={`Total ${pesos(total)}. Si Telegram falla, el pedido sigue abierto y se puede volver a intentar.`}
            confirmLabel="Guardar y enviar"
            loadingLabel="Mandando…"
            confirmStyle={{ background: 'var(--color-brand)' }}
            onConfirm={() => mandar.confirm()}
            onCancel={mandar.close}
            loading={mandar.loading}
            error={mandar.error}
            icon={undefined} iconStyle={undefined} confirmClassName={undefined} onFallback={undefined}
            fallbackLabel={undefined} fallbackDescription={undefined} passwordPrompt={undefined}
          />
        )}
        {mandarParte.item && rejilla && parte && (
          <ConfirmModal
            title={`Mandar ${NOMBRE_PARTE[mandarParte.item]} del ${fechaCorta(rejilla.fecha)}`}
            description={parte.enviado
              ? <>Sale otra vez por Telegram marcado <strong>CORREGIDO</strong>. Se corrige hasta las {parte.cierre}.</>
              : <>Sale por Telegram, aparte del pedido. Se corrige hasta las {parte.cierre}: a esa hora se bloquea y, si cambió algo, se manda otra vez.</>}
            subdescription="El pedido general no cambia: sigue saliendo completo a su hora."
            confirmLabel={`Enviar ${NOMBRE_PARTE[mandarParte.item]}`}
            loadingLabel="Mandando…"
            confirmStyle={{ background: 'var(--color-brand)' }}
            onConfirm={() => mandarParte.confirm()}
            onCancel={mandarParte.close}
            loading={mandarParte.loading}
            error={mandarParte.error}
            icon={undefined} iconStyle={undefined} confirmClassName={undefined} onFallback={undefined}
            fallbackLabel={undefined} fallbackDescription={undefined} passwordPrompt={undefined}
          />
        )}
        {reabrir.item && rejilla && (
          <ConfirmModal
            title={`Reabrir el pedido del ${fechaCorta(rejilla.fecha)}`}
            description={<>Se puede corregir hasta las {HORA_REABIERTO}. Al terminar hay que darle <strong>Guardar y enviar</strong>: el PDF sale otra vez, marcado CORREGIDO.</>}
            subdescription={`Si a las ${HORA_REABIERTO} nadie lo mandó, se manda solo con lo que tenga.`}
            confirmLabel="Reabrir"
            loadingLabel="Reabriendo…"
            confirmStyle={{ background: 'var(--tv-warn)' }}
            onConfirm={() => reabrir.confirm()}
            onCancel={reabrir.close}
            loading={reabrir.loading}
            error={reabrir.error}
            icon={undefined} iconStyle={undefined} confirmClassName={undefined} onFallback={undefined}
            fallbackLabel={undefined} fallbackDescription={undefined} passwordPrompt={undefined}
          />
        )}

        {rejilla && vistaReal === 'bolillo' && rejilla.bolillo && (
          // el mismo marco medido que la rejilla: encabezado fijo y el final siempre a la vista
          <div className="pv-marco" ref={marco}>
            <BolilloVivo bolillo={rejilla.bolillo} etiquetas={rejilla.etiquetas} editables={editables}
              cerrado={rejilla.cerrado}
              texto={textoBol} estado={estadoBol}
              onTeclear={(k, v) => setTextoBol(t => ({ ...t, [k]: v }))}
              onSalir={(d, n, item) => { guardarTanda(d, n, item); }} />
          </div>
        )}
        {rejilla && vistaReal !== 'bolillo' && (
          <div className="pv-marco" ref={marco}>
            {/* ponytail: una regla por la columna viva; CSS solo no sabe en qué columna está el foco */}
            {colViva && <style>{`.pv-tabla [data-col=${JSON.stringify(colViva)}] { --pv-cruz: var(--pv-cruz-color); }`
              + `.pv-destinos th[data-col=${JSON.stringify(colViva)}] { background: var(--tv-cream); color: var(--tv-marca); }`}</style>}
            <table className="pv-tabla">
              <thead>
                <tr className="pv-grupos">
                  <th className="pv-fija" colSpan={2} /><th />
                  {Object.entries(rejilla.grupos).map(([g, ds]) => <th key={g} colSpan={ds.length}>{g}</th>)}
                  <th colSpan={2}>CHAROLAS Y PIEZAS</th>
                </tr>
                <tr className="pv-destinos">
                  <th className="pv-fija pv-clave">Clave</th>
                  <th className="pv-fija pv-producto">Producto</th>
                  <th className="pv-precio">{editables.size > 1 ? `$ ${dp}` : 'Precio'}</th>
                  {rejilla.destinos.map(d => (
                    <th key={d} data-col={d} className={editables.has(d) ? 'pv-mia' : ''}>{rejilla.etiquetas?.[d] ?? d}</th>
                  ))}
                  <th className="pv-cp">Charolas</th><th className="pv-cp">Piezas</th>
                </tr>
              </thead>
              {seccionesVista.map(s => (
                <tbody key={s.nombre}>
                  <tr className="pv-seccion"><td colSpan={rejilla.destinos.length + 5}>{s.nombre}</td></tr>
                  {s.panes.map(p => (
                    <Fila key={p.item_code} pan={p} fila={filaDe.get(p.item_code) ?? 0} destinos={rejilla.destinos}
                      editables={editables} cerrado={rejilla.cerrado || (pastelesCerrados && p.seccion === pasteles?.seccion)}
                      precio={rejilla.precios[dp]?.[p.item_code] ?? 0}
                      piezas={rejilla.piezas} texto={texto} estado={estado} porCelda={porCelda} acciones={acciones}
                      deTandas={deTandas} regreso={rejilla.regreso ?? SIN_REGRESO} regresoDia={rejilla.regreso_dia ?? SIN_DIA} />
                  ))}
                </tbody>
              ))}
              <tfoot>
                <tr className="pv-totales">
                  <td className="pv-fija" colSpan={3}>Total $</td>
                  {rejilla.destinos.map(d => <td key={d} data-col={d}>{rejilla.totales[d] ? pesos(rejilla.totales[d]) : ''}</td>)}
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </Layout>
  );
}
