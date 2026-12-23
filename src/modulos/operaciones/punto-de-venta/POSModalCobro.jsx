import { useEffect, useRef, useState } from 'react';
import { Banknote, CreditCard, Landmark } from 'lucide-react';
import { fmt, pasarSaldo, teclearPago, todoCon } from '../../../compartido/components/pos/posUtils';
import './POSModalCobro.css';

const METODOS = [
  { key: 'Efectivo', Icono: Banknote },
  { key: 'Tarjeta', Icono: CreditCard },
  { key: 'Transferencia', Icono: Landmark },
];
const BILLETES = [50, 100, 200, 500, 1000];

/** Abre con todo en efectivo y seleccionado (como SICAR): Enter = pago exacto; teclear 200 = calcula el cambio.
 *  Clic en otra forma = el saldo se pasa ahí. 🔴 Con clic y no al recibir foco: un Tab de paso no mueve dinero. */
function POSModalCobro({
  total,
  cliente,
  pagos,
  setPagos,
  pendiente,
  cambio,
  importeOk,
  loadingCobro,
  errorCobro,
  onConfirmar,
  onCancelar,
}) {
  const [destino, setDestino] = useState({ saldo: 'Efectivo', antes: null });
  const efectivo = useRef(null);
  useEffect(() => { efectivo.current?.focus(); efectivo.current?.select(); }, []);

  const aplicar = ({ pagos: nuevos, ...resto }) => { setPagos(nuevos); setDestino(resto); };
  const teclear = (key, value) => {
    if (/^\d*\.?\d{0,2}$/.test(value)) aplicar(teclearPago({ pagos, ...destino }, key, value, total));
  };
  const elegirCasilla = (key, input) => {
    aplicar(pasarSaldo({ pagos, ...destino }, key, total));
    requestAnimationFrame(() => input.select());   // teclear reemplaza el saldo copiado
  };

  return (
    <div
      id="pos-modal-cobrar"
      className="pos-modal-overlay"
      onClick={e => { if (e.target === e.currentTarget && !loadingCobro) onCancelar(); }}
      onKeyDown={e => { if (e.key === 'Escape' && !loadingCobro) onCancelar(); }}
    >
      <form className="cobro" role="dialog" aria-modal="true" aria-label="Cobrar venta"
        onSubmit={e => { e.preventDefault(); if (importeOk && !loadingCobro) onConfirmar(); }}>
        <header className="cobro-total">
          <span>Total a pagar</span>
          <strong>{fmt(total)}</strong>
          <span>{cliente}</span>
        </header>

        <div className="cobro-metodos">
          {METODOS.map(({ key, Icono }) => (
            <div key={key} className={`cobro-metodo${parseFloat(pagos[key]) > 0 ? ' cobro-metodo--activo' : ''}`}>
              <button type="button" onClick={() => aplicar(todoCon(key, total))} title={`Todo con ${key.toLowerCase()}`}>
                <Icono size={30} strokeWidth={1.7} aria-hidden="true" />{key}
              </button>
              <input
                id={`pago-${key.toLowerCase()}`}
                ref={key === 'Efectivo' ? efectivo : null}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label={`Pago con ${key.toLowerCase()}`}
                placeholder="0.00"
                value={pagos[key]}
                onChange={e => teclear(key, e.target.value)}
                onFocus={e => e.target.select()}
                onClick={e => elegirCasilla(key, e.currentTarget)}
              />
            </div>
          ))}
        </div>

        <p className="cobro-ayuda">Toca una forma para pasarle el saldo. Para combinar, teclea una parte: el resto se acomoda solo.</p>

        <div className="cobro-billetes" aria-label="Billete recibido">
          {BILLETES.filter(n => n >= total).map(n => (
            <button key={n} type="button" onClick={() => teclear('Efectivo', String(n))}>${n}</button>
          ))}
        </div>

        <div className={`cobro-cambio${pendiente > 0 ? ' cobro-cambio--falta' : ''}`} aria-live="polite">
          <span>{pendiente > 0 ? 'Falta' : 'Cambio'}</span>
          <strong>{fmt(pendiente > 0 ? pendiente : cambio)}</strong>
        </div>

        {errorCobro && <div className="pos-modal-error" role="alert">{errorCobro}</div>}

        <footer className="cobro-pie">
          <button id="pos-modal-cancelar" type="button" onClick={onCancelar} disabled={loadingCobro}>Cancelar <kbd>Esc</kbd></button>
          <button id="pos-modal-confirmar" type="submit" className="cobro-aceptar" disabled={loadingCobro || !importeOk}>
            {loadingCobro ? 'Registrando…' : <>Cobrar <kbd>Enter</kbd></>}
          </button>
        </footer>
      </form>
    </div>
  );
}

export default POSModalCobro;
