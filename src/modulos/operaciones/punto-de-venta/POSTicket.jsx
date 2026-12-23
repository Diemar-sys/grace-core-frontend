import React, { useEffect, useRef } from 'react';
import { ShoppingBasket, X } from 'lucide-react';
import { fmt } from '../../../compartido/components/pos/posUtils';
import './POSTicket.css';

function POSTicket({
  ticket,
  cliente,
  setCliente,
  total,
  totalQty,
  cambiarCantidad,
  setCantidadDirecta,
  quitarItem,
  onCobrar,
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
                return (
                  <tr
                    key={item.item_code}
                    ref={activa ? filaActiva : null}
                    className={activa ? 'pos-linea--activa' : ''}
                    aria-selected={activa}
                    onClick={() => setItemSeleccionado(item.item_code)}
                  >
                    <td className="pos-col-codigo">{item.item_code}</td>
                    <td className="pos-col-nombre">{item.item_name}</td>
                    <td className="pos-col-precio">{fmt(item.precio)}</td>
                    <td className="pos-col-cant">
                      <div className="pos-cant">
                        <button type="button" onClick={() => cambiarCantidad(item.item_code, -1)} aria-label={`Uno menos de ${item.item_name}`}>−</button>
                        <input
                          id={`qty-${item.item_code}`}
                          type="number"
                          min="1"
                          aria-label={`Cantidad de ${item.item_name}`}
                          value={item.qty}
                          onChange={e => setCantidadDirecta(item.item_code, e.target.value)}
                        />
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
