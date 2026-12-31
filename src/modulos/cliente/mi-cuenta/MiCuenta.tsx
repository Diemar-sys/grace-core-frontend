// src/pages/MiCuenta.tsx
// 16-oct (Diemar): la ÚNICA pantalla del nivel Cliente (Alejandro, Puerta Real +
// Panquelería). Ve lo suyo y nada más: lo que pidió, lo que se le envió, lo que se le
// facturó y lo que debe. Solo lectura; los $ son los que se le cobran (nunca costos).
// Quién es lo dice la sesión en el servidor: aquí no se elige cliente.
// Tablero (Diemar, misma tarde): lado carbón con su nombre y menú, tarjetas de cifras,
// barras de pedido contra lo que se mandó y dona de lo pagado. Gráficas en SVG/CSS, sin librería.
// 20-oct (Diemar): LO ÚNICO que escribe: en «Ver pan» anota, pan por pan, cuánto le LLEGÓ
// (acumulado del día; el pan llega en varias entregas) mientras el día siga abierto (09-nov: lo
// cierra Luis, ya no las 19:00). Lo que no anote se toma como lo que se mandó. Solo auditoría.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, ClipboardPen, LayoutDashboard, Receipt, ShoppingBasket, Truck } from 'lucide-react';
import Layout from '../../../app/Layout';
import useBorradorLocal from '../../../compartido/hooks/useBorradorLocal';
import { auth } from '../../../compartido/services/frappeAuth';
import { fechaCorta, fechaLarga, hastaFinDeMes, hoyISO, rangoFechas } from '../../../compartido/utils/hora';
import { numero, pesos } from '../../../compartido/utils/formato';
import { coincidePan, normalizarBusqueda } from '../../../compartido/utils/buscarPan';
import { estadoEnviado } from '../../../compartido/utils/hojaDia';
import { escucharRealtime } from '../../operaciones/pedido-vivo/realtime';
import { clienteService, type DetallePedido, type MiCuenta as Cuenta, type RenglonFactura, type RenglonPedido } from './frappeCliente';
import '../../../compartido/styles/global.css';
import './MiCuenta.css';

const inicioDeMes = (hoy: string) => `${hoy.slice(0, 8)}01`;

/** Totales del periodo, una pasada por las facturas. */
export function totalesFacturas(facturas: Cuenta['facturas']) {
  return facturas.reduce((t, f) => ({ total: t.total + f.total, pagado: t.pagado + f.pagado, debe: t.debe + f.debe }),
    { total: 0, pagado: 0, debe: 0 });
}

/** % pagado de lo facturado (0–100, entero). Sin facturas: 0. */
export const pctPagado = (t: { total: number; pagado: number }) =>
  t.total > 0 ? Math.round(Math.min(t.pagado / t.total, 1) * 100) : 0;

/** Lo facturado por día, partido en pagado y lo que se debe. Map, una pasada, O(n). */
export function facturadoPorDia(facturas: Cuenta['facturas']) {
  const dias = new Map<string, { fecha: string; pagado: number; debe: number }>();
  for (const f of facturas) {
    const d = dias.get(f.fecha) ?? { fecha: f.fecha, pagado: 0, debe: 0 };
    d.pagado += f.pagado; d.debe += f.debe;
    dias.set(f.fecha, d);
  }
  return [...dias.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Tope «redondo» del eje (1, 2 o 5 × 10ⁿ) para que las rayas caigan en números legibles. */
export function techo(max: number) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 5, 10].find(k => k * p >= max) ?? 10) * p;
}

/** Cuánto de lo pedido llegó, por día (0–100; lo de más se topa a 100). Sin pedido: null. */
export const surtido = (piezas: number, enviado: number) =>
  piezas > 0 ? Math.round(Math.min(enviado / piezas, 1) * 100) : null;

/** Lo tecleado que cambia lo guardado, listo para mandar. Vacío o no entero ≥ 0 = no va. O(n). */
export function llegadasCambiadas(renglones: RenglonPedido[], tecleado: Record<string, string>) {
  const cambios: { item_code: string; llego: number }[] = [];
  for (const r of renglones) {
    const t = tecleado[r.item_code];
    if (t === undefined || t.trim() === '') continue;
    const n = Number(t);
    if (Number.isInteger(n) && n >= 0 && n !== r.llego) cambios.push({ item_code: r.item_code, llego: n });
  }
  return cambios;
}

/** Cada minuto se relee el día abierto: Héctor va subiendo lo que se mandó. */
// 02-nov (Diemar): un renglón por ENVÍO (folio), no por producto; el más reciente arriba. Por folio y no
// por fecha: el mismo día puede haber dos (Puerta Real y Panquelería). Map, O(n).
export function enviosAgrupados(envios: Cuenta['envios']) {
  const porFolio = new Map<string, { envio: string; fecha: string; almacenes: Set<string>; renglones: Cuenta['envios'] }>();
  for (const e of envios) {
    const g = porFolio.get(e.envio);
    if (g) { g.renglones.push(e); g.almacenes.add(e.almacen); }
    else porFolio.set(e.envio, { envio: e.envio, fecha: e.fecha, almacenes: new Set([e.almacen]), renglones: [e] });
  }
  return [...porFolio.values()].reverse();
}

const RELEER_MS = 60_000;

const pesosCorto = (n: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Color de «Te llegó» contra lo mandado (29-oct, como la Hoja): solo falta o de más; vacío, sin color. */
export function claseLlego(enviado: number, llego: string): 'falta' | 'demas' | 'nada' {
  if (llego.trim() === '') return 'nada';
  const n = Number(llego);
  if (!Number.isFinite(n) || n === enviado) return 'nada';
  return n < enviado ? 'falta' : 'demas';
}

const SECCIONES = [
  { id: 'resumen', titulo: 'Resumen', Icono: LayoutDashboard },
  { id: 'facturas', titulo: 'Facturas', Icono: Receipt },
  { id: 'pedidos', titulo: 'Pedidos', Icono: ShoppingBasket },
  { id: 'envios', titulo: 'Envíos', Icono: Truck },
] as const;
type Seccion = typeof SECCIONES[number]['id'];
// Cortesía: a quién se le enseña el botón. La defensa es `CLIENTE_DESTINO` en pedido_vivo.py (mismas dos llaves).
const CAPTURAN_PEDIDO = new Set(['DELI', 'ALEJANDRO TORRES']);

function iniciales(nombre: string) {
  const p = nombre.split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?';
}

/** Dona pagado/pendiente: un círculo SVG con el trazo del % (r = 15.9155 → perímetro 100). */
function Dona({ pct }: { pct: number }) {
  return (
    <svg viewBox="0 0 36 36" className="mc-dona" role="img" aria-label={`Pagado ${pct}%`}>
      <circle cx="18" cy="18" r="15.9155" className="mc-dona-fondo" />
      <circle cx="18" cy="18" r="15.9155" className="mc-dona-pagado" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset="25" />
      <text x="18" y="18.5" textAnchor="middle" className="mc-dona-txt">{pct}%</text>
      <text x="18" y="23.5" textAnchor="middle" className="mc-dona-sub">pagado</text>
    </svg>
  );
}

export default function MiCuenta() {
  const hoy = hoyISO();
  const [desde, setDesde] = useState(inicioDeMes(hoy));
  const [hasta, setHasta] = useState(hoy);
  const navigate = useNavigate();
  const [seccion, setSeccion] = useState<Seccion>('resumen');
  const [cuenta, setCuenta] = useState<Cuenta | null>(null);
  const [error, setError] = useState('');
  const [dia, setDia] = useState('');
  const [detalle, setDetalle] = useState<DetallePedido | null>(null);
  const [tecleado, setTecleado] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  // 29-oct: buscador del pan del día; solo filtra lo que se pinta
  const [busqueda, setBusqueda] = useState('');
  // 29-oct: qué se cobró en una factura (como el cobro de B2B); `facturaPedida` descarta la respuesta vieja
  const [factura, setFactura] = useState('');
  const [productos, setProductos] = useState<RenglonFactura[] | null>(null);
  const facturaPedida = useRef('');
  // FE-M5: lo mismo para el día. Con red lenta (celular): toca A, toca B, llega B y luego A →
  // encabezado de B con el pan de A, y «Te llegó» se guardaba con fecha B. Respuesta de otro día = se tira.
  const diaPedido = useRef('');
  const [envioAbierto, setEnvioAbierto] = useState('');
  const buscado = normalizarBusqueda(busqueda);
  const usuario = auth.getUser();

  const cargar = useCallback(async () => {
    setError('');
    try { setCuenta(await clienteService.miCuenta(desde, hasta)); }
    catch (e: any) { setError(e?.message || 'No se pudo cargar tu cuenta'); }
  }, [desde, hasta]);
  useEffect(() => { cargar(); }, [cargar]);

  const abrirDia = async (fecha: string) => {
    setTecleado({});
    if (dia === fecha) { diaPedido.current = ''; setDia(''); setDetalle(null); return; }
    diaPedido.current = fecha; setDia(fecha); setDetalle(null);
    try {
      const r = await clienteService.miPedido(fecha);
      if (diaPedido.current === fecha) setDetalle(r);
    }
    catch (e: any) { setError(e?.message || 'No se pudo cargar el pedido'); }
  };

  const abrirFactura = async (nombre: string) => {
    const nueva = factura === nombre ? '' : nombre;
    facturaPedida.current = nueva; setFactura(nueva); setProductos(null);
    if (!nueva) return;
    try {
      const r = await clienteService.miFactura(nueva);
      if (facturaPedida.current === nueva) setProductos(r);
    } catch (e: any) { setError(e?.message || 'No se pudo cargar la factura'); }
  };

  // Releer solo mientras se pueda anotar; lo tecleado vive aparte y no se pisa.
  const abierta = !!detalle?.abierta;
  useEffect(() => {
    if (!dia || !abierta) return;
    const id = setInterval(() => {
      if (document.hidden) return; // 29-oct: pestaña escondida o celular bloqueado: no pregunta
      clienteService.miPedido(dia).then(r => { if (diaPedido.current === dia) setDetalle(r); }).catch(() => { /* ponytail: el siguiente minuto reintenta */ });
    }, RELEER_MS);
    return () => clearInterval(id);
  }, [dia, abierta]);

  // 11-dic (fase 3): lo que matriz guarda en la Hoja (ENVIADO) llega al instante por el socket; el minuto de arriba
  // queda de respaldo. El aviso solo trae la fecha: se relee SU día (lo tecleado vive aparte y no se pisa).
  const sitio = detalle?.sitio;
  useEffect(() => {
    if (!sitio || !dia) return;
    const releer = () => clienteService.miPedido(dia).then(r => { if (diaPedido.current === dia) setDetalle(r); })
      .catch(() => { /* ponytail: sin red, el minuto o la reconexión lo vuelven a pedir */ });
    return escucharRealtime(sitio, {
      // también el renglón del día de arriba («Se mandó (pz)»): si no, dice 0 con el detalle ya lleno
      alEvento: (evento, datos) => { if (evento === 'mi_pedido_cambio' && (datos as { fecha?: string })?.fecha === dia) { releer(); cargar(); } },
      alConectar: reconexion => { if (reconexion) releer(); },
      alCaer: () => { /* reconecta solo cada 3 s */ },
    });
  }, [sitio, dia, cargar]);

  // 09-nov (Diemar): lo tecleado en «Te llegó» se respalda en IndexedDB (por usuario y día) mientras
  // el día siga abierto: cerrar la pestaña o quedarse sin luz ya no lo tira. Guardar lo borra.
  const { restaurado } = useBorradorLocal(dia && abierta ? `mi-llegada|${dia}` : null,
    Object.keys(tecleado).length ? tecleado : null, setTecleado);
  const cambios = detalle ? llegadasCambiadas(detalle.renglones, tecleado) : [];
  const guardarLlegada = async () => {
    if (!cambios.length) return;
    setGuardando(true); setError('');
    try {
      const r = await clienteService.confirmarLlegada(dia, cambios);
      if (diaPedido.current === dia) { setDetalle(r); setTecleado({}); }
    }
    catch (e: any) { setError(e?.message || 'No se pudo guardar lo que llegó'); }
    finally { setGuardando(false); }
  };

  const t = totalesFacturas(cuenta?.facturas ?? []);
  const llego = (cuenta?.pedidos ?? []).reduce((s, p) => s + p.enviado, 0);
  const nombre = cuenta?.cliente || usuario?.fullName || 'Mi cuenta';

  return (
    <Layout>
      <div className="mc">
        <div className="mc-panel">
          <aside className="mc-lado">
            <span className="mc-avatar">{iniciales(nombre)}</span>
            <strong className="mc-nombre">{nombre}</strong>
            <span className="mc-correo">{usuario?.email}</span>
            <nav className="mc-menu" aria-label="Secciones">
              {SECCIONES.map(({ id, titulo, Icono }) => (
                <button key={id} type="button" className={`mc-menu-btn${seccion === id ? ' mc-menu-btn--activo' : ''}`}
                  aria-current={seccion === id ? 'page' : undefined} onClick={() => setSeccion(id)}>
                  <Icono size={18} /> {titulo}
                </button>
              ))}
              {cuenta && CAPTURAN_PEDIDO.has(cuenta.cliente) && (
                <button type="button" className="mc-menu-btn" onClick={() => navigate('/pedido-vivo')}>
                  <ClipboardPen size={18} /> Pedido en vivo
                </button>
              )}
              {/* 31-dic: Alejandro corta su caja. Cortesía: el servidor exige el rol «Corte de Caja» y le da solo la suya */}
              {usuario?.puedeCorte && (
                <button type="button" className="mc-menu-btn" onClick={() => navigate('/consultas/pos')}>
                  <Calculator size={18} /> Ventas y corte
                </button>
              )}
            </nav>
          </aside>

          <main className="mc-main">
            <header className="mc-cabecera">
              <h2>{seccion === 'resumen' ? 'Mi cuenta' : SECCIONES.find(x => x.id === seccion)?.titulo}</h2>
              <div className="mc-filtros">
                <label>Desde <input type="date" value={desde} max={hasta} onChange={e => { setDesde(e.target.value); setHasta(hastaFinDeMes(e.target.value, hasta)); }} /></label>
                <label>Hasta <input type="date" value={hasta} min={desde} onChange={e => setHasta(e.target.value)} /></label>
              </div>
            </header>

            {error && <p className="mc-error" role="alert">{error}</p>}

            {cuenta && seccion === 'resumen' && (() => {
              const dias = facturadoPorDia(cuenta.facturas);
              const tope = techo(dias.reduce((m, d) => Math.max(m, d.pagado + d.debe), 0));
              const pidio = cuenta.pedidos.reduce((x, p) => x + p.piezas, 0);
              const sur = surtido(pidio, llego);
              const maxTramo = Math.max(...cuenta.antiguedad.map(a => a.monto), 0) || 1;
              return (
                <>
                  <section className="mc-cifras">
                    <div className="mc-cifra mc-cifra--marca"><span>Debes hoy</span><strong aria-label="Saldo">{pesos(cuenta.saldo)}</strong><small>toda tu cuenta</small></div>
                    <div className="mc-cifra"><span>Facturado</span><strong>{pesos(t.total)}</strong><small>{rangoFechas(desde, hasta)}</small></div>
                    <div className="mc-cifra"><span>Pagado</span><strong>{pesos(t.pagado)}</strong><small>de lo facturado en el periodo</small></div>
                    <div className="mc-cifra"><span>Surtido</span><strong aria-label="Surtido">{sur === null ? '—' : `${sur}%`}</strong>
                      <small>{numero(llego, 0)} de {numero(pidio, 0)} piezas pedidas</small></div>
                  </section>

                  <section className="mc-fila">
                    <div className="mc-tarjeta">
                      <div className="mc-tarjeta-cabeza">
                        <h3>Lo facturado por día</h3>
                        <span className="mc-leyenda"><i className="mc-punto mc-punto--pagado" />Pagado <i className="mc-punto mc-punto--debe" />Pendiente</span>
                      </div>
                      {dias.length === 0 ? <p className="mc-nota">Sin facturas en el periodo.</p> : (
                        <div className="mc-grafica" role="img" aria-label="Facturado por día">
                          <div className="mc-eje">
                            {[1, 0.75, 0.5, 0.25, 0].map(k => <span key={k}>{pesosCorto(tope * k)}</span>)}
                          </div>
                          <div className="mc-columnas">
                            {dias.map(d => (
                              <div key={d.fecha} className="mc-columna" title={`${fechaLarga(d.fecha)}: ${pesos(d.pagado + d.debe)} (debe ${pesos(d.debe)})`}>
                                <div className="mc-columna-pila">
                                  <span className="mc-seg mc-seg--debe" style={{ height: `${(d.debe / tope) * 100}%` }} />
                                  <span className="mc-seg mc-seg--pagado" style={{ height: `${(d.pagado / tope) * 100}%` }} />
                                </div>
                                <span className="mc-columna-fecha">{fechaCorta(d.fecha)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mc-tarjeta mc-pagado">
                      <h3>Pagado del periodo</h3>
                      <Dona pct={pctPagado(t)} />
                      <ul className="mc-lista">
                        <li><span><i className="mc-punto mc-punto--pagado" />Pagado</span><strong>{pesos(t.pagado)}</strong></li>
                        <li><span><i className="mc-punto mc-punto--debe" />Pendiente</span><strong className={t.debe > 0 ? 'mc-debe' : undefined}>{pesos(t.debe)}</strong></li>
                      </ul>
                      <button type="button" className="mc-btn mc-btn--marca" onClick={() => setSeccion('facturas')}>Ver facturas</button>
                    </div>
                  </section>

                  <section className="mc-fila">
                    <div className="mc-tarjeta">
                      <div className="mc-tarjeta-cabeza">
                        <h3>¿Se te mandó lo que pediste?</h3>
                        <button type="button" className="mc-btn" onClick={() => setSeccion('pedidos')}>Ver pedidos</button>
                      </div>
                      {cuenta.pedidos.length === 0 ? <p className="mc-nota">Sin pedidos en el periodo.</p> : (
                        <ul className="mc-surtido" aria-label="Surtido por día">
                          {[...cuenta.pedidos].reverse().map(p => {
                            const pct = surtido(p.piezas, p.enviado);
                            return (
                              <li key={p.fecha}>
                                <span className="mc-surtido-dia">{fechaCorta(p.fecha)}</span>
                                <span className="mc-pista"><span className="mc-avance" style={{ width: `${pct ?? 0}%` }} /></span>
                                <strong>{pct === null ? '—' : `${pct}%`}</strong>
                                <small>{numero(p.enviado, 0)} / {numero(p.piezas, 0)} pz</small>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="mc-tarjeta">
                      <h3>¿Desde cuándo debes?</h3>
                      <p className="mc-nota">Tu saldo según los días que lleva cada factura.</p>
                      <ul className="mc-tramos" aria-label="Antigüedad del saldo">
                        {cuenta.antiguedad.map((a, i) => (
                          <li key={a.tramo}>
                            <span className="mc-tramo-nombre">{a.tramo}</span>
                            <span className="mc-pista"><span className={`mc-tramo mc-tramo--${i}`} style={{ width: `${(a.monto / maxTramo) * 100}%` }} /></span>
                            <strong>{pesos(a.monto)}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>
                </>
              );
            })()}

            {cuenta && seccion === 'facturas' && (
              <section className="mc-tarjeta">
                {cuenta.facturas.length === 0 ? <p className="mc-nota">Sin facturas en el periodo.</p> : (
                  <div className="mc-scroll"><table className="mc-tabla" aria-label="Facturas">
                    <thead><tr><th>Fecha</th><th>Factura</th><th>Qué</th><th className="mc-num">Total</th><th className="mc-num">Pagado</th><th className="mc-num">Debe</th><th /></tr></thead>
                    {/* 29-oct: la más reciente arriba; «Ver» abre qué se cobró justo debajo, como Pedidos */}
                    <tbody>{[...cuenta.facturas].reverse().map(f => (
                      <Fragment key={f.factura}>
                        <tr>
                          <td>{fechaLarga(f.fecha)}</td><td>{f.factura}</td><td>{f.tipo === 'pan' ? 'Pan' : 'Abarrotes'}</td>
                          <td className="mc-num">{pesos(f.total)}</td><td className="mc-num">{pesos(f.pagado)}</td>
                          <td className={`mc-num${f.debe > 0 ? ' mc-debe' : ''}`}>{pesos(f.debe)}</td>
                          <td><button className="mc-btn" onClick={() => abrirFactura(f.factura)}>{factura === f.factura ? 'Cerrar' : 'Ver'}</button></td>
                        </tr>
                        {factura === f.factura && (
                          <tr className="mc-fila-detalle"><td colSpan={7}><div className="mc-detalle">
                            {!productos ? <p className="mc-nota">Cargando…</p> : (<>
                              <div className="mc-detalle-cabeza"><strong>{f.factura} · {fechaLarga(f.fecha)}</strong></div>
                              <table className="mc-tabla mc-tabla--pan" aria-label={`Factura ${f.factura}`}>
                                <thead><tr><th>Producto</th><th className="mc-num">Cantidad</th><th className="mc-num">Precio</th><th className="mc-num">Importe</th></tr></thead>
                                <tbody>{productos.map((r, i) => (
                                  <tr key={`${r.item_code}-${i}`}>
                                    <td>{r.item_name}</td>
                                    <td className="mc-num">{numero(r.qty, Number.isInteger(r.qty) ? 0 : 2)} {r.uom}</td>
                                    <td className="mc-num mc-precio">{pesos(r.precio)}</td>
                                    <td className="mc-num">{pesos(r.importe)}</td>
                                  </tr>))}
                                </tbody>
                                {/* el total es el de la FACTURA (grand_total), no la suma de lo pintado */}
                                <tfoot><tr className="mc-total"><td colSpan={3}>Total de la factura</td><td className="mc-num">{pesos(f.total)}</td></tr></tfoot>
                              </table>
                            </>)}
                          </div></td></tr>
                        )}
                      </Fragment>))}
                    </tbody>
                    <tfoot><tr className="mc-total"><td colSpan={3}>Total del periodo</td><td className="mc-num">{pesos(t.total)}</td>
                      <td className="mc-num">{pesos(t.pagado)}</td><td className={`mc-num${t.debe > 0 ? ' mc-debe' : ''}`}>{pesos(t.debe)}</td><td /></tr></tfoot>
                  </table></div>
                )}
              </section>
            )}

            {cuenta && seccion === 'pedidos' && (
              <section className="mc-tarjeta">
                {cuenta.pedidos.length === 0 ? <p className="mc-nota">Sin pedidos en el periodo.</p> : (
                  <div className="mc-scroll"><table className="mc-tabla" aria-label="Pedidos">
                    <thead><tr><th>Día</th><th className="mc-num">Pediste (pz)</th><th className="mc-num">Se mandó (pz)</th><th /></tr></thead>
                    {/* 29-oct: el más reciente arriba (el servidor los manda de viejo a nuevo) */}
                    <tbody>{[...cuenta.pedidos].reverse().map(p => (
                      <Fragment key={p.fecha}>
                        <tr>
                          <td>{fechaLarga(p.fecha)}</td><td className="mc-num">{numero(p.piezas, 0)}</td><td className="mc-num">{numero(p.enviado, 0)}</td>
                          <td><button className="mc-btn" onClick={() => abrirDia(p.fecha)}>{dia === p.fecha ? 'Cerrar' : 'Ver pan'}</button></td>
                        </tr>
                        {/* 19-oct: el pan se abre debajo de SU día; al final de la tabla no se veía */}
                        {dia === p.fecha && (
                          <tr className="mc-fila-detalle"><td colSpan={4}><div className="mc-detalle">
                            {!detalle ? <p className="mc-nota">Cargando…</p> : (<>
                              {detalle.abierta && (
                                <p className="mc-nota">Anota cuánto te ha llegado de cada pan en todo el día (no solo esta entrega). Cuando la panadería cierre el día, lo que no anotes se toma como lo que se mandó.</p>
                              )}
                              {detalle.abierta && restaurado && Object.keys(tecleado).length > 0 && (
                                <p className="mc-nota mc-nota--recuperado" role="status">Recuperé lo que habías tecleado y no guardaste. Revísalo y dale «Guardar lo que llegó».</p>
                              )}
                              <div className="mc-detalle-cabeza">
                                <strong>Pan del {fechaLarga(p.fecha)}</strong>
                                <input type="search" className="buscador-pan" placeholder="Buscar pan" aria-label="Buscar pan"
                                  value={busqueda} onChange={e => setBusqueda(e.target.value)} />
                              </div>
                              <table className="mc-tabla mc-tabla--pan" aria-label={`Pedido del ${dia}`}>
                                <thead><tr><th>Pan</th><th className="mc-num">Pediste</th><th className="mc-num">Se mandó</th><th className="mc-num">Te llegó</th><th className="mc-num">Precio</th></tr></thead>
                                <tbody>{detalle.renglones.filter(r => coincidePan(buscado, r.producto, r.item_code)).map(r => (
                                  <tr key={r.item_code}>
                                    <td>{r.producto}</td><td className="mc-num">{numero(r.piezas, 0)}</td>
                                    {/* 29-oct: mismos colores que la Hoja: se mandó contra lo pedido (ámbar falta,
                                        verde cuadra, azul de más) y te llegó contra lo mandado (ámbar / azul) */}
                                    <td className="mc-num"><span className={`mc-cifra-pan mc-dif--${estadoEnviado(r.piezas, r.enviado) ?? 'nada'}`}>{numero(r.enviado, 0)}</span></td>
                                    <td className="mc-num">
                                      {detalle.abierta ? (
                                        <input type="number" min={0} step={1} inputMode="numeric"
                                          className={`mc-llego mc-dif--${claseLlego(r.enviado, tecleado[r.item_code] ?? (r.llego === null ? '' : String(r.llego)))}`}
                                          aria-label={`Te llegó ${r.producto}`} disabled={guardando}
                                          value={tecleado[r.item_code] ?? (r.llego === null ? '' : String(r.llego))}
                                          onChange={e => { const v = e.target.value; setTecleado(t => ({ ...t, [r.item_code]: v })); }} />
                                      ) : r.llego === null ? '—' : (
                                        <span className={`mc-cifra-pan mc-dif--${r.llego_supuesto ? 'supuesto' : claseLlego(r.enviado, String(r.llego))}`}
                                          title={r.llego_supuesto ? 'No lo anotaste: se tomó lo que se mandó' : undefined}>
                                          {numero(r.llego, 0)}{r.llego_supuesto && ' *'}
                                        </span>
                                      )}
                                    </td>
                                    <td className="mc-num mc-precio">{pesos(r.precio)}</td>
                                  </tr>))}
                                </tbody>
                              </table>
                              {detalle.abierta && (
                                <button type="button" className="mc-btn mc-btn--marca" disabled={guardando || !cambios.length} onClick={guardarLlegada}>
                                  {guardando ? 'Guardando…' : 'Guardar lo que llegó'}
                                </button>
                              )}
                              {/* 09-nov (Diemar): como la Hoja — por departamento y el total; números del servidor */}
                              {(detalle.departamentos?.length ?? 0) > 0 && (<>
                                <table className="mc-tabla mc-deptos" aria-label="Por departamento">
                                  <thead><tr><th>Departamento</th><th className="mc-num">Pedido (pz)</th><th className="mc-num">Enviado (pz)</th><th className="mc-num">Importe</th></tr></thead>
                                  <tbody>
                                    {detalle.departamentos!.map(d => (
                                      <tr key={d.departamento}>
                                        <td>{d.departamento}</td><td className="mc-num">{numero(d.pedido, 0)}</td>
                                        <td className="mc-num">{numero(d.enviado, 0)}</td><td className="mc-num">{pesos(d.importe)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                {(detalle.descuento ?? 0) > 0 && (
                                  <p className="mc-total-desc">Total {pesos(detalle.total ?? 0)} · descuento −{pesos(detalle.descuento ?? 0)}</p>
                                )}
                                <div className="mc-total" aria-label="Total del día"><span>Total</span><strong>{pesos(detalle.se_debe ?? 0)}</strong></div>
                              </>)}
                              {!detalle.abierta && detalle.renglones.some(r => r.llego_supuesto) && (
                                <p className="mc-nota">* No lo anotaste antes de que se cerrara el día: se tomó lo que se mandó.</p>
                              )}
                            </>)}
                          </div></td></tr>
                        )}
                      </Fragment>))}
                    </tbody>
                  </table></div>
                )}
              </section>
            )}

            {cuenta && seccion === 'envios' && (
              <section className="mc-tarjeta">
                {cuenta.envios.length === 0 ? <p className="mc-nota">Sin envíos en el periodo.</p> : (
                  <div className="mc-scroll"><table className="mc-tabla" aria-label="Envíos">
                    <thead><tr><th>Fecha</th><th>Envío</th><th>A</th><th className="mc-num">Productos</th><th /></tr></thead>
                    <tbody>{enviosAgrupados(cuenta.envios).map(g => (
                      <Fragment key={g.envio}>
                        <tr>
                          <td>{fechaLarga(g.fecha)}</td><td>{g.envio}</td><td>{[...g.almacenes].join(' · ')}</td>
                          <td className="mc-num">{g.renglones.length}</td>
                          <td><button className="mc-btn" onClick={() => setEnvioAbierto(a => a === g.envio ? '' : g.envio)}>
                            {envioAbierto === g.envio ? 'Cerrar' : 'Ver'}</button></td>
                        </tr>
                        {envioAbierto === g.envio && (
                          <tr className="mc-fila-detalle"><td colSpan={5}><div className="mc-detalle">
                            <div className="mc-detalle-cabeza"><strong>{g.envio} · {fechaLarga(g.fecha)}</strong></div>
                            <table className="mc-tabla mc-tabla--pan" aria-label={`Envío ${g.envio}`}>
                              <thead><tr><th>Producto</th><th className="mc-num">Cantidad</th></tr></thead>
                              <tbody>{g.renglones.map((e, i) => (
                                <tr key={`${e.item_code}-${i}`}>
                                  <td>{e.producto}</td>
                                  <td className="mc-num">{numero(e.cantidad, Number.isInteger(e.cantidad) ? 0 : 2)} {e.unidad}</td>
                                </tr>))}
                              </tbody>
                            </table>
                          </div></td></tr>
                        )}
                      </Fragment>))}
                    </tbody>
                  </table></div>
                )}
                {cuenta.envios_truncados && <p className="mc-nota">Son muchos renglones: acorta las fechas para verlos todos.</p>}
              </section>
            )}

            <p className="mc-nota mc-pie">Hasta 92 días por consulta. Lo que ves es lo que se te cobra.</p>
          </main>
        </div>
      </div>
    </Layout>
  );
}
