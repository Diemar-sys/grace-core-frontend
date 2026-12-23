// Producción realizada (17-dic, Diemar): tercera pestaña de la Hoja del día (con su misma fecha). Héctor captura cuántas piezas de cada pan EN VERDAD salieron
// (dulce, repostería y panquelería: pizza y pan blanco todavía no). La Hoja no deja mandar más de eso entre todos los
// destinos. Lo que deben sacar, el alcance, quién captura y el tope los decide el SERVIDOR; aquí solo se pinta y se
// guarda casilla por casilla al salir de ella (Enter baja a la siguiente).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { claseDiferencia } from '../../../compartido/utils/entregaPueblo';
import AgregarPanVivo from './AgregarPanVivo';
import { pedidoVivoService, type HojaRealizado } from './frappePedidoVivo';
import { agruparPorSeccion, piezasDeTexto, type EstadoCelda } from './rejilla';
import { aplicarRealizado, avisoTocaRegreso, conAvisoExistencia, conSigno, filaRealizado } from './realizado';
import { escucharRealtime } from './realtime';
import '../../../compartido/styles/global.css';
import './PedidoVivo.css';

const idCasilla = (fila: number) => `rz-${fila}`;

export default function Realizado({ fecha, onFecha }: { fecha: string; onFecha: (f: string) => void }) {
  const [hoja, setHoja] = useState<HojaRealizado | null>(null);
  const [error, setError] = useState('');
  const [texto, setTexto] = useState<Record<string, string>>({});
  const [estado, setEstado] = useState<Record<string, EstadoCelda>>({});

  const cargar = useCallback(async () => {
    setError('');
    try {
      setHoja(await pedidoVivoService.abrirRealizado(fecha));
      setTexto({}); setEstado({});
    } catch (e) { setHoja(null); setError((e as Error).message); }
  }, [fecha]);
  useEffect(() => { cargar(); }, [cargar]);

  // en vivo: lo que la Hoja manda (ENVIADO) y lo que otro captura baja «Quedan» sin releer; al reconectar, relee
  const sitio = hoja?.sitio, dia = hoja?.fecha;
  const panesRef = useRef(hoja?.panes ?? []);   // el socket se suscribe una vez: lee los panes de ahora por ref
  panesRef.current = hoja?.panes ?? [];
  useEffect(() => {
    if (!sitio || !dia) return;
    return escucharRealtime(sitio, {
      alEvento: (evento, datos) => {
        const d = datos as { fecha?: string; enviado?: Record<string, number>; realizadas?: Record<string, number> };
        if (evento !== 'hoja_existencia' || d?.fecha !== dia) return;
        // 22-dic: con regreso de ayer, lo «sin mandar» lo cuenta el servidor por camioneta: se relee (un número viejo no)
        if (avisoTocaRegreso(panesRef.current, d)) { cargar(); return; }
        setHoja(h => (h ? { ...h, panes: conAvisoExistencia(h.panes, d) } : h));
      },
      alConectar: reconexion => { if (reconexion) cargar(); },
      alCaer: () => { /* reconecta solo */ },
    });
  }, [sitio, dia, cargar]);

  const secciones = useMemo(() => agruparPorSeccion(hoja?.panes ?? []), [hoja]);
  const filaDe = useMemo(() => new Map((hoja?.panes ?? []).map((p, i) => [p.item_code, i])), [hoja]);
  const capturados = hoja?.panes.filter(p => p.realizadas !== null).length ?? 0;

  const guardar = async (item: string) => {
    const t = texto[item];
    const actual = hoja?.panes.find(p => p.item_code === item)?.realizadas;
    if (t === undefined || !hoja || (t.trim() === '' && actual === null)) return;
    const piezas = piezasDeTexto(t);
    if (piezas === null) { setEstado(s => ({ ...s, [item]: 'error' })); return; }
    if (piezas === actual) { setTexto(({ [item]: _, ...r }) => r); return; }
    setEstado(s => ({ ...s, [item]: 'guardando' }));
    try {
      const g = await pedidoVivoService.guardarRealizado(hoja.fecha, item, piezas);
      setHoja(h => h && { ...h, panes: aplicarRealizado(h.panes, g) });
      setTexto(({ [item]: _, ...r }) => r);
      setEstado(({ [item]: _, ...r }) => r);
    } catch (e) {
      setEstado(s => ({ ...s, [item]: 'error' }));
      setError((e as Error).message);
    }
  };

  const mover = (e: KeyboardEvent<HTMLInputElement>, fila: number) => {
    const paso = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!paso) return;
    e.preventDefault();
    const sig = document.getElementById(idCasilla(fila + paso)) as HTMLInputElement | null;
    sig?.focus(); sig?.select();
  };

  return (
      <div className="pv rz">
        <section className="pv-filtros">
          <label className="pv-campo">
            <span className="pv-etq">Fecha</span>
            <input type="date" value={fecha} onChange={e => onFecha(e.target.value)} />
          </label>
          {hoja?.pedido && (
            <div className="pv-campo">
              <span className="pv-etq">Capturados</span>
              <div className="pv-fila">
                <span className={'pv-pildora' + (capturados < hoja.panes.length ? ' reabierto' : '')}>
                  {capturados} de {hoja.panes.length}
                </span>
                {hoja.tope && <span className="pv-pildora" title="La Hoja no deja mandar más de lo realizado">Tope en la Hoja</span>}
              </div>
            </div>
          )}
          {/* 18-dic: el pan que salió sin pedirse entra aquí (Héctor también); si no, no tiene renglón y el tope no lo deja mandar */}
          {hoja && <AgregarPanVivo fecha={hoja.fecha} onAgregado={cargar} onError={setError} />}
        </section>
        {error && <div className="pv-error" onClick={() => setError('')}>{error}</div>}
        {hoja && !hoja.pedido && <div className="pv-error">No hay pedido del {hoja.fecha}.</div>}

        {hoja?.pedido && (
          <div className="pv-marco rz-marco">
            <table className="pv-tabla rz-tabla">
              <thead>
                <tr className="pv-destinos">
                  <th className="pv-fija pv-clave">Clave</th>
                  <th className="pv-fija pv-producto">Producto</th>
                  <th className="pv-cp">Charolas</th><th className="pv-cp">Piezas</th>
                  <th>Deben sacar</th><th title="Lo que las camionetas regresaron en su última salida">De ayer</th>
                  <th className="pv-mia">Realizadas</th><th>Diferencia</th><th>Quedan</th>
                </tr>
              </thead>
              {secciones.map(s => (
                <tbody key={s.nombre}>
                  <tr className="pv-seccion"><td colSpan={9}>{s.nombre}</td></tr>
                  {s.panes.map(p => {
                    const f = filaRealizado(p);
                    const fila = filaDe.get(p.item_code) ?? 0;
                    return (
                      <tr key={p.item_code}>
                        <td className="pv-fija pv-clave">{p.item_code}</td>
                        <td className="pv-fija pv-producto">{p.producto}</td>
                        <td className="pv-cp">{f.charolas || ''}</td><td className="pv-cp">{f.piezas || ''}</td>
                        <td className="rz-num">{p.deben || ''}</td>
                        {/* 22-dic (Diemar): una línea por camioneta, «ISMA: 5» y abajo «MARTIN: 2» */}
                        <td className="rz-num rz-ayer">
                          {Object.entries(p.ayer_por ?? {}).map(([camioneta, n]) => <div key={camioneta}>{`${camioneta}: ${n}`}</div>)}
                        </td>
                        <td className={'pv-celda ' + (estado[p.item_code] ?? '')}
                          title={p.capturado_por ? `${p.capturado_por} · ${p.capturado_a ?? ''}` : 'Sin capturar'}>
                          <input id={idCasilla(fila)} inputMode="numeric" aria-label={`Realizadas ${p.producto}`}
                            value={texto[p.item_code] ?? (p.realizadas === null ? '' : String(p.realizadas))}
                            onChange={e => setTexto(t => ({ ...t, [p.item_code]: e.target.value }))}
                            onBlur={() => { guardar(p.item_code); }}
                            onKeyDown={e => mover(e, fila)} />
                        </td>
                        <td className="rz-num">
                          {f.diferencia !== null && <span className={claseDiferencia(f.diferencia)}>{conSigno(f.diferencia)}</span>}
                        </td>
                        <td className="rz-num" title={p.sin_mandar ? `${p.sin_mandar} de lo que regresó ayer sin mandar a su camioneta` : undefined}>
                          {f.quedan ?? ''}{p.sin_mandar ? <span className="rz-ayer"> ({p.sin_mandar} de ayer)</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </div>
  );
}
