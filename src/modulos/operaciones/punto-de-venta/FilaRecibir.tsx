import { memo, type KeyboardEvent } from 'react';
import { cantidad } from '../../../compartido/utils/formato';
import PanDibujo from './PanDibujo';
import { estado } from './recepcion';

interface Props {
  item_code: string; producto: string; departamento: string; enviado: number; recibido: number;
  texto: string; abierta: boolean; contar: (codigo: string, texto: string) => void;
}

/** Enter baja al siguiente pan; guardar es con el botón. */
const bajar = (ev: KeyboardEvent<HTMLInputElement>) => {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const campos = [...ev.currentTarget.form!.querySelectorAll<HTMLInputElement>('.recibir-lista input')];
  campos[campos.indexOf(ev.currentTarget) + 1]?.focus();
};

/** Props sueltas (no el renglón): al releer llegan objetos nuevos y con memo solo se repinta el pan que cambió. */
export default memo(function FilaRecibir({ texto, abierta, contar, ...r }: Props) {
  const e = estado(r, texto);
  return (
    <label className="recibir-fila">
      <PanDibujo nombre={r.producto} departamento={r.departamento} />
      <span className="recibir-pan">{r.producto}<small>{r.item_code}</small></span>
      <b key={r.enviado} className="recibir-mandaron">{cantidad(r.enviado)}</b><span className="recibir-llevas">{cantidad(r.recibido)}</span>
      <input inputMode="numeric" autoComplete="off" aria-label={`Llegaron de ${r.producto}`} value={texto} disabled={!abierta}
        onChange={ev => contar(r.item_code, ev.target.value)} onFocus={ev => ev.target.select()} onKeyDown={bajar} />
      <span className={`recibir-estado recibir-estado--${e.tono}`}>{e.texto}</span>
    </label>
  );
});
