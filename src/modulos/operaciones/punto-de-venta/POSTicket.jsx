import React, { useEffect, useRef } from 'react';
import { ShoppingBasket, Trash2, X } from 'lucide-react';
import { fmt } from '../../../compartido/components/pos/posUtils';
import { cantidad } from '../../../compartido/utils/formato';
import './POSTicket.css';

/** Se pasó de lo que hay: avisa ANTES de cobrar, no bloquea (el pan ya está en la mano del cliente). */
function avisoDeFalta(queda, qty) {
  if (!(queda < 0)) return null;
  const hay = queda + qty;
  return hay > 0 ? `Ya no alcanza: el sistema tiene ${cantidad(hay)}` : 'Ya no hay en el sistema';
}

function POSTicket({
  ticket,
  disponible,
  cliente,
  setCliente,
  total,
  totalQty,
  cambiarCantidad,
  onCantidad,
  quitarItem,
  onCobrar,
  onVaciar,
  itemSeleccionado,
  setItemSeleccionado,
}) {
  const filaActiva = useRef(null);
  // El último agregado siempre a la vista, aunque el ticket sea largo
  useEffect(() => { filaActiva.current?.scrollIntoView?.({ block: 'nearest' }); }, [itemSeleccionado, ticket.length]);

  return (
    <section className="pos-ticket" aria-label="Ticket de venta">
      <header className="pos-ticket-header">
        <h2>Venta</h2>
        {ticket.length > 0 && <button type="button" className="pos-vaciar" onClick={onVaciar}><Trash2 size={16} />Vaciar</button>}
        <label>Cliente
          <input id="pos-cliente" type="text" value={cliente} onChange={e => setCliente(e.target.value)} placeholder="Público en General" />
        </label>
      </header>

      <div className="pos-ticket-items">
        {ticket.length === 0 ? (
          <div className="pos-ticket-empty">
            <ShoppingBasket size={52} strokeWidth={1.4} aria-hidden="true" />
            <strong>Listo para vender</strong>
            <span>Teclea o escanea un código, o elige un producto del catálogo.</span>
          </div>
        ) : (
          <table className="pos-lineas">
            <thead>
              <tr>
                <th className="pos-col-codigo">Código</th><th className="pos-col-nombre">Descripción</th>
                <th className="pos-col-precio">Precio</th><th className="pos-col-cant">Cantidad</th>
                <th className="pos-col-importe">Importe</th><th className="pos-col-quitar"><span className="pos-solo-lector">Quitar</span></th>
              </tr>
            </thead>
            <tbody>
              {ticket.map(item => {
                const activa = itemSeleccionado === item.item_code;
                const falta = avisoDeFalta(disponible.get(item.item_code), item.qty);
                return (
                  <tr
                    key={item.item_code}
                    ref={activa ? filaActiva : null}
                    className={`${activa ? 'pos-linea--activa' : ''}${falta ? ' pos-linea--falta' : ''}`}
                    aria-selected={activa}
                    onClick={() => setItemSeleccionado(item.item_code)}
                  >
                    <td className="pos-col-codigo">{item.item_code}</td>
                    <td className="pos-col-nombre">{item.item_name}{falta && <span className="pos-falta" role="status">{falta}</span>}</td>
                    <td className="pos-col-precio">{fmt(item.precio)}</td>
                    <td className="pos-col-cant">
                      <div className="pos-cant">
                        <button type="button" onClick={() => cambiarCantidad(item.item_code, -1)} aria-label={`Uno menos de ${item.item_name}`}>−</button>
                        <button type="button" className="pos-cant-num" onClick={() => onCantidad(item.item_code)} aria-label={`Cantidad de ${item.item_name}: ${item.qty}`}>{item.qty}</button>
                        <button type="button" onClick={() => cambiarCantidad(item.item_code, +1)} aria-label={`Uno más de ${item.item_name}`}>+</button>
                      </div>
                    </td>
                    <td className="pos-col-importe">{fmt(item.qty * item.precio)}</td>
                    <td className="pos-col-quitar">
                      <button type="button" className="pos-quitar" aria-label={`Quitar ${item.item_name}`}
                        onClick={e => { e.stopPropagation(); quitarItem(item.item_code); }}>
                        <X size={17} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <footer className="pos-total">
        <div className="pos-total-cuenta">
          <strong>{totalQty}</strong> {totalQty === 1 ? 'pieza' : 'piezas'}
          <span>{ticket.length} {ticket.length === 1 ? 'producto' : 'productos'}</span>
        </div>
        <div className="pos-total-monto" aria-live="polite"><span>Total</span>{fmt(total)}</div>
        <button id="pos-btn-cobrar" type="button" className="pos-cobrar" disabled={ticket.length === 0} onClick={onCobrar}>
          Cobrar <kbd>F10</kbd>
        </button>
      </footer>
    </section>
  );
}

export default React.memo(POSTicket);
