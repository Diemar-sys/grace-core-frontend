import { useEffect, useState } from 'react';
import { Calculator, ReceiptText } from 'lucide-react';
import { posService } from '../../../compartido/services/frappePOS';
import { cantidad, pesos } from '../../../compartido/utils/formato';
import { horaLocal, hoyISO } from '../../../compartido/utils/hora';
import { semanaDe } from '../../../compartido/utils/hojaDia';
import Categorias from './Categorias';
import FormaPago from './FormaPago';
import { FORMAS } from './corteTicket';
import './POSHistorial.css';

/** Mostrador (POS) y lo facturado a clientes (Hoja, B2B) no se mezclan: lo separa el servidor. */
export type Canal = 'publico' | 'clientes';
const CANALES: [Canal, string][] = [['publico', 'Público en general'], ['clientes', 'Clientes']];

export interface Venta {
  name: string; customer: string; grand_total: number | null; creation: string; docstatus: number;
  formas: string[]; piezas: number; custom_corte_caja: string | null;
  /** «No. TICKET» impreso; las facturas de clientes no traen. */
  ticket?: string | null;
  /** Corte ciego: quien corta no ve su dinero hasta contar (lo quita el servidor). */
  por_cortar?: boolean;
}
export interface DetalleVenta {
  name: string; vendio: string; /** «Quién: motivo» de una venta cancelada. */ cancelo?: string | null; total: number | null; cambio: number;
  items: { item_code: string; item_name: string; qty: number; rate: number | null; amount: number | null }[];
  pagos: { forma: string; monto: number }[];
}
interface Reporte {
  total_ventas: number; num_transacciones: number; por_cortar?: boolean;
  por_forma_pago: { forma_pago: string; total: number }[];
  por_departamento: { departamento: string; total: number; cantidad: number }[];
}
interface Props {
  canal: Canal; setCanal: (c: Canal) => void;
  /** Las facturas a clientes son de la oficina; el admin de tienda ni ve la pestaña (el servidor también se las niega). */
  verClientes: boolean;
  ventasHoy: Venta[]; loadingHist: boolean;
  rangoInicio: string; setRangoInicio: (f: string) => void; rangoFin: string; setRangoFin: (f: string) => void;
  datosReporte: Reporte | null; loadingReporte: boolean; onCancelarVenta: (name: string) => void;
  onAbrirCorte: (() => void) | null; puedeCancel: boolean;
}

const folioCorto = (name: string) => `#${Number(name.split('-').pop()) || name}`;
const fecha = (iso: string, conAnio = true) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX',
  { weekday: 'long', day: 'numeric', month: 'long', ...(conAnio && { year: 'numeric' }) });
const instante = (creation: string) => new Date(creation.replace(' ', 'T').slice(0, 19));
const dia = (creation: string) => instante(creation).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
const hora = (creation: string) => horaLocal(instante(creation));

/** Desde qué día empieza cada botón; todos terminan hoy. */
export function periodosHasta(hoy: Date): [string, string][] {
  return [['Hoy', hoyISO(hoy)], ['Esta semana', semanaDe(hoyISO(hoy)).desde],
    ['Este mes', hoyISO(new Date(hoy.getFullYear(), hoy.getMonth(), 1))]];
}

function Ticket({ venta, canal, onCancelar }: { venta: Venta; canal: Canal; onCancelar: (() => void) | null }) {
  const [detalle, setDetalle] = useState<DetalleVenta | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let vigente = true;   // clics rápidos: solo pinta la última venta elegida
    setDetalle(null); setError('');
    posService.getVentaDetalle(venta.name)
      .then(d => { if (vigente) setDetalle(d); })
      .catch(e => { if (vigente) setError(e instanceof Error ? e.message : 'No se pudo cargar la venta.'); });
    return () => { vigente = false; };
  }, [venta.name]);
  // la factura a cliente trae el renglón sin impuesto: sin esta línea los renglones no suman el total
  const ajuste = canal === 'clientes' && detalle?.total != null
    ? Math.round((detalle.total - detalle.items.reduce((s, i) => s + (i.amount ?? 0), 0)) * 100) / 100 : 0;

  return (
    <section className="hist-card hist-ticket" aria-label="Detalle de la venta">
      <header>
        <h3>Venta {folioCorto(venta.name)}</h3>
        <p>{dia(venta.creation)}, {hora(venta.creation)} · {venta.customer}{detalle && ` · vendió ${detalle.vendio}`}</p>
        <small>{venta.ticket && `Ticket ${venta.ticket} · `}{venta.name}</small>
      </header>
      {error && <p role="alert" className="hist-aviso">{error}</p>}
      {!detalle && !error && <p>Cargando ticket…</p>}
      {detalle && (
        <>
          <ul className="hist-renglones">
            {detalle.items.map((i, n) => (
              <li key={`${i.item_code}-${n}`}><b>{cantidad(i.qty)}</b><span>{i.item_name}{i.rate !== null && <small>{pesos(i.rate)} c/u</small>}</span>{i.amount !== null && <strong>{pesos(i.amount)}</strong>}</li>
            ))}
          </ul>
          {detalle.total === null ? <p>El importe se ve después de contar la caja.</p> : <dl className="hist-pagos">
            {ajuste !== 0 && <div><dt>Impuestos menos descuentos</dt><dd>{pesos(ajuste)}</dd></div>}
            <div className="hist-pagos-total"><dt>Total</dt><dd>{pesos(detalle.total)}</dd></div>
            {detalle.pagos.map(p => <div key={p.forma}><dt><FormaPago forma={p.forma} /></dt><dd>{pesos(p.monto)}</dd></div>)}
            {detalle.cambio > 0 && <div><dt>Cambio</dt><dd>{pesos(detalle.cambio)}</dd></div>}
          </dl>}
        </>
      )}
      {venta.docstatus === 2 ? <p className="hist-aviso">Venta cancelada: no cuenta en los totales.{detalle?.cancelo && ` ${detalle.cancelo}`}</p>
        : canal === 'clientes' ? <p>Las facturas de clientes se corrigen en la Hoja o en Venta B2B.</p>
        : venta.custom_corte_caja ? <p>Ya entró al corte {venta.custom_corte_caja}: no se cancela.</p>
        : onCancelar && <button type="button" className="hist-cancelar" onClick={onCancelar}>Cancelar venta</button>}
    </section>
  );
}

export default function POSHistorial({
  canal, setCanal, verClientes,
  ventasHoy, loadingHist, rangoInicio, setRangoInicio, rangoFin, setRangoFin, datosReporte, loadingReporte,
  onCancelarVenta, onAbrirCorte, puedeCancel,
}: Props) {
  const [elegida, setElegida] = useState('');
  const [buscado, setBuscado] = useState('');
  const publico = canal === 'publico';
  const codigo = publico ? buscado.trim().toUpperCase() : '';
  // ponytail: busca en lo cargado (las fechas elegidas, con el tope de la lista); si hace falta en todo el historial, va al servidor
  const ventas = codigo ? ventasHoy.filter(v => v.ticket?.startsWith(codigo)) : ventasHoy;
  const venta = ventas.find(v => v.name === elegida) ?? ventas[0];
  const categorias = (datosReporte?.por_departamento ?? []).map(d => ({ nombre: d.departamento, piezas: d.cantidad, total: d.total }));
  const variosDias = rangoInicio !== rangoFin;
  const periodos = periodosHasta(new Date());
  // en lunes «Hoy» y «Esta semana» son el mismo rango: se marca solo el primero
  const periodo = rangoFin === hoyISO() ? periodos.find(([, desde]) => desde === rangoInicio)?.[0] : undefined;
  const total = datosReporte?.total_ventas ?? 0;
  const num = datosReporte?.num_transacciones ?? 0;
  const porForma = new Map(datosReporte?.por_forma_pago.map(f => [f.forma_pago, f.total]));
  const monto = (n: number) => (loadingReporte || !datosReporte ? '…' : pesos(n));

  return (
    <div className="hist">
      <header className="hist-cabecera">
        <div>
          <h2>Historial de ventas</h2>
          <p>{variosDias ? `Del ${fecha(rangoInicio, false)} al ${fecha(rangoFin)}` : fecha(rangoInicio)}</p>
        </div>
        <div className="hist-controles">
          {verClientes && <div className="hist-periodos" role="group" aria-label="Qué ventas ver">
            {CANALES.map(([c, nombre]) => <button key={c} type="button" aria-pressed={canal === c} onClick={() => setCanal(c)}>{nombre}</button>)}
          </div>}
          <div className="hist-periodos">
            {periodos.map(([nombre, desde]) => (
              <button key={nombre} type="button" aria-pressed={nombre === periodo} onClick={() => { setRangoInicio(desde); setRangoFin(hoyISO()); }}>{nombre}</button>
            ))}
          </div>
          <div className="hist-fechas">
            <input type="date" aria-label="Desde" value={rangoInicio} max={rangoFin} onChange={e => setRangoInicio(e.target.value)} />
            <span>a</span>
            <input type="date" aria-label="Hasta" value={rangoFin} min={rangoInicio} max={hoyISO()} onChange={e => setRangoFin(e.target.value)} />
          </div>
          {onAbrirCorte && <button type="button" className="hist-corte" onClick={onAbrirCorte}><Calculator size={18} aria-hidden="true" />Corte de caja</button>}
        </div>
      </header>

      {publico && datosReporte?.por_cortar && <p className="hist-ciego">Los totales solo cuentan ventas que ya entraron a un corte. Lo de este turno se ve al contar la caja.</p>}
      <div className={`hist-kpis${publico ? '' : ' hist-kpis--clientes'}`}>
        <div className="hist-kpi hist-kpi--total">
          <span>{publico ? 'Total vendido' : 'Total facturado a clientes'}</span><strong>{monto(total)}</strong>
          <small>{num} {num === 1 ? 'venta' : 'ventas'}{num > 0 && ` · ${pesos(total / num)} en promedio`}</small>
        </div>
        {publico && FORMAS.map(f => {
          const suma = porForma.get(f) ?? 0;
          return (
            <div key={f} className="hist-kpi">
              <FormaPago forma={f} /><strong>{monto(suma)}</strong>
              <small>{total > 0 ? Math.round((suma / total) * 100) : 0}% de la venta</small>
            </div>
          );
        })}
      </div>

      <div className="hist-cuerpo">
        <section className="hist-card hist-lista">
          <h3>Ventas</h3>
          {publico && <input type="search" className="hist-buscar" aria-label="No. de ticket" placeholder="No. de ticket" maxLength={8} value={buscado} onChange={e => setBuscado(e.target.value)} />}
          {loadingHist ? <p>Cargando ventas…</p> : !venta ? (
            <div className="hist-vacio"><ReceiptText size={42} strokeWidth={1.4} aria-hidden="true" /><p>{codigo ? 'Ese ticket no está en estas fechas.' : 'No hay ventas en estas fechas.'}</p></div>
          ) : (
            <>
              <div className="hist-filas">
                {ventas.map(v => (
                  <button key={v.name} type="button" aria-pressed={v.name === venta.name} onClick={() => setElegida(v.name)}
                    className={`hist-fila${v.docstatus === 2 ? ' hist-fila--cancelada' : ''}`}>
                    <span className="hist-hora">{variosDias && <b>{dia(v.creation)}</b>}{hora(v.creation)}</span>
                    <span className="hist-folio">{folioCorto(v.name)}<small>{cantidad(v.piezas)} pz</small></span>
                    <span className="hist-formas">{v.docstatus === 2 ? <em>Cancelada</em> : !publico ? v.customer : v.formas.map(f => <FormaPago key={f} forma={f} size={16} />)}</span>
                    {v.grand_total === null ? <em className="hist-porcortar">Por cortar</em> : <strong>{pesos(v.grand_total)}</strong>}
                  </button>
                ))}
              </div>
              {!codigo && num > ventasHoy.length && <p>Se ven las últimas {ventasHoy.length} de {num}; los totales sí cuentan todas.</p>}
            </>
          )}
        </section>
        {venta && !loadingHist && <Ticket venta={venta} canal={canal} onCancelar={puedeCancel && publico ? () => onCancelarVenta(venta.name) : null} />}
        <section className="hist-card hist-categorias">
          <h3>{publico ? 'Por categoría' : 'Por categoría, sin impuesto ni descuentos'}</h3>
          {loadingReporte ? <p>Cargando…</p> : (
            <Categorias total={publico ? total : categorias.reduce((s, c) => s + c.total, 0)} filas={categorias} />
          )}
        </section>
      </div>
    </div>
  );
}
