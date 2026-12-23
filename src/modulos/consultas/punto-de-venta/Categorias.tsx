import { deptColor } from '../../../compartido/components/pos/posUtils';
import { cantidad, pesos } from '../../../compartido/utils/formato';

interface Props { filas: { nombre: string; piezas: number; total: number }[]; total: number; }

/** Ventas por categoría con barra; la comparten Historial y Corte. */
export default function Categorias({ filas, total }: Props) {
  if (!filas.length) return <p>Sin ventas.</p>;
  return (
    <ul className="cats">
      {filas.map(f => {
        const pct = total > 0 ? (f.total / total) * 100 : 0;
        return (
          <li key={f.nombre}>
            <span className="cats-nombre"><i style={{ background: deptColor(f.nombre) }} />{f.nombre}</span>
            <strong>{pesos(f.total)}</strong>
            <span className="cats-barra"><i style={{ width: `${pct}%`, background: deptColor(f.nombre) }} /></span>
            <small>{cantidad(f.piezas)} pz</small><small className="cats-pct">{pct.toFixed(0)}%</small>
          </li>
        );
      })}
    </ul>
  );
}
