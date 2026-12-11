// src/components/VistaBolillo.tsx
// Vista «Bolillo» de la Hoja del día (08-oct): la pestaña BOLILLO del Excel en el sistema.
// Solo el destino elegido en el selector (Diemar 08-oct). 09-oct, como su hoja en papel: dos
// tablas, PEDIDO (fijo, del Excel) y ENVIADO (lo único que se teclea), sin hora ni tipo de
// tanda, sin «+ tanda», y TOTALES en piezas. Camioneta: la bolsa común y lo que se lleva. El ENVIADO de esos 4 panes
// lo calcula el servidor (Σ salió; 14-oct: todo en piezas); aquí solo se teclean cantidades.
// Spec: gestion_panaderia/docs/superpowers/specs/2026-10-08-bolillo-tandas-design.md
import { useEffect, useMemo, useRef, useState } from 'react';
import { escucharRealtime } from '../pedido-vivo/realtime';
import { esFallaTransitoria } from '../../../compartido/utils/errorFrappe';
import ModalError from '../../../compartido/components/modals/ModalError';
import useBorradorLocal from '../../../compartido/hooks/useBorradorLocal';
import { hojaService, type BolilloDia, type ItemBolillo, type Tanda } from '../../../compartido/services/frappeHoja';
import {
  bolilloDe, cambiosBolillo, claveCamioneta, claveTanda, llevaCamioneta, mananaYTarde, partesDe, salioDe, sinDestino, teclearParte, TIPO_TARDE,
  totalesCamionetas, totalesDestino,
  type BorradorBolillo, type Partes, type TecleadoBolillo, type TotalBolillo,
} from './bolilloDia';
import { estadoEnviado } from '../../../compartido/utils/hojaDia';
import { numero } from '../../../compartido/utils/formato';

const NOMBRE: Record<string, string> = { '3001': 'BOLILLO', '3002': 'TELERA', '3003': 'MINI', '3004': 'BAGUET' };
// 09-oct: como la hoja en papel de Diemar
const TITULO: Record<string, string> = { '3001': 'Bolillo', '3002': 'Telera', '3003': 'Mini Bolillo', '3004': 'Baguets' };
const SIN_CAMBIOS = { tandas: [], camionetas: [] };

function Encabezado({ items }: { items: ItemBolillo[] }) {
  return (
    <thead>
      <tr>{items.map(it => <th key={it.item_code} className="hoja-celda--num">{TITULO[it.item_code] ?? it.item_code}</th>)}</tr>
    </thead>
  );
}

/** TOTALES en piezas (14-oct: el servidor ya lo manda todo en piezas). En ENVIADO, con el color contra el pedido. */
function Totales({ items, totales, enviado }: { items: ItemBolillo[]; totales: Record<string, TotalBolillo>; enviado?: boolean }) {
  return (
    <tfoot>
      <tr className="bolillo__fila-total">
        {items.map(it => {
          const t = totales[it.item_code];
          const n = enviado ? t.piezas : t.pedidoPiezas;
          const estado = enviado ? estadoEnviado(t.pedidoPiezas, t.piezas) : null;
          return (
            <td key={it.item_code} className="hoja-celda--num">
              <span className={estado ? `bolillo__total bolillo__total--${estado}` : 'bolillo__total'}>{numero(n, 0)}</span>
            </td>
          );
        })}
      </tr>
    </tfoot>
  );
}

/** PEDIDO del Excel, fijo: una fila por tanda, sin hora ni tipo; vacío donde no se pidió. */
function TablaPedido({ nombre, tandas, items, totales }: { nombre: string; tandas: Tanda[]; items: ItemBolillo[]; totales: Record<string, TotalBolillo> }) {
  return (
    <table className="hoja-tabla bolillo__tabla bolillo__tabla--pedido" aria-label={`Pedido ${nombre}`}>
      <caption>PEDIDO</caption>
      <Encabezado items={items} />
      <tbody>
        {tandas.map(t => (
          // 16-oct: la TARDE no trae pedido; se rotula aquí para que se vea cuál fila es
          t.tipo === TIPO_TARDE
            ? <tr key={t.tanda} className="bolillo__fila--tarde"><td colSpan={items.length} className="bolillo__tarde">TARDE</td></tr>
            : <tr key={t.tanda}>
              {items.map(it => {
                const n = t.celdas[it.item_code]?.pedido ?? 0;
                return <td key={it.item_code} className="hoja-celda--num">{n ? numero(n, 0) : ''}</td>;
              })}
            </tr>
        ))}
      </tbody>
      <Totales items={items} totales={totales} />
    </table>
  );
}

interface PropsCasilla {
  label: string; valor: string; total: number; partes: Partes | null; estado: string; disabled: boolean;
  onTeclear: (v: string) => void; onParte: (parte: keyof Partes, v: string) => void;
}

/** 14-oct (Diemar: «tienen una hueva que ni sumar»): bolillo y telera en dos casillas,
 *  CHAROLAS y SUELTAS, y abajo el total en piezas que saca el sistema (lo que se cobra),
 *  pintado contra el pedido. Mini y baguet no van por charola: una casilla de piezas. */
function Casilla({ label, valor, total, partes, estado, disabled, onTeclear, onParte }: PropsCasilla) {
  const num = { type: 'number', min: 0, step: 'any', inputMode: 'decimal', disabled } as const;
  if (!partes) {
    return <input {...num} aria-label={label} className={`bolillo__input${estado ? ` hoja-input--${estado}` : ''}`}
      value={valor} onChange={e => onTeclear(e.target.value)} />;
  }
  return (
    <div className="bolillo__partes">
      <label className="bolillo__parte">
        <span>ch</span>
        <input {...num} aria-label={`${label} charolas`} className="bolillo__input" value={partes.charolas}
          onChange={e => onParte('charolas', e.target.value)} />
      </label>
      <label className="bolillo__parte">
        <span>pz</span>
        <input {...num} aria-label={`${label} sueltas`} className="bolillo__input" value={partes.sueltas}
          onChange={e => onParte('sueltas', e.target.value)} />
      </label>
      <output aria-label={label} className={`bolillo__suma${estado ? ` bolillo__total--${estado}` : ''}`}>
        = {numero(total, 0)} pz
      </output>
    </div>
  );
}

export default function VistaBolillo({ fecha, destino }: { fecha: string; destino: string }) {
  const [dia, setDia] = useState<BolilloDia | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [sinRed, setSinRed] = useState(false);       // 11-dic (2b): el último «Guardar» no llegó por red
  // lo tecleado sin guardar, por fecha, en IndexedDB (como la Captura): recargar no lo tira
  const [borrador, setBorrador] = useState<BorradorBolillo>({});
  useBorradorLocal('bolillo-dia', Object.keys(borrador).length ? borrador : null, setBorrador);
  const tecleado: TecleadoBolillo = useMemo(() => borrador[fecha] ?? {}, [borrador, fecha]);
  // cambiar de fecha con una lectura en vuelo no pinta el día viejo (misma guarda que la Hoja)
  const folio = useRef(0);

  useEffect(() => {
    const f = ++folio.current;
    setDia(null);
    hojaService.vistaBolillo(fecha)
      .then(d => { if (folio.current === f) setDia(d); })
      .catch((e: any) => { if (folio.current === f) setError(e?.message || 'No se pudo leer el bolillo'); });
  }, [fecha]);

  // 11-dic (fase 2): una tanda guardada en el pedido en vivo (`pedido_tanda`) cambia el PEDIDO de esta vista al
  // instante: se relee el día (una petición, sin «Cargando»). Lo tecleado vive en el borrador: no se pisa.
  // ponytail: relee por tanda; si Luis teclea muy rápido y estorba, juntar avisos de ~1 s.
  const sitio = dia?.sitio;
  useEffect(() => {
    if (!sitio) return;
    const releer = () => {
      const f = ++folio.current;
      hojaService.vistaBolillo(fecha).then(d => { if (folio.current === f) setDia(d); }).catch(() => { /* el siguiente aviso relee */ });
    };
    return escucharRealtime(sitio, {
      alEvento: (evento, datos) => {
        if (evento === 'pedido_tanda' && (datos as { fecha?: string })?.fecha === fecha) releer();
      },
      alConectar: reconexion => { if (reconexion) releer(); },
      alCaer: () => { /* reconecta solo cada 3 s */ },
    });
  }, [sitio, fecha]);

  const teclear = (k: string, v: string) => setBorrador(b => ({ ...b, [fecha]: { ...(b[fecha] ?? {}), [k]: v } }));
  // una parte (charolas o sueltas) sobre lo VIGENTE del borrador: el total lo saca teclearParte
  const teclearDe = (k: string, guardado: number, porCharola: number) => (parte: keyof Partes, v: string) =>
    setBorrador(b => ({ ...b, [fecha]: teclearParte(b[fecha] ?? {}, k, parte, v, guardado, porCharola) }));
  const partes = (k: string, guardado: number, porCharola: number) =>
    porCharola > 1 ? partesDe(tecleado, k, guardado, porCharola) : null;
  const sel = useMemo(() => (dia && destino ? bolilloDe(dia, destino) : null), [dia, destino]);
  // «Guardar» manda solo lo del destino elegido; lo tecleado de otros espera a que lo elijan
  const cambios = useMemo(() => (dia && sel ? cambiosBolillo({
    items: dia.items, destinos: sel.destino ? [sel.destino] : [],
    camionetas: sel.camioneta ? { tandas: sel.camioneta.tandas, salen: sel.camioneta.salen } : null,
  }, tecleado) : SIN_CAMBIOS), [dia, sel, tecleado]);
  const pendientes = cambios.tandas.length + cambios.camionetas.length;

  const guardar = async () => {
    if (!pendientes) return;
    setOcupado(true);
    try {
      const d = await hojaService.guardarBolillo(fecha, cambios.tandas, cambios.camionetas);
      ++folio.current;                    // una relectura del socket que salió antes no pinta encima de lo guardado
      setDia(d);
      // ya está en el servidor; lo tecleado de OTROS destinos se queda
      setBorrador(b => ({ ...b, [fecha]: sinDestino(b[fecha] ?? {}, destino) }));
      setSinRed(false);
    } catch (e: any) {
      if (esFallaTransitoria(e)) setSinRed(true);     // lo tecleado sigue en el borrador: se reintenta solo
      else setError(e?.message || 'No se guardó el bolillo');
    }
    finally { setOcupado(false); }
  };

  // 2b: sin red, reintento c/5 s del mismo «Guardar» (destino elegido) hasta que entre o ya no haya cambios
  const reintentar = useRef(() => { /* se llena abajo */ });
  reintentar.current = () => { if (!ocupado) guardar(); };
  useEffect(() => {
    if (!sinRed) return;
    if (!pendientes) { setSinRed(false); return; }
    const id = setInterval(() => reintentar.current(), 5_000);
    return () => clearInterval(id);
  }, [sinRed, pendientes]);

  const modalError = <ModalError isOpen={Boolean(error)} message={error} onClose={() => setError('')} />;
  if (!dia) return <>{!error && <p className="bolillo__vacio">Cargando el bolillo…</p>}{modalError}</>;
  if (!dia.destinos.length && !dia.camionetas) {
    return (
      <p className="bolillo__vacio">
        El pedido de este día no trae la pestaña BOLILLO. Reimporta el Excel del día en «Pedido del día».
      </p>
    );
  }
  if (!destino) return <p className="bolillo__vacio">Elige un destino para capturar su bolillo.</p>;
  if (!sel) {
    return (
      <p className="bolillo__vacio">
        {destino} no lleva bolillo por tandas: su bolillo se captura en «Captura».
      </p>
    );
  }
  const items = dia.items;

  return (
    <section className="bolillo">
      {sinRed && (
        <div className="hoja-sin-red" role="alert">
          ⚠ Sin conexión: el bolillo tecleado NO se ha guardado. Se reintenta solo — no cierres esta pantalla.
        </div>
      )}
      <div className="bolillo__barra">
        <p>Se teclea solo lo <strong>ENVIADO</strong>. Bolillo y telera: charolas (<strong>CH</strong>) + sueltas (<strong>PZ</strong>); el sistema saca el total en piezas.</p>
        <button type="button" className="hoja-btn hoja-btn--primario" onClick={guardar} disabled={!pendientes || ocupado}>
          Guardar{pendientes ? ` (${pendientes})` : ''}
        </button>
      </div>

      {sel.destino && (() => {
        const d = sel.destino;
        const totales = totalesDestino(d.destino, d.tandas, items, tecleado);
        // 16-oct: mañana + tarde = total, solo los panes que llevan algo en la tarde
        const mt = mananaYTarde(d.destino, d.tandas, items, tecleado);
        const conTarde = items.filter(it => mt[it.item_code].tarde > 0);
        return (
          <article className="bolillo__tarjeta">
            <header className="bolillo__cabecera">
              <h3>{d.destino}</h3>
              {d.cobrado && <span className="hoja-badge hoja-badge--verde">Cobrado</span>}
              {d.cerrado && !d.cobrado && <span className="hoja-badge">Ya salió · «Reabrir envío» en la Captura para corregir</span>}
            </header>
            <div className="bolillo__par">
              <TablaPedido nombre={d.destino} tandas={d.tandas} items={items} totales={totales} />
              <table className="hoja-tabla bolillo__tabla bolillo__tabla--enviado" aria-label={`Enviado ${d.destino}`}>
                <caption>ENVIADO</caption>
                <Encabezado items={items} />
                <tbody>
                  {d.tandas.map(t => (
                    <tr key={t.tanda} className={t.tipo === TIPO_TARDE ? 'bolillo__fila--tarde' : undefined}>
                      {items.map(it => {
                        const k = claveTanda(d.destino, t.tanda, it.item_code);
                        const pedido = t.celdas[it.item_code]?.pedido ?? 0;
                        const guardado = t.celdas[it.item_code]?.salio ?? 0;
                        return (
                          <td key={it.item_code} className="bolillo__celda">
                            <Casilla
                              label={`${d.destino} tanda ${t.tanda} ${NOMBRE[it.item_code] ?? it.item_code}`}
                              valor={k in tecleado ? tecleado[k] : String(guardado)}
                              total={salioDe(tecleado, d.destino, t, it.item_code)}
                              partes={partes(k, guardado, it.por_charola)}
                              estado={estadoEnviado(pedido, salioDe(tecleado, d.destino, t, it.item_code)) ?? ''}
                              disabled={d.cobrado || d.cerrado || ocupado}
                              onTeclear={v => teclear(k, v)} onParte={teclearDe(k, guardado, it.por_charola)}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <Totales items={items} totales={totales} enviado />
              </table>
            </div>
            {conTarde.length > 0 && (
              <p className="bolillo__nota" aria-label="Mañana y tarde">
                {conTarde.map(it => {
                  const { manana, tarde } = mt[it.item_code];
                  return <span key={it.item_code} className="bolillo__mt">
                    {TITULO[it.item_code]}: mañana {numero(manana, 0)} + tarde {numero(tarde, 0)} = <strong>{numero(manana + tarde, 0)} pz</strong>
                  </span>;
                })}
              </p>
            )}
          </article>
        );
      })()}

      {sel.camioneta && (() => {
        const cam = sel.camioneta;
        // el total es de TODAS las camionetas contra la bolsa: así se ve si sobra o falta
        const totales = totalesCamionetas(cam.tandas, cam.todas, items, tecleado);
        return (
          <article className="bolillo__tarjeta">
            <header className="bolillo__cabecera"><h3>CAMIONETAS</h3></header>
            <div className="bolillo__par">
              <TablaPedido nombre="camionetas" tandas={cam.tandas} items={items} totales={totales} />
              {cam.salen.map(c => (
                <table key={c.destino} className="hoja-tabla bolillo__tabla bolillo__tabla--enviado" aria-label={`Enviado ${c.destino}`}>
                  <caption>ENVIADO · {c.destino}{(c.cerrada || c.cobrada) && <small> ({c.cobrada ? 'cobrada' : 'ya salió'})</small>}</caption>
                  <Encabezado items={items} />
                  <tbody>
                    <tr>
                      {items.map(it => {
                        const k = claveCamioneta(c.destino, it.item_code);
                        const guardado = llevaCamioneta({}, c, it.item_code);
                        return (
                          <td key={it.item_code} className="bolillo__celda">
                            <Casilla
                              label={`${c.destino} ${NOMBRE[it.item_code] ?? it.item_code}`}
                              valor={k in tecleado ? tecleado[k] : String(guardado)}
                              total={llevaCamioneta(tecleado, c, it.item_code)}
                              partes={partes(k, guardado, it.por_charola)} estado=""
                              disabled={c.cerrada || c.cobrada || ocupado}
                              onTeclear={v => teclear(k, v)} onParte={teclearDe(k, guardado, it.por_charola)}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                  <Totales items={items} totales={totales} enviado />
                </table>
              ))}
            </div>
            <p className="bolillo__nota">TOTALES de ENVIADO: todas las camionetas juntas contra la bolsa.</p>
          </article>
        );
      })()}
      {modalError}
    </section>
  );
}
