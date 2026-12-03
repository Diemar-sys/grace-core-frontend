// Estado de cuenta de la Hoja del día (Diemar 23-sep): por destino, un renglón por
// día cobrado. Camioneta: VENTA | COMISIÓN 10% | AYUDANTE | SUELDO | RECIBIR/PAGAR |
// PAGADO/ABONO. Cliente, sucursal y pueblo no llevan comisión: VENTA | RECIBIR |
// PAGADO/ABONO. Los números salen de las facturas (servidor); aquí no se calcula
// dinero. «Cobrar» abre el MISMO modal que Venta B2B → Cobrar: un solo camino.
// 09-oct: LIQUIDADO, última columna — lo que Eva le entregó a Luis de lo cobrado ese día
// (un segundo cobro: no cambia lo que debe el destino). Solo lo teclean Administrator y
// luis.th: lo dice el servidor (`puede_liquidar`), y la diferencia (`eva_debe`) también.
// 20-oct (Diemar): rango libre Desde/Hasta en vez de «la semana del día elegido». Arranca
// en la semana de hoy; el tope es el del servidor (MAX_DIAS_ESTADO + 1 = 32 días).
// 05-nov (Diemar): también los ABARROTES del mismo deudor (Venta B2B), para que «Se debe» cuadre
// con Mi cuenta. No llevan LIQUIDADO (la caja de Eva es solo del pan) y se cobran en Venta B2B.
// 17-nov (Diemar): el PUEBLO es un solo paso («Registrar entrega» y ya): FECHA con su día, PAN,
// EFECTIVO, DIFERENCIA y GASTOS (solo la razón; los montos van en Reportes → Pueblos). Sin LIQUIDADO,
// POR ENTREGAR ni ENTREGADO.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ModalRegistrarPago from '../../../compartido/components/modals/ModalRegistrarPago';
import ModalEntregaPueblo from './ModalEntregaPueblo';
import { claseDiferencia, conSigno, razonesGasto } from '../../../compartido/utils/entregaPueblo';
import { fechaConDia } from '../../../compartido/utils/reporteCamionetas';
import DeshacerCobro from './DeshacerCobro';
import ModalError from '../../../compartido/components/modals/ModalError';
import { hastaFinDeMes, hoyISO, rangoFechas } from '../../../compartido/utils/hora';
import { hojaService, type DeudorHoja, type DiaCuenta, type EstadoCuenta } from '../../../compartido/services/frappeHoja';
import { grupoCobro, ventasService } from '../../../compartido/services/frappeSales';
import { semanaDe } from '../../../compartido/utils/hojaDia';
import { pesos } from '../../../compartido/utils/formato';

/** Lo que acepta `hoja_api.estado_cuenta` (MAX_DIAS_ESTADO + 1). */
export const MAX_DIAS_RANGO = 32;

/** Días del rango contando los dos extremos (fechas ISO, sin hora: sin brinco de UTC). */
export const diasDelRango = (desde: string, hasta: string) => (Date.parse(hasta) - Date.parse(desde)) / 86_400_000 + 1;

const CLASE_DIA: Record<DiaCuenta['estado'], string> = {
  liquidado: 'hoja-badge--verde', abono: 'hoja-badge--ambar', pendiente: 'hoja-badge--rojo',
};
// 09-nov (Diemar): a un pueblo (MILA, LAGUNI, VEGIL) no se le vende: se le MANDA pan y regresa lo
// que vendió. Mismos números del servidor, otras palabras. «PAGADO» (antes «LIQUIDADO»):
// LIQUIDADO es la columna de lo que Eva le entregó a Luis.
const PALABRAS = {
  cliente: { venta: 'Venta del periodo', pagado: 'Pagado', debe: 'Se debe', colVenta: 'VENTA TOTAL', colPago: 'PAGADO/ABONO',
             cobrar: 'Cobrar', liquidado: 'PAGADO', abono: 'ABONÓ', pendiente: 'PENDIENTE', diferencia: 'Debe', parte: 'abonó',
             egresos: 'Pagado en egresos', colEgreso: 'EGRESO' },
  // 13-nov: EFECTIVO que regresó y su DIFERENCIA contra el pan (los gastos no la mueven; columna GASTOS)
  pueblo: { venta: 'Pan del periodo', pagado: 'Efectivo', debe: 'Diferencia', colVenta: 'PAN', colPago: 'EFECTIVO / DIFERENCIA',
            cobrar: 'Registrar entrega', liquidado: 'SIN DIFERENCIA', abono: 'ENTREGÓ PARTE', pendiente: 'SIN ENTREGAR',
            diferencia: 'Diferencia', parte: 'entregó', egresos: 'Gastos', colEgreso: 'GASTOS' },
};
type Palabras = typeof PALABRAS.cliente;

function PagadoAbono({ d, p }: { d: Pick<DiaCuenta, 'estado' | 'pagado' | 'debe' | 'a_favor'>; p: Palabras }) {
  return (
    <span className="hoja-estado__pago">
      <span className={`hoja-badge ${CLASE_DIA[d.estado]}`}>{p[d.estado]}</span>
      {d.estado !== 'liquidado' && <span>{p.diferencia} {pesos(d.debe)}</span>}
      {d.estado === 'abono' && <span className="hoja-estado__abono">{p.parte} {pesos(d.pagado)}</span>}
      {/* excepción 23-sep: vendió menos que su sueldo; la panadería le debe la diferencia */}
      {d.a_favor > 0 && <span className="hoja-badge hoja-badge--azul">A FAVOR {pesos(d.a_favor)}</span>}
    </span>
  );
}

// 27-oct: egresos que Eva pagó con lo cobrado (la pipa con lo de GUSTAVO), con folio y quién lo
// capturó: es lo que Luis revisa. El monto del día es la parte que cayó aquí (un egreso grande se
// reparte entre los días de su cobro); el folio enseña el egreso completo.
function Egresos({ d }: { d: Pick<DiaCuenta, 'egreso' | 'egresos'> }) {
  if (!d.egreso) return <span className="text-muted">—</span>;
  return (
    <span className="hoja-estado__egreso">
      <strong>−{pesos(d.egreso)}</strong>
      {d.egresos?.map(e => (
        <small key={e.egreso} title={`${e.concepto ?? ''} · cobro ${e.cobro}`}>
          {e.egreso} · {(e.subcategoria === 'OTROS GASTOS' ? e.concepto : e.subcategoria) ?? e.concepto ?? e.subcategoria} {pesos(e.monto)} · {e.capturo.split('@')[0]} {e.cuando.slice(5)}
        </small>
      ))}
    </span>
  );
}

function Liquidado({ d }: { d: Pick<DiaCuenta, 'pagado' | 'liquidado' | 'eva_debe' | 'por_entregar' | 'tipo'> }) {
  if (d.pagado <= 0 || d.tipo === 'abarrotes') return <span className="hoja-estado__sin">—</span>;
  // 27-oct: sin liquidar dice cuánto esperar (cobrado − egresos que Eva pagó con eso; del servidor)
  if (d.liquidado == null || d.eva_debe == null) {
    return <span className="hoja-badge hoja-badge--ambar">POR ENTREGAR {pesos(d.por_entregar ?? d.pagado)}</span>;
  }
  if (d.eva_debe > 0) return <span className="hoja-badge hoja-badge--rojo">EVA DEBE {pesos(d.eva_debe)}</span>;
  if (d.eva_debe < 0) return <span className="hoja-badge hoja-badge--azul">SOBRA {pesos(-d.eva_debe)}</span>;
  return <span className="hoja-badge hoja-badge--verde">ENTREGÓ TODO</span>;
}

export default function EstadoCuentaHoja() {
  const [deudores, setDeudores] = useState<DeudorHoja[]>([]);
  const [destino, setDestino] = useState('');
  const [rango, setRango] = useState(() => semanaDe(hoyISO()));
  const { desde, hasta } = rango;
  const dias = diasDelRango(desde, hasta);
  const rangoMal = dias < 1 ? '«Hasta» va después de «Desde».'
    : dias > MAX_DIAS_RANGO ? `Máximo ${MAX_DIAS_RANGO} días por consulta.` : '';
  const [estado, setEstado] = useState<EstadoCuenta | null>(null);
  const [pagoModal, setPagoModal] = useState<ReturnType<typeof grupoCobro>>(null);
  const [error, setError] = useState('');
  const peticionRef = useRef(0);
  // lo tecleado en LIQUIDADO sin guardar, por factura
  const [tecleoLiq, setTecleoLiq] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState('');
  const [deshacer, setDeshacer] = useState('');   // factura cuyo cobro se va a deshacer (Administrator)
  const [entrega, setEntrega] = useState<DiaCuenta | null>(null);   // 12-nov: día de pueblo cuya entrega se captura

  useEffect(() => {
    hojaService.deudores().then(setDeudores).catch((e: any) => setError(e?.message || 'No se pudo leer la lista'));
  }, []);

  const cargar = useCallback(async () => {
    const folio = ++peticionRef.current;
    if (!destino || rangoMal) { setEstado(null); return; }
    try {
      const e = await hojaService.estadoCuenta(destino, desde, hasta);
      if (peticionRef.current === folio) setEstado(e);   // una respuesta vieja no pisa la nueva
    } catch (e: any) {
      if (peticionRef.current === folio) setError(e?.message || 'No se pudo leer el estado de cuenta');
    }
  }, [destino, desde, hasta, rangoMal]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { setTecleoLiq({}); }, [destino, desde, hasta]);

  const liquidar = async (factura: string) => {
    const texto = tecleoLiq[factura];
    if (texto == null || texto.trim() === '') return;
    setGuardando(factura);
    try {
      await hojaService.liquidar(factura, Number(texto));
      setTecleoLiq(({ [factura]: _, ...resto }) => resto);
      await cargar();
    } catch (e: any) { setError(e?.message || 'No se guardó lo liquidado'); }
    finally { setGuardando(''); }
  };

  const grupos = useMemo(() => {
    const m = new Map<string, DeudorHoja[]>();
    for (const d of deudores) {
      const lista = m.get(d.grupo);
      if (lista) lista.push(d); else m.set(d.grupo, [d]);
    }
    return m;
  }, [deudores]);

  const cobrar = async () => {
    if (!estado) return;
    try {
      // 19-nov (Diemar): pan Y abarrotes con saldo de ese deudor, como Venta B2B → Cobrar. Los abarrotes quedan
      // PAGADOS y ya: no entran a la caja de Eva (sin POR ENTREGAR/LIQUIDADO; cajas_de_cobro solo ve la hoja).
      const facturas = await ventasService.getFacturasPendientes({ customer: estado.cliente });
      const grupo = grupoCobro(estado.cliente, estado.cliente, facturas);
      if (!grupo) { setError(`${estado.cliente} no debe nada.`); cargar(); return; }
      setPagoModal(grupo);
    } catch (e: any) { setError(e?.message || 'No se pudo abrir el cobro'); }
  };

  const camioneta = Boolean(estado?.camioneta);
  // 15-oct: DELI/ZAKIA llevan descuento; la columna solo sale si en el rango hubo (camioneta: 0)
  const conDescuento = (estado?.total.descuento ?? 0) > 0;
  const conEgreso = (estado?.total.egreso ?? 0) > 0;   // 27-oct: solo si Eva pagó algo con lo cobrado
  // 27-oct: lo que Eva cobró y no ha entregado: lo de días sin liquidar + lo que quedó a deber al liquidar
  const faltaEntregar = (estado?.total.por_entregar ?? 0) + (estado?.total.eva_debe ?? 0);
  const conCaja = !estado?.pueblo && (conEgreso || (estado?.total.liquidado ?? 0) > 0);
  const sinCobrar = estado?.total.sin_cobrar ?? 0;
  const p = estado?.pueblo ? PALABRAS.pueblo : PALABRAS.cliente;
  // 09-nov: el renglón SIN COBRAR ocupa todas las columnas después de la fecha
  // 17-nov: el pueblo: PAN · EFECTIVO · DIFERENCIA · GASTOS · acciones
  const columnas = estado?.pueblo ? 5 : 4 + (camioneta ? 3 : 0) + (conDescuento ? 1 : 0) + (conEgreso ? 1 : 0);
  const fechaCorta = (iso: string) => iso.split('-').reverse().join('/');

  return (
    <section className="hoja-estado">
      <div className="hoja-dia__filtros hoja-toolbar">
        <label className="hoja-dia__campo hoja-dia__campo--destino">
          Destino
          <select value={destino} onChange={e => setDestino(e.target.value)}>
            <option value="">Elige cliente, camioneta, sucursal o pueblo</option>
            {[...grupos.entries()].map(([grupo, lista]) => (
              <optgroup key={grupo} label={grupo}>
                {lista.map(d => <option key={d.destino} value={d.destino}>{d.destino}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="hoja-dia__campo">
          Desde
          <input type="date" value={desde} max={hasta} onChange={e => { const v = e.target.value; if (v) setRango(x => ({ ...x, desde: v, hasta: hastaFinDeMes(v, x.hasta) })); }} />
        </label>
        <label className="hoja-dia__campo">
          Hasta
          <input type="date" value={hasta} min={desde} onChange={e => { const v = e.target.value; if (v) setRango(x => ({ ...x, hasta: v })); }} />
        </label>
        <strong className="hoja-estado__rango">{rangoMal || `${rangoFechas(desde, hasta)} · ${dias} ${dias === 1 ? 'día' : 'días'}`}</strong>
      </div>

      {estado && (
        <div className="hoja-dia__detalle hoja-estado__detalle">
          <header className="hoja-estado__cabecera">
            <div className="hoja-estado__nombre">
              <h2 className="hoja-estado__titulo">{estado.destino}</h2>
              <span className="hoja-estado__cliente">{estado.cliente}</span>
            </div>
            {/* 12-nov: el pueblo entrega día por día (botón en cada renglón), con sus gastos */}
            {/* 13-nov: «Cobrar» y «Registrar entrega» solo a quien recibe el dinero (`puede_cobrar`, del servidor) */}
            {estado.puede_cobrar && estado.total.debe > 0 && !estado.pueblo && (
              <button type="button" className="hoja-btn hoja-btn--primario hoja-estado__cobrar" onClick={cobrar}>{p.cobrar}</button>
            )}
          </header>

          {/* resumen del rango: los totales vienen del servidor, aquí no se suma dinero */}
          <div className="hoja-estado__resumen">
            <div className="hoja-estado__stat">
              <span className="hoja-estado__stat-label">{p.venta}</span>
              <span className="hoja-estado__stat-valor">{pesos(estado.total.venta)}</span>
            </div>
            {camioneta && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">Sueldo del repartidor</span>
                <span className="hoja-estado__stat-valor">{pesos(estado.total.sueldo)}</span>
              </div>
            )}
            <div className="hoja-estado__stat">
              <span className="hoja-estado__stat-label">{p.pagado}</span>
              <span className="hoja-estado__stat-valor hoja-estado__stat-valor--ok">
                {pesos(estado.pueblo ? estado.total.efectivo ?? estado.total.pagado : estado.total.pagado)}
              </span>
            </div>
            {estado.pueblo ? (<>
              {/* 13-nov: la sumatoria de la diferencia del periodo (solo informe) */}
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">{p.debe}</span>
                <span className={`hoja-estado__stat-valor${(estado.total.diferencia ?? 0) < 0 ? ' hoja-estado__stat-valor--debe' : ' hoja-estado__stat-valor--ok'}`}>
                  {conSigno(estado.total.diferencia ?? 0)}
                </span>
              </div>
            </>) : (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">{p.debe}</span>
                <span className={`hoja-estado__stat-valor${estado.total.debe > 0 ? ' hoja-estado__stat-valor--debe' : ' hoja-estado__stat-valor--ok'}`}>
                  {pesos(estado.total.debe)}
                </span>
              </div>
            )}
            {conCaja && conEgreso && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">{p.egresos}</span>
                <span className="hoja-estado__stat-valor hoja-estado__stat-valor--favor">−{pesos(estado.total.egreso ?? 0)}</span>
              </div>
            )}
            {conCaja && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">Entregado a Luis</span>
                <span className="hoja-estado__stat-valor">{pesos(estado.total.liquidado)}</span>
              </div>
            )}
            {conCaja && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">{faltaEntregar < 0 ? 'Sobra' : 'Falta entregar'}</span>
                <span className={`hoja-estado__stat-valor${faltaEntregar > 0 ? ' hoja-estado__stat-valor--debe'
                  : faltaEntregar < 0 ? ' hoja-estado__stat-valor--favor' : ' hoja-estado__stat-valor--ok'}`}>
                  {pesos(Math.abs(faltaEntregar))}
                </span>
              </div>
            )}
            {sinCobrar > 0 && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">Sin cobrar</span>
                <span className="hoja-estado__stat-valor hoja-estado__stat-valor--debe">{pesos(sinCobrar)}</span>
              </div>
            )}
            {estado.total.a_favor > 0 && (
              <div className="hoja-estado__stat">
                <span className="hoja-estado__stat-label">Se le debe al repartidor</span>
                <span className="hoja-estado__stat-valor hoja-estado__stat-valor--favor">{pesos(estado.total.a_favor)}</span>
              </div>
            )}
          </div>

          {!estado.dias.length ? (
            <p className="hoja-dia__vacio">No hay días con pan en estas fechas.</p>
          ) : (
            <div className="hoja-estado__tabla-wrap">
              <table className={`sys-table hoja-estado__tabla${estado.pueblo ? ' hoja-estado__tabla--pueblo' : ''}`}>
                <thead>
                  <tr>
                    <th>FECHA</th><th className="cell-right">{p.colVenta}</th>
                    {camioneta && (<><th className="cell-right">COMISIÓN 10%</th><th className="cell-right">AYUDANTE (FIJO)</th><th className="cell-right">SUELDO TOTAL</th></>)}
                    {conDescuento && <th className="cell-right">DESCUENTO</th>}
                    {estado.pueblo ? (<>
                      <th className="cell-right">EFECTIVO</th><th className="cell-right">DIFERENCIA</th>
                      <th className="hoja-estado__col-egreso">{p.colEgreso}</th>
                    </>) : (<>
                      <th className="cell-right">{camioneta ? 'RECIBIR/PAGAR' : 'RECIBIR'}</th><th className="hoja-estado__col-pago">{p.colPago}</th>
                      {conEgreso && <th className="hoja-estado__col-egreso">{p.colEgreso}</th>}
                    </>)}
                    {!estado.pueblo && <th className="hoja-estado__col-liq">LIQUIDADO</th>}
                    {estado.pueblo && <th className="hoja-estado__col-acciones"><span className="sr-only">Acciones</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {estado.dias.map(d => d.estado === 'sin_cobrar' ? (
                    <tr key={`sin-${d.fecha}`} className="hoja-estado__sin-cobrar">
                      <td>{fechaCorta(d.fecha)}</td>
                      <td colSpan={columnas}>
                        <span className="hoja-badge hoja-badge--rojo">SIN COBRAR {pesos(d.sin_cobrar)}</span>
                        <span className="hoja-estado__sin"> se mandó pan y no se cobró: Captura del día → este día → Cobrar</span>
                      </td>
                    </tr>
                  ) : (
                    <tr key={d.factura}>
                      <td>
                        {estado.pueblo ? fechaConDia(d.fecha) : fechaCorta(d.fecha)}
                        {d.tipo === 'abarrotes' && <span className="hoja-badge hoja-badge--azul hoja-estado__tipo" title={`${d.factura} · se cobra en Venta B2B`}>ABARROTES</span>}
                        {estado.pueblo && d.estado === 'pendiente' && d.tipo !== 'abarrotes' && <span className="hoja-badge hoja-badge--rojo hoja-estado__tipo">SIN ENTREGAR</span>}
                      </td>
                      <td className="cell-right">{pesos(d.venta)}</td>
                      {camioneta && (<>
                        <td className="cell-right">{pesos(d.comision)}</td>
                        <td className="cell-right">{pesos(d.ayudante)}</td>
                        <td className="cell-right">{pesos(d.sueldo)}</td>
                      </>)}
                      {conDescuento && <td className="cell-right">{(d.descuento ?? 0) > 0 ? `−${pesos(d.descuento ?? 0)}` : '—'}</td>}
                      {estado.pueblo ? (<>
                        {/* 13-nov: un número por columna, como el reporte; los tres vienen del servidor */}
                        <td className="cell-right">{d.estado === 'pendiente' ? '—' : pesos(d.efectivo ?? 0)}</td>
                        <td className="cell-right"><span className={claseDiferencia(d.diferencia ?? 0)}>{conSigno(d.diferencia ?? 0)}</span></td>
                        <td className="hoja-estado__col-egreso">{razonesGasto(d.egresos).join(', ') || '—'}</td>
                      </>) : (<>
                        <td className="cell-right hoja-estado__recibir">{pesos(d.recibir)}</td>
                        <td className="hoja-estado__col-pago">
                          <PagadoAbono d={d} p={p} />
                          {estado.puede_deshacer && d.pagado > 0 && d.tipo !== 'abarrotes' && (
                            <button type="button" className="hoja-estado__deshacer" onClick={() => setDeshacer(d.factura)}>Deshacer cobro</button>
                          )}
                        </td>
                        {conEgreso && <td className="hoja-estado__col-egreso"><Egresos d={d} /></td>}
                      </>)}
                      {!estado.pueblo && <td className="hoja-estado__col-liq">
                        <span className="hoja-estado__liq">
                          {estado.puede_liquidar && d.pagado > 0 && d.tipo !== 'abarrotes' && (
                            <>
                              <input
                                type="number" min={0} step="0.01" inputMode="decimal"
                                aria-label={`Liquidado ${fechaCorta(d.fecha)}`}
                                className="hoja-input hoja-estado__liq-input"
                                value={tecleoLiq[d.factura] ?? (d.liquidado == null ? '' : String(d.liquidado))}
                                placeholder={d.por_entregar != null ? String(d.por_entregar) : undefined}
                                disabled={guardando === d.factura}
                                onChange={e => setTecleoLiq(t => ({ ...t, [d.factura]: e.target.value }))}
                                onKeyDown={e => { if (e.key === 'Enter') liquidar(d.factura); }}
                              />
                              <button type="button" className="hoja-btn hoja-btn--primario hoja-estado__liq-btn"
                                onClick={() => liquidar(d.factura)}
                                disabled={guardando === d.factura || tecleoLiq[d.factura] == null}>Guardar</button>
                            </>
                          )}
                          {!estado.puede_liquidar && d.liquidado != null && <span className="hoja-estado__liq-monto">{pesos(d.liquidado)}</span>}
                          <Liquidado d={d} />
                        </span>
                      </td>}
                      {estado.pueblo && (
                        <td className="hoja-estado__col-acciones">
                          <span className="hoja-estado__acciones">
                            {/* 24-nov (Diemar): la entrega es UNA por día: ya registrada (cobro o gastos) no se ofrece otra
                                vez aunque quede saldo (la diferencia se queda en su día). Para corregir: «Deshacer cobro». */}
                            {estado.puede_cobrar && d.estado === 'pendiente' && !d.egreso && d.debe > 0 && d.tipo !== 'abarrotes' && (
                              <button type="button" className="hoja-estado__entrega" onClick={() => setEntrega(d)}>{p.cobrar}</button>
                            )}
                            {estado.puede_deshacer && d.pagado > 0 && d.tipo !== 'abarrotes' && (
                              <button type="button" className="hoja-estado__deshacer" onClick={() => setDeshacer(d.factura)}>Deshacer cobro</button>
                            )}
                          </span>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>TOTAL</td>
                    <td className="cell-right">{pesos(estado.total.venta)}</td>
                    {camioneta && (<>
                      <td className="cell-right">{pesos(estado.total.comision)}</td>
                      <td className="cell-right">{pesos(estado.total.ayudante)}</td>
                      <td className="cell-right">{pesos(estado.total.sueldo)}</td>
                    </>)}
                    {conDescuento && <td className="cell-right">−{pesos(estado.total.descuento ?? 0)}</td>}
                    {estado.pueblo ? (<>
                      <td className="cell-right">{pesos(estado.total.efectivo ?? 0)}</td>
                      <td className="cell-right"><span className={claseDiferencia(estado.total.diferencia ?? 0)}>{conSigno(estado.total.diferencia ?? 0)}</span></td>
                      <td className="hoja-estado__col-egreso" />
                    </>) : (<>
                      <td className="cell-right">{pesos(estado.total.recibir)}</td>
                      <td className="hoja-estado__col-pago">
                        {estado.total.debe > 0 ? `${p.diferencia} ${pesos(estado.total.debe)}` : p.liquidado}
                        {estado.total.a_favor > 0 && ` · a favor del repartidor ${pesos(estado.total.a_favor)}`}
                      </td>
                      {conEgreso && <td className="hoja-estado__col-egreso">−{pesos(estado.total.egreso ?? 0)}</td>}
                    </>)}
                    {!estado.pueblo && <td className="hoja-estado__col-liq">
                      {pesos(estado.total.liquidado)}
                      {estado.total.eva_debe > 0 && ` · Eva debe ${pesos(estado.total.eva_debe)}`}
                      {estado.total.eva_debe < 0 && ` · sobra ${pesos(-estado.total.eva_debe)}`}
                      {(estado.total.por_entregar ?? 0) > 0 && ` · por entregar ${pesos(estado.total.por_entregar ?? 0)}`}
                    </td>}
                    {estado.pueblo && <td className="hoja-estado__col-acciones" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {deshacer && (
        <DeshacerCobro factura={deshacer} onCerrar={() => setDeshacer('')}
          onListo={() => { setDeshacer(''); cargar(); }} />
      )}

      {entrega && estado && (
        <ModalEntregaPueblo destino={estado.destino} fecha={entrega.fecha} factura={entrega.factura} debe={entrega.debe}
          onCerrar={() => setEntrega(null)} onListo={() => { setEntrega(null); cargar(); }} />
      )}

      {pagoModal && (
        <ModalRegistrarPago
          grupo={pagoModal}
          onSuccess={() => { setPagoModal(null); cargar(); }}
          onCancel={() => setPagoModal(null)}
        />
      )}
      <ModalError isOpen={Boolean(error)} message={error} onClose={() => setError('')} />
    </section>
  );
}
