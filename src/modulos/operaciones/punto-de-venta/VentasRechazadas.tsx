import { useState } from 'react';
import { fmt } from '../../../compartido/components/pos/posUtils';
import type { OutboxVenta } from '../../../compartido/db/db';

interface Props { ventas: OutboxVenta[]; onReintentar: () => Promise<void>; onCerrar: () => void; }
interface Linea { item_code: string; item_name: string; qty: number; }

const cuando = (iso?: string) => (iso
  ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Sin fecha');

/** Ventas ya cobradas que el servidor rechazó: cuándo, cuánto y POR QUÉ. 🔴 Aquí no se borran: es dinero que sí entró a la caja. */
export default function VentasRechazadas({ ventas, onReintentar, onCerrar }: Props) {
  const [ocupado, setOcupado] = useState(false);
  const reintentar = async () => {
    setOcupado(true);
    try { await onReintentar(); } finally { setOcupado(false); }
  };
  return (
    <div className="pos-modal-overlay" onKeyDown={e => { if (e.key === 'Escape' && !ocupado) onCerrar(); }}>
      <div className="pos-espera-modal" role="dialog" aria-modal="true" aria-label="Ventas que no se guardaron">
        <div className="pos-modal-header"><h3>Ventas que no se guardaron</h3></div>
        <div className="pos-espera-list">
          {ventas.map(v => (
            <div key={v.uuid} className="pos-espera-item">
              <div className="pos-espera-info">
                <span className="pos-espera-hora">{cuando(v.created_at)}</span>
                <span className="pos-espera-meta">{fmt(v.total as number)}</span>
                <strong className="pos-rechazo-motivo">{v.error || 'El servidor no dijo por qué.'}</strong>
                <div className="pos-espera-productos">
                  {((v.items as Linea[] | undefined) ?? []).map(i => <span key={i.item_code} className="pos-espera-prod-tag">{i.qty}× {i.item_name}</span>)}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="pos-modal-footer">
          <button type="button" className="pos-modal-cancel" autoFocus onClick={onCerrar} disabled={ocupado}>Cerrar</button>
          <button type="button" className="pos-modal-confirm" onClick={reintentar} disabled={ocupado}>{ocupado ? 'Enviando…' : 'Volver a enviar'}</button>
        </div>
      </div>
    </div>
  );
}
