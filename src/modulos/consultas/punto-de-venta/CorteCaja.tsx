import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, CircleCheck } from 'lucide-react';
import { posService } from '../../../compartido/services/frappePOS';
import { imprimirCorteTermico } from '../../../compartido/services/printService';
import { pesos } from '../../../compartido/utils/formato';
import { imprimirHTML } from '../../../compartido/utils/print/printUtils';
import {
  CONTADO_VACIO, FORMAS, fechaHora, generarHTMLCorte, leerMonto, noCuadran, nombreCaja, renglonesCorte, restar, retiroSugerido, ventasEnEfectivo,
  type Caja, type Contado, type Corte, type CorteResumen, type Forma,
} from './corteTicket';
import Categorias from './Categorias';
import FormaPago from './FormaPago';
import './POSHistorial.css';
import './CorteCaja.css';

const MOV_VACIO = { tipo: 'Salida', importe: '', motivo: '' };
const tono = (dif: number) => (dif === 0 ? 'ok' : dif < 0 ? 'falta' : 'sobra');
const PASOS = ['Cuenta', 'Revisa', 'Cerrado'];
const textoDif = (dif: number) => (dif === 0 ? 'Cuadra' : dif < 0 ? `Faltan ${pesos(-dif)}` : `Sobran ${pesos(dif)}`);

/** Corte CIEGO: se cuenta primero; lo calculado llega del servidor hasta después de guardar lo contado. */
export default function CorteCaja() {
  const [cajas, setCajas] = useState<Caja[]>([]);
  const [cortes, setCortes] = useState<CorteResumen[]>([]);
  const [caja, setCaja] = useState<Caja | null>(null);
  const [contado, setContado] = useState<Contado>(CONTADO_VACIO);
  const [corte, setCorte] = useState<Corte | null>(null);
  const [retirado, setRetirado] = useState('');
  const [nota, setNota] = useState('');
  const [mov, setMov] = useState(MOV_VACIO);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  /** Una acción a la vez: con doble clic no se manda dos veces. */
  const hacer = useCallback(async (accion: () => Promise<void>) => {
    setOcupado(true); setError(''); setAviso('');
    try { await accion(); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar.'); }
    finally { setOcupado(false); }
  }, []);

  const cargar = useCallback(async () => {
    const [c, h] = await Promise.all([posService.cajasCorte(), posService.historialCortes()]);
    setCajas(c); setCortes(h);
  }, []);

  useEffect(() => { void hacer(cargar); }, [hacer, cargar]);

  const mostrar = (c: Corte, fondo: number) => {
    const porForma = Object.fromEntries(c.pagos.map(p => [p.forma, String(p.contado)])) as Contado;
    setCorte(c); setContado(porForma); setNota(c.nota);
    setRetirado(retiroSugerido(Number(porForma.Efectivo), fondo));
  };

  const abrirCaja = (c: Caja) => hacer(async () => {
    setCaja(c); setContado(CONTADO_VACIO); setMov(MOV_VACIO);
    if (c.abierto) mostrar(await posService.verCorte(c.abierto), c.fondo);   // se quedó a medias: se retoma
  });

  const volver = () => hacer(async () => { setCaja(null); setCorte(null); await cargar(); });

  const contar = () => hacer(async () => { if (caja) mostrar(await posService.contarCaja(caja.caja, contado), caja.fondo); });

  const cerrar = () => hacer(async () => {
    if (corte) setCorte(await posService.cerrarCorte(corte.name, contado, retirado, nota));
  });

  const registrarMov = () => hacer(async () => {
    if (!caja) return;
    await posService.moverCaja(caja.caja, mov.tipo, mov.importe, mov.motivo);
    setAviso(`${mov.tipo} de ${pesos(leerMonto(mov.importe))} registrada: ${mov.motivo}`);
    setMov(MOV_VACIO);
  });

  const imprimir = () => hacer(async () => {
    if (!corte) return;
    try { await imprimirCorteTermico(corte.name, renglonesCorte(corte)); }
    catch { imprimirHTML(generarHTMLCorte(corte)); }
  });

  const completo = FORMAS.every(f => leerMonto(contado[f]) !== null);
  const efectivo = leerMonto(contado.Efectivo);
  const saca = leerMonto(retirado);
  const queda = efectivo === null || saca === null ? null : restar(efectivo, saca);

  const cerrado = corte?.estado === 'Cerrado';
  const paso = !corte ? 0 : cerrado ? 2 : 1;
  const filas = (corte?.pagos ?? []).map(p => {
    const c = cerrado ? p.contado : leerMonto(contado[p.forma]);
    return { ...p, contado: c, dif: c === null ? null : restar(c, p.calculado) };
  });
  const mal = noCuadran(filas);
  const tonoCaja = mal.some(f => (f.dif ?? 0) < 0) ? 'falta' : mal.length || (!completo && !cerrado) ? 'sobra' : 'ok';

  const campo = (f: Forma) => (
    <input className="corte-monto" inputMode="decimal" aria-label={`Contado en ${f}`} placeholder="0.00" value={contado[f]}
      onChange={e => setContado(prev => ({ ...prev, [f]: e.target.value }))} />
  );

  return (
    <div className="corte">
      <header className="corte-cabecera">
        <div>
          <h2>Corte de caja{caja ? ` · ${nombreCaja(caja.caja)}` : ''}</h2>
          <p>{caja ? `Desde ${caja.desde ? fechaHora(caja.desde) : 'la primera venta'}` : 'Elige la caja que vas a contar'}</p>
        </div>
        {(caja || corte) && (
          <ol className="corte-pasos">{PASOS.map((p, n) => (
            <li key={p} aria-current={n === paso ? 'step' : undefined} className={n < paso ? 'corte-paso--hecho' : ''}>
              <i>{n < paso ? <Check size={14} strokeWidth={3} aria-label="hecho" /> : n + 1}</i>{p}</li>
          ))}</ol>
        )}
        {(caja || corte) && <button className="corte-btn" onClick={volver} disabled={ocupado}>Volver a las cajas</button>}
      </header>

      {error && <p className="corte-msg corte-msg--falta" role="alert">{error}</p>}
      {aviso && <p className="corte-msg corte-msg--ok" role="status">{aviso}</p>}

      {!caja && !corte && (
        <>
          <div className="corte-cajas">
            {cajas.map(c => (
              <button key={c.caja} className="corte-card corte-caja" onClick={() => abrirCaja(c)} disabled={ocupado}>
                <strong>{nombreCaja(c.caja)}</strong>
                <span>{c.desde ? `Último corte: ${fechaHora(c.desde)}, ${c.corto}` : 'Sin cortes todavía'}</span>
                {c.abierto && <span className="corte-pill corte-pill--sobra">Corte a medias</span>}
              </button>
            ))}
          </div>
          {cortes.length > 0 && (
            <section className="corte-card">
              <h3>Cortes de los últimos 7 días</h3>
              {cortes.map(c => (
                <button key={c.name} className="corte-fila" disabled={ocupado}
                  onClick={() => hacer(async () => setCorte(await posService.verCorte(c.name)))}>
                  <span>{nombreCaja(c.caja)}</span><span>{fechaHora(c.hasta)}</span><span>{c.hecho_por}</span>
                  <span className="corte-num">{pesos(c.total_ventas)}</span>
                  <span className={`corte-pill corte-pill--${Number(c.diferencia) === 0 && Number(c.descuadre) > 0 ? 'falta' : tono(Number(c.diferencia))}`}>
                    {Number(c.diferencia) === 0 && Number(c.descuadre) > 0 ? 'No cuadra' : textoDif(Number(c.diferencia))}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}

      {caja && !corte && (
        <div className="corte-columnas">
          <form className="corte-card" onSubmit={e => { e.preventDefault(); void contar(); }}>
            <h3>1. Cuenta lo que hay</h3>
            <p>Todo el efectivo del cajón, con el fondo. Si no hubo, escribe 0.</p>
            {FORMAS.map(f => <label key={f} className="corte-campo corte-campo--forma"><FormaPago forma={f} size={22} />{campo(f)}</label>)}
            <button className="corte-btn corte-btn--principal corte-btn--ancho" disabled={ocupado || !completo}>
              {ocupado ? 'Guardando…' : 'Guardar conteo'}
            </button>
          </form>
          <form className="corte-card" onSubmit={e => { e.preventDefault(); void registrarMov(); }}>
            <h3>Entradas y salidas de efectivo</h3>
            <p>{caja.desde ? 'Lo que entró o salió del cajón sin ser venta. Regístralo antes de guardar el conteo.'
              : `Primer corte: registra el fondo (${pesos(caja.fondo)}) como Entrada antes de contar.`}</p>
            <label className="corte-campo"><span>Tipo</span>
              <select className="corte-monto" value={mov.tipo} onChange={e => setMov({ ...mov, tipo: e.target.value })}>
                <option>Salida</option><option>Entrada</option>
              </select></label>
            <label className="corte-campo"><span>Importe</span>
              <input className="corte-monto" inputMode="decimal" value={mov.importe} onChange={e => setMov({ ...mov, importe: e.target.value })} /></label>
            <label className="corte-campo"><span>Motivo</span>
              <input className="corte-monto" maxLength={140} value={mov.motivo} onChange={e => setMov({ ...mov, motivo: e.target.value })} /></label>
            <button className="corte-btn" disabled={ocupado || !leerMonto(mov.importe) || !mov.motivo.trim()}>Registrar</button>
          </form>
        </div>
      )}

      {corte && (
        <div className="corte-revisa">
          <div className={`corte-veredicto corte-veredicto--${tonoCaja}`} role="status">
            {mal.length || (!completo && !cerrado) ? <CircleAlert size={38} aria-hidden="true" /> : <CircleCheck size={38} aria-hidden="true" />}
            <div>
              <strong>{!completo && !cerrado ? 'Falta escribir lo contado' : mal.length ? 'La caja no cuadra' : 'La caja cuadra'}</strong>
              <span>{mal.length ? mal.map(f => `${f.forma}: ${textoDif(f.dif ?? 0).toLowerCase()}`).join(' · ') : 'Lo contado contra lo que debe haber, por forma de pago.'}</span>
            </div>
          </div>

          <div className="corte-formas">
            {filas.map(f => (
              <section key={f.forma} className="corte-card corte-forma">
                <h3><FormaPago forma={f.forma} size={22} /></h3>
                <div className="corte-par"><span>Debe haber</span><strong>{pesos(f.calculado)}</strong></div>
                <label className="corte-par"><span>Contaste</span>{cerrado ? <strong>{pesos(f.contado)}</strong> : campo(f.forma)}</label>
                {f.dif === null ? <span className="corte-pill corte-pill--sobra">Falta contar</span>
                  : <span className={`corte-pill corte-pill--${tono(f.dif)}`}>{textoDif(f.dif)}</span>}
              </section>
            ))}
          </div>

          <section className="corte-card">
            <h3>De dónde sale el efectivo</h3>
            <div className="corte-par"><span>Había en caja</span><b>{pesos(corte.fondo_anterior)}</b></div>
            <div className="corte-par"><span>+ Ventas en efectivo</span><b>{pesos(ventasEnEfectivo(corte))}</b></div>
            <div className="corte-par"><span>+ Entradas</span><b>{pesos(corte.entradas)}</b></div>
            <div className="corte-par"><span>− Salidas</span><b>{pesos(corte.salidas)}</b></div>
            <div className="corte-par corte-par--total"><span>Debe haber</span><strong>{pesos(filas.find(f => f.forma === 'Efectivo')?.calculado ?? 0)}</strong></div>
            {corte.movimientos.map((m, n) => (
              <p key={n}>{m.tipo}: {m.motivo}, {pesos(m.importe)}</p>
            ))}
          </section>

          <section className="corte-card">
            <h3>{cerrado ? 'Corte cerrado' : 'Retira y cierra'}</h3>
            {cerrado ? (
              <>
                <div className="corte-par"><span>Se retiró</span><b>{pesos(restar(filas.find(f => f.forma === 'Efectivo')?.contado ?? 0, corte.queda_en_caja))}</b></div>
                <div className="corte-par corte-par--total"><span>Queda en caja</span><strong>{pesos(corte.queda_en_caja)}</strong></div>
                <p>{corte.name} · cerrado por {corte.hecho_por}{corte.nota && ` · ${corte.nota}`}</p>
                <button className="corte-btn corte-btn--principal corte-btn--ancho" onClick={imprimir} disabled={ocupado}>Imprimir ticket</button>
              </>
            ) : (
              <>
                <label className="corte-campo"><span>Efectivo que retiras</span>
                  <input className="corte-monto" inputMode="decimal" value={retirado} onChange={e => setRetirado(e.target.value)} /></label>
                <div className="corte-par corte-par--total"><span>Queda en caja</span><strong className={queda !== null && queda < 0 ? 'corte-rojo' : ''}>{queda === null ? '—' : pesos(queda)}</strong></div>
                <label className="corte-nota"><span>Nota (opcional)</span>
                  <input className="corte-monto" maxLength={500} placeholder="Ej. faltó cambio de $20" value={nota} onChange={e => setNota(e.target.value)} /></label>
                <button className="corte-btn corte-btn--principal corte-btn--ancho" onClick={cerrar} disabled={ocupado || !completo || queda === null || queda < 0}>
                  {ocupado ? 'Cerrando…' : 'Cerrar corte'}
                </button>
                <p>Revisa bien: ya cerrado no se cambia.</p>
              </>
            )}
          </section>

          <section className="corte-card corte-ventas">
            <h3>Ventas por categoría</h3>
            <div className="corte-par corte-par--total"><span>{corte.num_ventas} {corte.num_ventas === 1 ? 'venta' : 'ventas'}</span><strong>{pesos(corte.total_ventas)}</strong></div>
            <Categorias total={corte.total_ventas} filas={corte.categorias.map(k => ({ nombre: k.categoria, piezas: k.piezas, total: k.total }))} />
            {!corte.cuadra && <p className="corte-msg corte-msg--falta">Las categorías no suman el total de ventas.</p>}
          </section>
        </div>
      )}
    </div>
  );
}
