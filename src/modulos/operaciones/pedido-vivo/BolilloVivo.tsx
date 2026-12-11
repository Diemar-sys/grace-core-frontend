// Bolillo por tandas del pedido en vivo (10-dic): la pestaña BOLILLO del Excel. Un bloque por destino con sus tandas
// (plantilla fija del servidor), BOLILLO · TELERA · MINI · BAGUET en CHAROLAS, su suma, y al final los TOTALES por
// tipo. Solo pinta: lo tecleado, el guardado y el socket viven en `PedidoVivo` (así «Guardar y enviar» también
// guarda lo que quedó aquí sin guardar).
import { useMemo, type KeyboardEvent } from 'react';
import type { BolilloVivo as Bolillo } from './frappePedidoVivo';
import { enCharolas, etiquetaTanda, llaveTanda, sumaDestino, totalesPorTipo } from './tandasBolillo';
import { pasoDeTecla, type EstadoCelda } from './rejilla';

interface Props {
  bolillo: Bolillo;
  etiquetas?: Record<string, string>;
  editables: Set<string>;
  cerrado: boolean;
  texto: Record<string, string>;
  estado: Record<string, EstadoCelda>;
  onTeclear: (k: string, valor: string) => void;
  onSalir: (destino: string, tanda: number, item: string) => void;
}

const idCasilla = (col: number, fila: number) => `bv-${col}-${fila}`;

export default function BolilloVivo({ bolillo, etiquetas, editables, cerrado, texto, estado, onTeclear, onSalir }: Props) {
  const totales = useMemo(() => totalesPorTipo(bolillo), [bolillo]);
  const filas = bolillo.destinos.reduce((n, d) => n + d.tandas.length, 0);
  const ppc = Object.fromEntries(bolillo.items.map(i => [i.item_code, i.por_charola]));

  // flechas y Enter como en la rejilla: salta lo que no se teclea; al llegar selecciona
  const mover = (e: KeyboardEvent<HTMLInputElement>, col: number, fila: number) => {
    const paso = pasoDeTecla(e.key);
    if (!paso) return;
    e.preventDefault();
    const [dc, df] = paso;
    for (let c = col + dc, f = fila + df; c >= 0 && c < bolillo.items.length && f >= 0 && f < filas; c += dc, f += df) {
      const el = document.getElementById(idCasilla(c, f)) as HTMLInputElement | null;
      if (el) { el.focus(); el.select(); return; }
    }
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  let fila = -1;
  return (
    <div className="pv-bolillo">
      <table className="pv-tabla">
        <thead>
          <tr className="pv-destinos">
            <th className="pv-fija pv-bv-tanda">Tanda</th>
            {bolillo.items.map(i => <th key={i.item_code}>{i.nombre} <small>×{i.por_charola}</small></th>)}
          </tr>
        </thead>
        {bolillo.destinos.map(d => {
          const mia = editables.has(d.destino) && !cerrado;
          const suma = sumaDestino(d.tandas);
          return (
            <tbody key={d.destino}>
              <tr className="pv-seccion"><td colSpan={bolillo.items.length + 1}>{etiquetas?.[d.destino] ?? d.destino}</td></tr>
              {d.tandas.map(t => {
                fila += 1;
                const f = fila;
                return (
                  <tr key={t.tanda}>
                    <td className="pv-fija pv-bv-tanda" title={t.total ? `Suma en ${t.total}` : ''}>{etiquetaTanda(t)}</td>
                    {bolillo.items.map((i, col) => {
                      const k = llaveTanda(d.destino, t.tanda, i.item_code);
                      const valor = texto[k] ?? enCharolas(t.piezas[i.item_code] ?? 0, i.por_charola);
                      if (!mia) return <td key={i.item_code} className="pv-ajena">{valor}</td>;
                      return (
                        <td key={i.item_code} className={'pv-celda ' + (estado[k] ?? '')}>
                          <input id={idCasilla(col, f)} inputMode="decimal" value={valor}
                            aria-label={`${d.destino} ${etiquetaTanda(t)} ${i.nombre}`}
                            onChange={e => onTeclear(k, e.target.value)}
                            onBlur={() => onSalir(d.destino, t.tanda, i.item_code)}
                            onKeyDown={e => mover(e, col, f)} />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr className="pv-bv-suma">
                <td className="pv-fija pv-bv-tanda">Total {etiquetas?.[d.destino] ?? d.destino}</td>
                {bolillo.items.map(i => <td key={i.item_code}>{enCharolas(suma[i.item_code] ?? 0, ppc[i.item_code])}</td>)}
              </tr>
            </tbody>
          );
        })}
        <tbody className="pv-bv-totales">
          <tr className="pv-seccion"><td colSpan={bolillo.items.length + 1}>Totales</td></tr>
          {[...bolillo.totales, 'G.TOTAL'].map(k => (
            <tr key={k} className={k === 'G.TOTAL' ? 'pv-bv-gran' : ''}>
              <td className="pv-fija pv-bv-tanda">{k}</td>
              {bolillo.items.map(i => <td key={i.item_code} className="pv-cp">{enCharolas(totales[k]?.[i.item_code] ?? 0, ppc[i.item_code])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
