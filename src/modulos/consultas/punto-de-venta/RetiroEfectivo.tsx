import { useState, type ReactNode } from 'react';
import { posService } from '../../../compartido/services/frappePOS';
import { generateUUID } from '../../../compartido/db/uuid';
import { pesos } from '../../../compartido/utils/formato';
import { imprimirTicketCaja, leerMonto, renglonesRetiro } from './corteTicket';
import './CorteCaja.css';

interface Props {
  /** Sin caja = la de la sesión: es lo que manda el POS. */
  caja?: string;
  onHecho: (aviso: string) => void;
  onOcupado?: (ocupado: boolean) => void;
  children?: ReactNode;
}

/** Retiro de efectivo con su propio ticket: el mismo formulario en el POS y en el corte. */
export default function RetiroEfectivo({ caja, onHecho, onOcupado, children }: Props) {
  const [importe, setImporte] = useState('');
  const [motivo, setMotivo] = useState('');
  // el mismo hasta que se guarde: si se perdió la respuesta, volver a apretar no saca el dinero dos veces
  const [uuid, setUuid] = useState(generateUUID);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const ocupar = (si: boolean) => { setOcupado(si); onOcupado?.(si); };

  const retirar = async () => {
    ocupar(true); setError('');
    try {
      const r = await posService.retirarCaja(importe, motivo, uuid, caja);
      setImporte(''); setMotivo(''); setUuid(generateUUID());   // ya quedó: si el ticket falla no se vuelve a capturar
      await imprimirTicketCaja('RETIRO DE EFECTIVO', r.name, renglonesRetiro(r));
      ocupar(false);
      onHecho(`Retiro de ${pesos(r.importe)} registrado`);
    } catch (e) {
      ocupar(false);
      setError(e instanceof Error ? e.message : 'No se pudo registrar el retiro.');
    }
  };

  return (
    <form className="corte-card corte-retiro" onSubmit={e => { e.preventDefault(); if (!ocupado) void retirar(); }}>
      <h3>Retiro de efectivo</h3>
      <p>Anota lo que sale de la caja. Imprime su propio ticket y se descuenta en el corte.</p>
      <label className="corte-campo"><span>Importe</span>
        <input className="corte-monto" inputMode="decimal" autoComplete="off" placeholder="0.00" autoFocus={!caja} value={importe} onChange={e => setImporte(e.target.value)} /></label>
      <label className="corte-campo"><span>Motivo</span>
        <input className="corte-monto corte-monto--texto" autoComplete="off" maxLength={140} placeholder="Ej. pago de agua" value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      {error && <p className="corte-msg corte-msg--falta" role="alert">{error}</p>}
      <div className="corte-retiro-pie">
        {children}
        <button className="corte-btn corte-btn--principal" disabled={ocupado || !leerMonto(importe) || !motivo.trim()}>{ocupado ? 'Registrando…' : 'Registrar retiro'}</button>
      </div>
    </form>
  );
}
