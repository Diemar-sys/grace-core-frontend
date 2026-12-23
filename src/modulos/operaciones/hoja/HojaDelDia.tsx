// src/pages/HojaDelDia.tsx
// La hoja del jefe en el sistema: qué se llevó cada destino y cuánto se le cobra.
// Una factura por destino al día al «Confirmar y cobrar» (Diemar 22-sep, opción A).
// El precio lo pone el servidor; aquí solo se teclean cantidades.
// Trae TODOS los panes de la pestaña del Excel, pedidos o no (23-sep): por eso no
// hay «agregar pan». El destino se elige en un dropdown y la hoja usa todo el ancho.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Layout from '../../../app/Layout';
import ConfirmModal from '../../../compartido/components/modals/ConfirmModal';
import ModalError from '../../../compartido/components/modals/ModalError';
import EstadoCuentaHoja from './EstadoCuentaHoja';
import VistaBolillo from './VistaBolillo';
import AgregarPan from './AgregarPan';
import Realizado from '../pedido-vivo/Realizado';
import { hoyISO, horaLocal } from '../../../compartido/utils/hora';
import { imprimirTicketHoja } from '../../../compartido/services/printService';
import { hojaService, type DestinoDia, type Hoja } from '../../../compartido/services/frappeHoja';
import useBorradorLocal from '../../../compartido/hooks/useBorradorLocal';
import useAvisoSinGuardar, { haySinGuardar } from './useAvisoSinGuardar';
import {
  ajustesALoQueLlego, bloquesDeHoja, conExistencia, quedanDe, cambiosEnviado, cambiosPaso3, cantidad, tecleadoEnOtros, columnasDeHoja, conDescuento, conLlegadas, conPedidoVivo, conTecleado, estadoEnviado, rondaPorGuardar, sinTecleado, ticketDeHoja, totalCapturado, totalesPorDepartamento,
  type AvisoExistencia, type BorradorHoja, type CampoHoja, type CeldaPedidoVivo,
} from '../../../compartido/utils/hojaDia';
import { escucharRealtime } from '../pedido-vivo/realtime';
import { esFallaTransitoria } from '../../../compartido/utils/errorFrappe';
import { COMISION_FIJA } from '../../../compartido/utils/liquidacion';
import { numero, pesos } from '../../../compartido/utils/formato';
import { coincidePan, normalizarBusqueda } from '../../../compartido/utils/buscarPan';
import '../../../compartido/styles/global.css';
import './HojaDelDia.css';

// 29-oct: cada cuánto se relee lo que el destino anotó en Mi cuenta (LLEGÓ)
const RELEER_LLEGO_MS = 60_000;
// 11-dic (2b): «Guardar» que no llegó por RED (o 5xx) se reintenta solo c/5 s con «Guardar todo» (lo tecleado vive
// en el borrador de la tablet); un 4xx (cobrado, ya salió) sigue saliendo en el modal, como siempre.
const REINTENTO_MS = 5_000;

const ESTADO: Record<DestinoDia['estado'], string> = {
  sin_capturar: 'Sin capturar', sin_confirmar: 'Sin confirmar', en_ruta: 'En ruta', regreso: 'Regresó',
  confirmado: 'Cobrado',
};

const ESTADO_CLASE: Record<DestinoDia['estado'], string> = {
  sin_capturar: 'hoja-badge--gris', sin_confirmar: 'hoja-badge--ambar', en_ruta: 'hoja-badge--azul',
  regreso: 'hoja-badge--ambar', confirmado: 'hoja-badge--verde',
};

export default function HojaDelDia() {
  const [fecha, setFecha] = useState(hoyISO());
  const [destinos, setDestinos] = useState<DestinoDia[]>([]);
  const [hoja, setHoja] = useState<Hoja | null>(null);
  const [elegido, setElegido] = useState('');
  // dos vistas en la misma pantalla (Diemar 23-sep): capturar el día, o el estado de cuenta
  // `/hoja?vista=estado` (tarjeta de Reportes) abre directo en el estado de cuenta
  const [vista, setVista] = useState<'captura' | 'estado' | 'realizado'>(
    () => (new URLSearchParams(window.location.search).get('vista') === 'estado' ? 'estado' : 'captura'));
  // 08-oct: la captura del día, o el bolillo por tandas (selector junto a la fecha)
  const [modo, setModo] = useState<'captura' | 'bolillo'>('captura');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  // 17-dic: el pan donde está el cursor del ENVIADO → «Ex:N» arriba de él
  const [focoPan, setFocoPan] = useState('');
  // 17-dic: pestaña «Producción realizada» (misma fecha que la captura); quién la ve lo dice el servidor
  const [puedeRealizado, setPuedeRealizado] = useState(false);
  useEffect(() => { hojaService.puedeRealizado().then(v => setPuedeRealizado(v === true), () => setPuedeRealizado(false)); }, []);
  // 29-oct: buscador de pan; solo filtra lo que se pinta (guardar/cobrar usan todo)
  const [busqueda, setBusqueda] = useState('');
  const buscado = normalizarBusqueda(busqueda);
  // Lo tecleado sin guardar vive en IndexedDB (25-sep): cambiar de destino o recargar no lo
  // tira. «Guardar» queda para el final de la ronda; confirmar guarda antes de todos modos.
  const [borrador, setBorrador] = useState<BorradorHoja>({});
  useBorradorLocal('hoja-dia', Object.keys(borrador).length ? borrador : null, setBorrador);
  // 26-oct: lo de arriba NO es guardar en el sistema; salir con algo pendiente pregunta
  useAvisoSinGuardar(haySinGuardar(borrador, fecha));
  const olvidar = (destino: string, campos: CampoHoja[]) => setBorrador(b => sinTecleado(b, fecha, destino, campos));
  // qué confirma el modal: el cobro, (camioneta) el envío, o cancelar un cobro para corregirlo
  const [accion, setAccion] = useState<null | 'cobrar' | 'envio' | 'corregir'>(null);
  const [sinRed, setSinRed] = useState(false);       // 2b: el último «Guardar» no llegó por red

  // Guarda de carrera (C2, 22-sep): cambiar de destino/fecha con una
  // petición en vuelo podía pintar la hoja VIEJA encima de la selección
  // NUEVA si la respuesta lenta llegaba después. Cada petición que puede
  // tocar `hoja` saca un folio incremental; si al resolver ya no es el
  // folio vigente, la respuesta se descarta en silencio (alguien más
  // reciente ya ganó).
  const peticionRef = useRef(0);

  const cargarDestinos = useCallback(async () => {
    try { setDestinos(await hojaService.destinos(fecha)); }
    catch (e: any) { setError(e?.message || 'No se pudo leer la hoja del día'); setDestinos([]); }
  }, [fecha]);

  useEffect(() => { peticionRef.current++; setHoja(null); setElegido(''); cargarDestinos(); }, [cargarDestinos]);

  const abrir = async (destino: string) => {
    setElegido(destino);
    if (!destino) return;
    const folio = ++peticionRef.current;
    try {
      const h = await hojaService.hoja(fecha, destino);
      if (peticionRef.current !== folio) return; // ya se abrió otro destino/fecha
      setHoja(h);
      // lo que ya no se teclea no se trae del borrador: enseñaría un número que no es el guardado
      const fijos: CampoHoja[] = [];
      if (h.factura || (h.camioneta && h.etapa && h.etapa !== 'liquidado')) fijos.push('enviado');
      if (h.factura || h.etapa !== 'liquidado') fijos.push('merma');
      olvidar(destino, fijos);
    } catch (e: any) {
      if (peticionRef.current !== folio) return;
      setError(e?.message || 'No se pudo abrir la hoja');
    }
  };

  // 09-oct: lo guardado en «Bolillo» cambia el ENVIADO y el total en el servidor; al volver a
  // la Captura se relee (la hoja y los montos del selector), si no se veía la hoja de antes.
  // 29-oct: lo que el destino anota en Mi cuenta (LLEGÓ) aparece sin recargar: cada minuto se
  // relee la hoja y SOLO se copian los campos llego*. Si en medio salió otra petición (abrir,
  // guardar, cobrar), la relectura se tira: el folio ya no es el suyo.
  // 11-dic (fase 3): además del minuto, el socket avisa en cuanto el destino anota (`hoja_llegada`): misma relectura.
  const destinoConLlegada = hoja?.con_llegada ? hoja.destino : '';
  const releerLlegadas = useRef(async () => { /* se llena abajo */ });
  releerLlegadas.current = async () => {
    if (!destinoConLlegada) return;
    const folio = peticionRef.current;
    try {
      const fresca = await hojaService.hoja(fecha, destinoConLlegada);
      if (peticionRef.current !== folio) return;
      setHoja(h => (h && h.destino === destinoConLlegada ? conLlegadas(h, fresca) : h));
    } catch { /* sin red: lo intenta el siguiente minuto; no es un error del usuario */ }
  };
  useEffect(() => {
    if (!destinoConLlegada) return;
    const id = setInterval(() => {
      if (document.hidden) return; // 29-oct: pestaña escondida o tablet bloqueada: no pregunta
      releerLlegadas.current();
    }, RELEER_LLEGO_MS);
    return () => clearInterval(id);
  }, [destinoConLlegada, fecha]);

  // 11-dic (fase 2): lo que se teclea en el pedido en vivo aparece en la columna PEDIDO al instante, por el
  // mismo socket de la rejilla. Solo cambia `pedido` (lo tecleado vive en el borrador, no se pisa). Un pan que
  // la Hoja no trae, o un hueco en el socket (reconexión), relee el destino completo.
  // El updater de setHoja puede correr después (React 18 agrupa): la decisión de releer se toma con la hoja
  // de ESTE render (ref); el cambio se aplica con updater para no perder dos celdas que llegan juntas.
  const abrirRef = useRef(abrir);
  abrirRef.current = abrir;
  const hojaRef = useRef(hoja);
  hojaRef.current = hoja;
  const sitio = hoja?.sitio, destinoVivo = hoja?.destino;
  useEffect(() => {
    if (!sitio || !destinoVivo) return;
    return escucharRealtime(sitio, {
      alEvento: (evento, datos) => {
        if ((datos as { fecha?: string })?.fecha !== fecha) return;
        const h = hojaRef.current;
        if (evento === 'hoja_llegada') {
          if (h?.con_llegada && h.clave_destino && (datos as { clave_destino?: string }).clave_destino === h.clave_destino) releerLlegadas.current();
          return;
        }
        // 17-dic: alguien guardó ENVIADO o capturó realizadas → «quedan» al día sin releer
        if (evento === 'hoja_existencia') { setHoja(cur => (cur ? conExistencia(cur, datos as AvisoExistencia) : cur)); return; }
        if (evento !== 'pedido_celda') return;
        const celda = datos as CeldaPedidoVivo;
        if (!h || h.destino !== destinoVivo) return;
        if (conPedidoVivo(h, celda) === null) { abrirRef.current(destinoVivo); return; }
        setHoja(cur => (cur && cur.destino === destinoVivo ? conPedidoVivo(cur, celda) ?? cur : cur));
      },
      alConectar: reconexion => { if (reconexion) abrirRef.current(destinoVivo); },
      alCaer: () => { /* ponytail: reconecta solo cada 3 s; al volver relee */ },
    });
  }, [sitio, destinoVivo, fecha]);

  const cambiarModo = (m: 'captura' | 'bolillo') => {
    setModo(m);
    if (m !== 'captura' || modo === 'captura') return;
    cargarDestinos();
    if (elegido) abrir(elegido);
  };

  const tecleado = hoja ? borrador[fecha]?.[hoja.destino] : undefined;
  // 08-oct: lo tecleado de un pan que sale de «Bolillo» no cuenta (ni en el total ni en el color):
  // su ENVIADO es el del servidor. Un borrador de antes de las tandas lo podía traer.
  const captura = useMemo(() => {
    const t = tecleado?.enviado ?? {};
    const deBolillo = new Set(hoja?.renglones.filter(r => r.de_bolillo).map(r => r.item_code));
    return deBolillo.size ? Object.fromEntries(Object.entries(t).filter(([item]) => !deBolillo.has(item))) : t;
  }, [tecleado, hoja]);
  const capturaMerma = tecleado?.merma ?? {};
  // 05-nov: lo que el destino anotó que le llegó y no cuadra con ENVIADO (botón «Ajustar a lo que llegó»)
  const ajustesLlego = useMemo(() => (hoja?.con_llegada ? ajustesALoQueLlego(hoja.renglones, captura) : []), [hoja, captura]);

  // Lo que falta guardar: solo los renglones cuyo tecleado cambió.
  const cambiosPendientes = (h: Hoja) => cambiosEnviado(h.renglones, captura);

  // Guarda en el servidor y, si nadie más ganó la carrera mientras tanto,
  // pinta la hoja que regresa. La usan tanto el botón «Guardar» como
  // «Confirmar y cobrar» (C1): cobrar SIEMPRE pasa por aquí primero.
  const guardarEnServidor = async (destino: string, renglones: { item_code: string; enviado: number }[]) => {
    const folio = ++peticionRef.current;
    const actualizada = await hojaService.guardar(fecha, destino, renglones);
    olvidar(destino, ['enviado']); // ya está en el servidor, aunque la pantalla haya cambiado de destino
    if (peticionRef.current === folio) setHoja(actualizada);
    return actualizada;
  };

  const cobrado = Boolean(hoja?.factura);
  // Camioneta en tres pasos (23-sep): '' captura enviado · 'enviado' en ruta ·
  // 'liquidado': el repartidor ya capturó su merma; Héctor la confirma o corrige y cobra.
  // 12-oct: en 'liquidado' también corrige el ENVIADO (las piezas bailan; cuadra con el dinero)
  const etapa = hoja?.camioneta ? hoja.etapa ?? '' : '';
  const enviadoFijo = cobrado || (etapa !== '' && etapa !== 'liquidado');
  const mermaAbierta = !cobrado && etapa === 'liquidado';
  const paso3Pendiente = hoja ? cambiosPaso3(hoja.renglones, captura, capturaMerma) : [];
  const estadoElegido = destinos.find(d => d.destino === hoja?.destino)?.estado;
  const bloques = useMemo(() => (hoja ? bloquesDeHoja(hoja.renglones) : []), [hoja]);
  const columnas = useMemo(() => columnasDeHoja(bloques, Boolean(hoja?.camioneta)), [bloques, hoja?.camioneta]);
  // camioneta: dos hojas de 2 columnas (Diemar 23-sep); los demás: una de 4
  const hojasDeColumnas = hoja?.camioneta ? [columnas.slice(0, 2), columnas.slice(2)] : [columnas];
  const total = useMemo(() => (hoja ? totalCapturado(hoja.renglones, captura) : 0), [hoja, captura]);
  // 15-oct: DELI 40% / ZAKIA 20% (el % lo manda el servidor; 0 si no lleva, camioneta incluida)
  const pctDescuento = hoja?.descuento_pct ?? 0;
  const cobro = useMemo(() => conDescuento(total, pctDescuento), [total, pctDescuento]);
  // 08-oct: piezas e importe por departamento; el total final sigue siendo `total`
  const porDepartamento = useMemo(() => (hoja ? totalesPorDepartamento(hoja.renglones, captura) : []), [hoja, captura]);

  // Agrupar destinos por `grupo` en una sola pasada (HashMap: O(n), sin
  // ciclos anidados) — la lista es corta pero la regla es pareja siempre.
  const grupos = useMemo(() => {
    const m = new Map<string, DestinoDia[]>();
    for (const d of destinos) {
      const lista = m.get(d.grupo);
      if (lista) lista.push(d); else m.set(d.grupo, [d]);
    }
    return m;
  }, [destinos]);

  // «Guardar todo» (25-sep): los destinos se surten a la vez; la ronda se guarda de un golpe
  const ronda = useMemo(() => rondaPorGuardar(borrador[fecha], destinos), [borrador, fecha, destinos]);
  const enOtros = useMemo(() => tecleadoEnOtros(ronda.capturas, hoja?.destino ?? '', hoja?.existencia), [ronda, hoja]);
  const porGuardar = Object.keys(ronda.capturas).length;

  const guardarTodo = async () => {
    if (!porGuardar) return;
    setOcupado(true);
    try {
      const hechos = await hojaService.guardarTodo(fecha, ronda.capturas);
      // lo de los destinos que ya salieron o se cobraron no se puede guardar: se tira también
      setBorrador(b => [...hechos, ...ronda.fijos].reduce((acc, d) => sinTecleado(acc, fecha, d, ['enviado']), b));
      if (hoja && hechos.includes(hoja.destino)) {
        const folio = ++peticionRef.current;
        const fresca = await hojaService.hoja(fecha, hoja.destino);
        if (peticionRef.current === folio) setHoja(fresca);
      }
      await cargarDestinos();
      setSinRed(false);
    } catch (e: any) {
      if (esFallaTransitoria(e)) setSinRed(true);
      else setError(e?.message || 'No se guardó');
    }
    finally { setOcupado(false); }
  };

  const guardar = async () => {
    if (!hoja) return;
    const renglones = cambiosPendientes(hoja);
    if (!renglones.length) return;
    setOcupado(true);
    try {
      await guardarEnServidor(hoja.destino, renglones);
      await cargarDestinos();
      setSinRed(false);
    } catch (e: any) {
      if (esFallaTransitoria(e)) setSinRed(true);
      else setError(e?.message || 'No se guardó');
    }
    finally { setOcupado(false); }
  };

  // 2b: sin red, se reintenta TODO lo tecleado (todos los destinos del borrador) hasta que entre; sin nada
  // tecleado ya no hay qué reintentar. Ref: el intervalo llama la versión de ESTE render.
  const reintentarRef = useRef(() => { /* se llena abajo */ });
  reintentarRef.current = () => { if (!ocupado) guardarTodo(); };   // uno a la vez aunque la red esté lenta
  useEffect(() => {
    if (!sinRed) return;
    if (!porGuardar) { setSinRed(false); return; }
    const id = setInterval(() => reintentarRef.current(), REINTENTO_MS);
    return () => clearInterval(id);
  }, [sinRed, porGuardar]);

  // C1 (22-sep, controller): el modal de «Confirmar y cobrar» enseña
  // totalCapturado (lo tecleado, todavía sin guardar); `confirmar` en el
  // servidor cobra lo último GUARDADO. Si hay cambios sin guardar,
  // cobrar podía facturar un monto distinto al que el modal mostró.
  // Por eso cobrar SIEMPRE guarda primero (mismo payload que el botón
  // «Guardar») y solo si eso sale bien pide `confirmar`; si el guardado
  // truena, no se cobra y se enseña el error.
  const cobrar = async () => {
    if (!hoja) return;
    const destino = hoja.destino;
    setOcupado(true);
    try {
      const renglones = cambiosPendientes(hoja);
      if (renglones.length) await guardarEnServidor(destino, renglones);
      await hojaService.confirmar(fecha, destino);
      olvidar(destino, ['enviado', 'merma']);
      const folio = ++peticionRef.current;
      const fresca = await hojaService.hoja(fecha, destino);
      if (peticionRef.current === folio) setHoja(fresca);
      await cargarDestinos();
    } catch (e: any) { setError(e?.message || 'No se cobró'); }
    finally { setOcupado(false); setAccion(null); }
  };

  // Un paso de camioneta: pide, y si nadie ganó la carrera mientras tanto pinta la
  // hoja que regresa (misma guarda de folio que `abrir`).
  const ejecutar = async (paso: (h: Hoja) => Promise<Hoja>, siFalla: string) => {
    if (!hoja) return;
    setOcupado(true);
    try {
      const folio = ++peticionRef.current;
      const nueva = await paso(hoja);
      // 13-oct: el modal se cierra ANTES de pintar la hoja nueva; si no, mientras se
      // releen los destinos enseñaba «Se cancela la factura undefined por $0.00».
      setAccion(null);
      olvidar(hoja.destino, ['enviado', 'merma']);
      if (peticionRef.current === folio) setHoja(nueva);
      await cargarDestinos();
    } catch (e: any) { setError(e?.message || siFalla); }
    finally { setOcupado(false); setAccion(null); }
  };

  // Confirmar el envío guarda antes lo tecleado, igual que cobrar (C1).
  const confirmarEnvio = () => ejecutar(async h => {
    const renglones = cambiosPendientes(h);
    if (renglones.length) await hojaService.guardar(fecha, h.destino, renglones);
    return hojaService.confirmarEnvio(fecha, h.destino);
  }, 'No se confirmó el envío');
  const reabrirEnvio = () => ejecutar(h => hojaService.reabrirEnvio(fecha, h.destino), 'No se reabrió el envío');
  // 14-oct: ticket de lo que se lleva el destino (ENVIADO ya fijo); se firma al salir.
  const imprimirTicket = async () => {
    if (!hoja) return;
    setOcupado(true);
    try {
      await imprimirTicketHoja({ destino: hoja.destino, es_camioneta: hoja.camioneta, fecha, hora: horaLocal(), ...ticketDeHoja(hoja.renglones, pctDescuento) });
    } catch (e: any) { setError(e?.message || 'No se imprimió el ticket'); }
    finally { setOcupado(false); }
  };
  // 14-oct (Diemar): siempre visible; 23-oct: en todos los destinos, no solo camioneta. Imprime
  // lo GUARDADO: con cambios sin guardar se bloquea, si no el ticket no cuadraría con lo que se cobra.
  const sinGuardar = hoja ? (etapa === '' ? cambiosPendientes(hoja).length : paso3Pendiente.length) : 0;
  const botonTicket = hoja ? (
    <button type="button" className="hoja-btn hoja-btn--secundario" onClick={imprimirTicket} disabled={ocupado || sinGuardar > 0}
      title={sinGuardar ? 'Guarda antes de imprimir' : undefined}>
      Ticket
    </button>
  ) : null;
  const guardarPaso3 = () => ejecutar(h => hojaService.guardarMerma(fecha, h.destino, paso3Pendiente), 'No se guardaron los cambios');
  // 05-nov (Diemar): copia LLEGÓ a ENVIADO de un golpe. Solo llena las casillas (borrador): se
  // cobra lo que alguien GUARDE después, con los permisos de siempre de `guardar`.
  const ajustarALoQueLlego = () => {
    if (!hoja) return;
    const destino = hoja.destino;
    setBorrador(b => ajustesLlego.reduce((acc, a) => conTecleado(acc, fecha, destino, 'enviado', a.item_code, String(a.llego)), b));
  };
  // 06-oct: cancela la factura y la hoja vuelve a capturarse (camioneta: a la merma)
  const corregir = () => ejecutar(h => hojaService.corregir(fecha, h.destino), 'No se pudo corregir');

  // 02-nov: pan nuevo en una hoja corregida. No va por `ejecutar`: ese tira lo tecleado sin
  // guardar, y agregar un pan no lo toca (misma guarda de folio).
  const agregarPan = async (itemCode: string) => {
    if (!hoja) return false;
    setOcupado(true);
    try {
      const folio = ++peticionRef.current;
      const nueva = await hojaService.agregarPan(fecha, hoja.destino, itemCode);
      if (peticionRef.current === folio) setHoja(nueva);
      return true;
    } catch (e: any) { setError(e?.message || 'No se agregó el pan'); return false; }
    finally { setOcupado(false); }
  };

  // 09-nov: Luis cierra (o reabre) el LLEGÓ del día. No toca lo tecleado: no va por `ejecutar`.
  const cambiarLlegada = async (cerrar: boolean) => {
    if (!hoja) return;
    setOcupado(true);
    try {
      const folio = ++peticionRef.current;
      const nueva = await (cerrar ? hojaService.cerrarLlegada : hojaService.reabrirLlegada).call(hojaService, fecha, hoja.destino);
      if (peticionRef.current === folio) setHoja(nueva);
    } catch (e: any) { setError(e?.message || 'No se pudo cambiar la llegada'); }
    finally { setOcupado(false); }
  };

  return (
    <Layout>
      <div className="hoja-dia">
        {/* cabecera como Compras (24-sep): rombo + título + subtítulo en una línea, pestañas a la derecha */}
        <header className="hoja-dia__cabecera">
          <div className="hoja-dia__titulo">
            <h1>Hoja del día</h1>
            <span className="hoja-dia__sub">Cobrar lo que se llevó cada destino</span>
          </div>
          <div className="hoja-tabs" role="tablist" aria-label="Vista">
            <button type="button" role="tab" aria-selected={vista === 'captura'}
              className={`hoja-tab${vista === 'captura' ? ' hoja-tab--activa' : ''}`} onClick={() => setVista('captura')}>
              Captura del día
            </button>
            <button type="button" role="tab" aria-selected={vista === 'estado'}
              className={`hoja-tab${vista === 'estado' ? ' hoja-tab--activa' : ''}`} onClick={() => setVista('estado')}>
              Estado de cuenta
            </button>
            {/* 17-dic: Héctor captura lo que salió sin salir de la Hoja (el permiso lo dice el servidor) */}
            {puedeRealizado && (
              <button type="button" role="tab" aria-selected={vista === 'realizado'}
                className={`hoja-tab${vista === 'realizado' ? ' hoja-tab--activa' : ''}`} onClick={() => setVista('realizado')}>
                Producción realizada
              </button>
            )}
          </div>
        </header>

        {vista === 'captura' && (
        <div className="hoja-dia__filtros hoja-toolbar">
          <label className="hoja-dia__campo hoja-dia__campo--destino">
            Destino
            <select value={elegido} disabled={ocupado || !destinos.length} onChange={e => abrir(e.target.value)}>
              <option value="">{destinos.length ? 'Elige cliente, camioneta, sucursal o pueblo' : 'Sin destinos para esta fecha'}</option>
              {[...grupos.entries()].map(([grupo, lista]) => (
                <optgroup key={grupo} label={grupo}>
                  {lista.map(d => (
                    <option key={d.destino} value={d.destino}>
                      {`${d.destino} · ${ESTADO[d.estado]} · ${pesos(d.se_debe)}${borrador[fecha]?.[d.destino] ? ' · sin guardar' : ''}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="hoja-dia__campo">
            Fecha
            <input type="date" value={fecha} disabled={ocupado} onChange={e => setFecha(e.target.value)} />
          </label>
          {/* 08-oct: el bolillo sale por tandas; se captura en su propia vista */}
          <div className="hoja-modo" role="tablist" aria-label="Qué capturar">
            {(['captura', 'bolillo'] as const).map(m => (
              <button key={m} type="button" role="tab" aria-selected={modo === m} disabled={ocupado}
                className={`hoja-modo__btn${modo === m ? ' hoja-modo__btn--activo' : ''}`} onClick={() => cambiarModo(m)}>
                {m === 'captura' ? 'Pan dulce y repostería' : 'Pan blanco'}
              </button>
            ))}
          </div>
          {modo === 'captura' && porGuardar > 0 && (
            <button type="button" className="hoja-btn hoja-btn--primario hoja-btn--todo" onClick={guardarTodo} disabled={ocupado}>
              Guardar todo ({porGuardar})
            </button>
          )}
        </div>
        )}

        {sinRed && (
          <div className="hoja-sin-red" role="alert">
            ⚠ Sin conexión: lo tecleado NO se ha guardado. Se reintenta solo — no cierres esta pantalla.
          </div>
        )}

        {vista === 'estado' && <EstadoCuentaHoja />}
        {vista === 'realizado' && <Realizado fecha={fecha} onFecha={setFecha} />}

        {/* 08-oct: solo el bolillo del destino elegido */}
        {vista === 'captura' && modo === 'bolillo' && <VistaBolillo fecha={fecha} destino={elegido} />}

        {vista === 'captura' && modo === 'captura' && hoja && (
          <section className="hoja-dia__detalle">
            <div className="hoja-dia__detalle-cabecera">
              <h2>{hoja.destino}</h2>
              {estadoElegido && <span className={`hoja-badge ${ESTADO_CLASE[estadoElegido]}`}>{ESTADO[estadoElegido]}</span>}
              {cobrado && hoja.factura && (
                <p className="hoja-dia__cobrado">
                  Cobrado · {hoja.factura.name} · saldo {pesos(hoja.factura.outstanding_amount)}
                </p>
              )}
              {cobrado && hoja.corregible && (
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={() => setAccion('corregir')} disabled={ocupado}>
                  Corregir
                </button>
              )}
              {!cobrado && hoja.puede_agregar && <AgregarPan onAgregar={agregarPan} disabled={ocupado} />}
              {hoja.puede_cerrar_llegada && (
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={() => cambiarLlegada(!hoja.llegada_cerrada)} disabled={ocupado}
                  title={hoja.llegada_cerrada ? 'El destino vuelve a poder anotar lo que le llegó' : 'El destino ya no anota; lo que no anotó cuenta como lo enviado'}>
                  {hoja.llegada_cerrada ? 'Reabrir llegada' : 'Cerrar llegada'}
                </button>
              )}
              {!enviadoFijo && ajustesLlego.length > 0 && (
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={ajustarALoQueLlego} disabled={ocupado}
                  title="Pone en ENVIADO lo que el destino anotó que le llegó. Revisa y guarda para que cuente.">
                  Ajustar a lo que llegó ({ajustesLlego.length})
                </button>
              )}
              <input type="search" className="buscador-pan" placeholder="Buscar pan o clave" aria-label="Buscar pan"
                value={busqueda} onChange={e => setBusqueda(e.target.value)} />
            </div>

            {/* 4 columnas con el acomodo del Excel (COLUMNAS_HOJA, 23-sep) */}
            {hojasDeColumnas.map((cols, h) => (
              <div key={h} className={`hoja-bloques${hoja.camioneta ? ' hoja-bloques--camioneta' : ''}${hoja.con_llegada ? ' hoja-bloques--llegada' : ''}`}>
                {cols.map((col, i) => (
                  <div key={i} className="hoja-columna">
                    {col.map(b => {
                      const visibles = b.renglones.filter(r => coincidePan(buscado, r.producto, r.item_code));
                      if (!visibles.length) return null;
                      return (
                      <div key={b.categoria} className="hoja-bloque">
                        <h3>{b.categoria}</h3>
                        <table className="hoja-tabla">
                          <thead>
                            <tr>
                              <th>CLAVE</th><th>PRODUCTO</th><th>$</th><th>PEDIDO</th><th>ENVIADO</th>
                              {hoja.con_llegada && <th>LLEGÓ</th>}
                              {hoja.camioneta && (<><th>MERMA</th><th>VENDIDO</th></>)}
                              <th>IMPORTE</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visibles.map(r => {
                              const enviadoActual = r.item_code in captura ? cantidad(captura[r.item_code]) : r.enviado;
                              const mermaActual = r.item_code in capturaMerma ? cantidad(capturaMerma[r.item_code]) : r.merma;
                              // se cobra lo VENDIDO (23-sep: en camioneta IMPORTE enseñaba enviado × $), y se
                              // ve al teclear la merma. Cliente/sucursal no tienen merma: vendido = enviado.
                              // 30-sep: solo MERMA (merma y regreso eran lo mismo)
                              const vendido = enviadoActual - mermaActual;
                              // 08-oct: ENVIADO contra PEDIDO — ámbar si faltó, verde si cuadra, azul si de más
                              const color = estadoEnviado(r.pedido, enviadoActual);
                              return (
                                <tr key={r.item_code} className={!r.pedido && !enviadoActual ? 'hoja-fila--sin-pedido' : undefined}>
                                  <td className="hoja-celda--clave">{r.item_code}</td>
                                  <td>{r.producto}</td>
                                  <td className="hoja-celda--num">{pesos(r.precio)}</td>
                                  <td className="hoja-celda--num">{numero(r.pedido, 0)}</td>
                                  <td>
                                    <div className="hoja-enviado">
                                    <input
                                      type="number"
                                      min={0}
                                      className={color ? `hoja-input--${color}` : undefined}
                                      aria-label={`Enviado ${r.producto}`}
                                      title={r.de_bolillo ? 'Sale de las tandas: se captura en «Bolillo»' : undefined}
                                      value={captura[r.item_code] ?? String(r.enviado)}
                                      disabled={enviadoFijo || ocupado || r.de_bolillo}
                                      onChange={e => setBorrador(b => conTecleado(b, fecha, hoja.destino, 'enviado', r.item_code, e.target.value))}
                                      onFocus={() => setFocoPan(r.item_code)}
                                      onBlur={() => setFocoPan('')}
                                    />
                                    {focoPan === r.item_code && (() => {
                                      // Ex = nuevas + lo que ESTA camioneta regresó ayer − lo tecleado. Lo guardado va neto (así lo suma
                                      // el servidor en `enviado`); lo tecleado NO se recorta a 0: se comía las de ayer (1 + 1 decía Ex:1)
                                      const deAyer = r.regreso_ayer ?? 0;
                                      const q0 = quedanDe(hoja.existencia?.[r.item_code], Math.max(0, r.enviado - deAyer), enviadoActual - deAyer);
                                      const q = typeof q0 === 'number' ? q0 - (enOtros[r.item_code] ?? 0) : q0;
                                      if (q === null) return null;
                                      return (
                                        <span className={'hoja-quedan' + (q === 'sin' || q < 0 ? ' hoja-quedan--falta' : '')} role="status"
                                          title={q === 'sin' ? 'Existencia: todavía no se captura lo realizado' : 'Existencia: lo que queda por repartir'}>
                                          {q === 'sin' ? 'Ex:—' : `Ex:${q}`}
                                        </span>
                                      );
                                    })()}
                                    </div>
                                  </td>
                                  {/* 20-oct: LLEGÓ lo anota el destino en Mi cuenta; aquí solo se ve. Contra lo
                                      GUARDADO (no lo tecleado): es lo que el destino vio. Solo auditoría. */}
                                  {hoja.con_llegada && (() => {
                                    if (r.llego == null) return <td className="hoja-celda--num hoja-llego">—</td>;
                                    const dif = estadoEnviado(r.enviado, r.llego);
                                    return (
                                      <td className={`hoja-celda--num hoja-llego${r.llego_supuesto ? ' hoja-llego--supuesto' : dif && dif !== 'exacto' ? ` hoja-llego--${dif}` : ''}`}
                                        title={r.llego_supuesto ? 'No lo anotó: se tomó lo enviado' : r.llego !== r.enviado ? `Enviado ${r.enviado}, le llegó ${r.llego}` : undefined}>
                                        {numero(r.llego, 0)}{r.llego_supuesto && ' *'}
                                      </td>
                                    );
                                  })()}
                                  {hoja.camioneta && (
                                    <>
                                      <td>
                                        {mermaAbierta && r.enviado > 0 ? (
                                          <input
                                            type="number"
                                            min={0}
                                            aria-label={`Merma ${r.producto}`}
                                            value={capturaMerma[r.item_code] ?? String(r.merma)}
                                            onChange={e => setBorrador(b => conTecleado(b, fecha, hoja.destino, 'merma', r.item_code, e.target.value))}
                                          />
                                        ) : numero(r.merma, 0)}
                                      </td>
                                      <td className="hoja-celda--num">{numero(vendido, 0)}</td>
                                    </>
                                  )}
                                  <td className={`hoja-celda--num hoja-celda--importe${vendido * r.precio > 0 ? ' hoja-celda--cobra' : ''}`}>{pesos(vendido * r.precio)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            ))}

            {hoja.camioneta && (
              <div className="hoja-resumen-camioneta">
                <div><span>Venta</span><strong>{pesos(hoja.total)}</strong></div>
                {/* Comisión partida en dos renglones (Diemar 22-sep, addendum
                    fix round 1): solo de DESPLIEGUE — la autoridad sigue
                    siendo `hoja.comision` del servidor; aquí nada más se
                    reparte lo que ya vino (10% variable + cuota fija). Sin
                    venta no hay comisión que repartir: no se pintan las dos
                    líneas. */}
                {hoja.comision > 0 && (
                  <>
                    {/* con la excepción la comisión viene topada a lo vendido: el 10% sale del sueldo completo */}
                    <div><span>Comisión 10%</span><strong>{pesos(hoja.comision + (hoja.a_favor ?? 0) - COMISION_FIJA)}</strong></div>
                    <div><span>Cuota fija</span><strong>{pesos(COMISION_FIJA)}</strong></div>
                  </>
                )}
                <div><span>Se debe</span><strong>{pesos(hoja.se_debe)}</strong></div>
                {(hoja.a_favor ?? 0) > 0 && (
                  <p className="hoja-dia__aviso hoja-dia__aviso--a-favor" role="note">
                    La comisión ({pesos(hoja.comision + hoja.a_favor)}) rebasa la venta ({pesos(hoja.total)}):
                    la panadería le debe {pesos(hoja.a_favor)} a {hoja.destino}. Págalo por nómina.
                  </p>
                )}
              </div>
            )}

            {porDepartamento.length > 0 && (
              <table className="hoja-deptos" aria-label="Totales por departamento">
                <thead>
                  <tr><th>DEPARTAMENTO</th><th>PEDIDO (PZ)</th><th>ENVIADO (PZ)</th><th>IMPORTE</th></tr>
                </thead>
                <tbody>
                  {porDepartamento.map(d => (
                    <tr key={d.departamento}>
                      <td>{d.departamento}</td>
                      <td className="hoja-celda--num">{numero(d.pedido, 0)}</td>
                      <td className="hoja-celda--num">{numero(d.enviado, 0)}</td>
                      <td className="hoja-celda--num">{pesos(d.importe)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="hoja-dia__total">
              <span>{hoja.camioneta ? 'Total enviado' : 'Total'}</span>
              <strong>{pesos(total)}</strong>
            </div>

            {pctDescuento > 0 && (
              <div className="hoja-resumen-camioneta" aria-label="Descuento">
                <div><span>Descuento {numero(pctDescuento * 100, 0)}%</span><strong>−{pesos(cobro.descuento)}</strong></div>
                <div><span>Se debe</span><strong>{pesos(cobro.seDebe)}</strong></div>
              </div>
            )}

            {!cobrado && etapa === '' && (
              <div className="hoja-dia__acciones">
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={guardar} disabled={ocupado}>
                  Guardar
                </button>
                {botonTicket}
                <button type="button" className="hoja-btn hoja-btn--primario" onClick={() => setAccion(hoja.camioneta ? 'envio' : 'cobrar')} disabled={ocupado}>
                  {hoja.camioneta ? 'Confirmar envío' : 'Confirmar y cobrar'}
                </button>
              </div>
            )}

            {!cobrado && etapa === 'enviado' && (
              <div className="hoja-dia__acciones">
                <p className="hoja-dia__aviso">En ruta: esperando que {hoja.destino} capture lo que regresa.</p>
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={reabrirEnvio} disabled={ocupado}>
                  Reabrir envío
                </button>
                {botonTicket}
              </div>
            )}

            {cobrado && <div className="hoja-dia__acciones">{botonTicket}</div>}

            {mermaAbierta && (
              <div className="hoja-dia__acciones">
                {paso3Pendiente.length > 0 && <p className="hoja-dia__aviso">Guarda los cambios antes de cobrar.</p>}
                <button type="button" className="hoja-btn hoja-btn--secundario" onClick={guardarPaso3} disabled={ocupado || !paso3Pendiente.length}>
                  Guardar
                </button>
                {botonTicket}
                <button type="button" className="hoja-btn hoja-btn--primario" onClick={() => setAccion('cobrar')} disabled={ocupado || paso3Pendiente.length > 0}>
                  Confirmar y cobrar
                </button>
              </div>
            )}
          </section>
        )}

        {accion && hoja && (
          <ConfirmModal
            title={accion === 'envio' ? 'Confirmar envío' : accion === 'corregir' ? 'Corregir cobro' : 'Cobrar destino'}
            description={accion === 'envio'
              ? `¿Confirmar lo que se lleva ${hoja.destino}? Lo enviado queda fijo y ${hoja.destino} ya podrá capturar lo que regresa.`
              : accion === 'corregir'
              ? `Se cancela la factura ${hoja.factura?.name} por ${pesos(hoja.factura?.grand_total ?? 0)}. ${hoja.destino} vuelve a captura y hay que cobrar otra vez.`
              // camioneta: lo que se debe (vendido − comisión) del servidor, con la merma ya guardada
              : pctDescuento > 0
              ? `¿Cobrar ${pesos(cobro.seDebe)} a ${hoja.destino}? Total ${pesos(total)} menos ${numero(pctDescuento * 100, 0)}% de descuento (${pesos(cobro.descuento)}). Se genera la factura.`
              : `¿Cobrar ${pesos(hoja.camioneta ? hoja.se_debe : total)} a ${hoja.destino}? Se genera la factura.`
                + ((hoja.a_favor ?? 0) > 0 ? ` La panadería le debe ${pesos(hoja.a_favor)} a ${hoja.destino} (por nómina).` : '')}
            subdescription={undefined}
            icon={undefined}
            iconStyle={undefined}
            confirmLabel={accion === 'envio' ? 'Confirmar envío' : accion === 'corregir' ? 'Cancelar factura' : 'Cobrar'}
            confirmClassName={undefined}
            confirmStyle={undefined}
            loading={ocupado}
            error={undefined}
            onFallback={undefined}
            fallbackLabel={undefined}
            fallbackDescription={undefined}
            passwordPrompt={undefined}
            onConfirm={{ envio: confirmarEnvio, corregir, cobrar }[accion]}
            onCancel={() => setAccion(null)}
          />
        )}

        <ModalError isOpen={Boolean(error)} message={error} onClose={() => setError('')} />
      </div>
    </Layout>
  );
}
