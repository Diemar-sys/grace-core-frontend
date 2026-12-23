import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { PackageCheck, RefreshCw, X } from 'lucide-react';
import { borrarBorradorForm, cargarBorradorForm, guardarBorradorForm } from '../../../compartido/db/borradorLocal';
import { generateUUID } from '../../../compartido/db/uuid';
import ConfirmModalJs from '../../../compartido/components/modals/ConfirmModal';
import { posService } from '../../../compartido/services/frappePOS';
import { cantidad } from '../../../compartido/utils/formato';
import FilaRecibir from './FilaRecibir';
import { estado, falta, resumen, type Contado, type PorRecibir } from './recepcion';
import './RecibirPan.css';

// ConfirmModal es .jsx: TS toma todas sus props como obligatorias
const ConfirmModal = ConfirmModalJs as ComponentType<any>;
interface Props {
  datos: PorRecibir | null; errorLectura: string; releer: () => Promise<void>; poner: (d: PorRecibir) => void;
  onCerrar: () => void; onRecibido: (aviso: string) => void;
}
interface Borrador { fecha: string; uuid: string; contado: Contado; }
const CLAVE = 'recibir-pan';
const hora = (iso: string) => new Date(iso.replace(' ', 'T').slice(0, 19)).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

/** La tienda ve lo que le mandaron, lo cuenta y lo escribe; lo CONTADO es su existencia. */
export default function RecibirPan({ datos, errorLectura, releer, poner, onCerrar, onRecibido }: Props) {
  const [contado, setContado] = useState<Contado>({});
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState<'' | 'demas' | string>('');
  // 🔴 El mismo uuid hasta que el servidor conteste: si se fue la red a medio guardar, reintentar no suma doble.
  const uuid = useRef(generateUUID());
  const enVivo = useRef<Contado>({});

  const hacer = useCallback(async (accion: () => Promise<void>) => {
    setOcupado(true); setError('');
    try { await accion(); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar.'); }
    finally { setOcupado(false); }
  }, []);

  // Se cerró a medio contar: se retoma, una sola vez (después manda lo que se teclea aquí).
  const fecha = datos?.fecha;
  useEffect(() => {
    if (!fecha) return;
    void cargarBorradorForm(CLAVE).then(g => {
      const b = g?.datos as Borrador | undefined;
      if (b?.fecha !== fecha) return;
      uuid.current = b.uuid; enVivo.current = b.contado; setContado(b.contado);
    });
  }, [fecha]);

  // el cursor cae en el primer pan (y Esc funciona sin dar clic)
  const lista = useRef<HTMLFormElement>(null);
  const cargado = datos !== null;
  useEffect(() => { (lista.current?.querySelector<HTMLElement>('.recibir-lista input') ?? lista.current)?.focus(); }, [cargado]);

  // estable: si cambiara con cada tecla, el memo de las filas no serviría
  const contar = useCallback((codigo: string, texto: string) => {
    if (!/^\d{0,4}$/.test(texto) || !fecha) return;
    enVivo.current = { ...enVivo.current, [codigo]: texto };
    setContado(enVivo.current);
    void guardarBorradorForm(CLAVE, { fecha, uuid: uuid.current, contado: enVivo.current } satisfies Borrador);
  }, [fecha]);

  const pendientes = useMemo(() => (datos?.renglones ?? []).filter(r => falta(r) > 0 || contado[r.item_code]), [datos, contado]);
  const completos = (datos?.renglones.length ?? 0) - pendientes.length;
  const sinRecibir = pendientes.reduce((s, r) => s + falta(r), 0);
  const { enviar, piezas, deMas } = resumen(datos?.renglones ?? [], contado);

  const guardar = () => hacer(async () => {
    setConfirmar('');
    const d = await posService.recibirPan(uuid.current, enviar);
    await borrarBorradorForm(CLAVE);
    uuid.current = generateUUID();
    enVivo.current = {}; setContado({}); poner(d);
    onRecibido(d.duplicada ? 'Ese viaje ya estaba guardado: no se sumó otra vez' : `Recibiste ${cantidad(piezas)} piezas: ya se pueden vender`);
  });
  const deshacer = (viaje: string) => hacer(async () => {
    setConfirmar('');
    poner(await posService.deshacerRecepcion(viaje));
    onRecibido('Recepción deshecha: ese pan salió de la existencia');
  });

  return (
    <div className="pos-modal-overlay" onKeyDown={e => { if (e.key === 'Escape' && !ocupado && !confirmar) onCerrar(); }}>
      <form ref={lista} tabIndex={-1} className="recibir" role="dialog" aria-modal="true" aria-label="Recibir pan"
        onSubmit={e => { e.preventDefault(); if (!piezas || ocupado) return; if (deMas.length) setConfirmar('demas'); else void guardar(); }}>
        <header className="recibir-cabecera">
          <PackageCheck size={30} aria-hidden="true" />
          <div><h2>Recibir pan{datos && ` · ${datos.destino}`}</h2><p>Cuenta lo que llegó y escríbelo. Lo que no ha llegado, déjalo vacío.</p></div>
          <button type="button" onClick={() => hacer(releer)} disabled={ocupado} aria-label="Volver a leer lo enviado"><RefreshCw size={20} /></button>
          <button type="button" onClick={onCerrar} disabled={ocupado} aria-label="Cerrar"><X size={22} /></button>
        </header>

        {(error || errorLectura) && <p className="recibir-error" role="alert">{error || errorLectura}</p>}
        {!datos && !errorLectura && <p>Cargando…</p>}
        {datos && !datos.abierta && <p className="recibir-error">Matriz ya cerró el envío de hoy: ya se mandó todo y ya no se recibe.{sinRecibir > 0 && ` Quedaron ${cantidad(sinRecibir)} piezas sin recibir.`}</p>}
        {datos && pendientes.length === 0 && (
          <p className="recibir-vacio">{completos ? 'Todo lo enviado ya se recibió.' : 'Matriz todavía no te manda pan hoy. En cuanto lo capture aparece aquí solo.'}</p>
        )}

        {datos && pendientes.length > 0 && (
          <div className="recibir-lista">
            <div className="recibir-fila recibir-fila--titulos"><span /><span className="recibir-pan">Pan</span><span>Mandaron</span><span>Llevas</span><span>Llegaron</span><span /></div>
            {pendientes.map(r => (
              <FilaRecibir key={r.item_code} item_code={r.item_code} producto={r.producto} departamento={r.departamento} enviado={r.enviado}
                recibido={r.recibido} texto={contado[r.item_code] ?? ''} abierta={datos.abierta} contar={contar} />
            ))}
          </div>
        )}

        {datos && datos.viajes.length > 0 && (
          <section className="recibir-viajes">
            <h3>Recibido hoy{completos > 0 && ` · ${completos} ${completos === 1 ? 'pan completo' : 'panes completos'}`}</h3>
            {datos.viajes.map(v => (
              <div key={v.name}><span>{hora(v.hora)} · {v.quien}</span><b>{cantidad(v.piezas)} pz</b>
                {datos.puede_deshacer && <button type="button" disabled={ocupado} onClick={() => setConfirmar(v.name)}>Deshacer</button>}</div>
            ))}
          </section>
        )}

        <footer className="recibir-pie">
          <button type="button" onClick={onCerrar} disabled={ocupado}>Cerrar</button>
          <button type="submit" className="recibir-guardar" disabled={ocupado || !piezas || !datos?.abierta}>
            {ocupado ? 'Guardando…' : piezas ? `Recibir ${cantidad(piezas)} piezas` : 'Recibir'}</button>
        </footer>
      </form>

      {confirmar && (confirmar === 'demas' ? (
        <ConfirmModal title="Llegó más de lo que mandaron" confirmLabel="Sí, eso conté" cancelLabel="Volver a contar"
          description={deMas.map(r => `${r.producto}: ${estado(r, contado[r.item_code]).texto}`).join(' · ')}
          onConfirm={guardar} onCancel={() => setConfirmar('')} loading={ocupado} />
      ) : (
        <ConfirmModal title="Deshacer esta recepción" confirmLabel="Sí, deshacer" cancelLabel="Regresar"
          description="Ese pan sale de la existencia y se vuelve a contar." onConfirm={() => deshacer(confirmar)} onCancel={() => setConfirmar('')} loading={ocupado} />
      ))}
    </div>
  );
}
