import React from 'react';
import { RefreshCw } from 'lucide-react';
import { deptColor, fmt } from '../../../compartido/components/pos/posUtils';
import { cantidad } from '../../../compartido/utils/formato';
import PanDibujo from './PanDibujo';
import './POSCatalogo.css';

const QUEDA_POCO = 10;   // de aquí para abajo, en naranja

/** Memorizada: al marcar un pan cambia SU existencia y solo se repinta esa tarjeta. */
const Tarjeta = React.memo(function Tarjeta({ prod, qty, elegido, agregarProducto }) {
  const agotado = qty !== undefined && qty <= 0;
  return (
    <button
      id={`prod-${prod.item_code}`}
      type="button"
      className={`pos-product-card${agotado ? ' pos-product-card--agotado' : ''}${elegido ? ' pos-product-card--elegido' : ''}`}
      onClick={() => agregarProducto(prod)}
      style={{ '--depto': deptColor(prod.custom_departamento || '') }}
    >
      <PanDibujo nombre={prod.item_name} departamento={prod.custom_departamento} />
      <span className="pos-card-name">{prod.item_name}</span>
      <span className="pos-card-code">
        {prod.item_code}
        {elegido && <kbd>Enter</kbd>}
      </span>
      <span className="pos-card-pie">
        <span className="pos-card-price">{fmt(prod.custom_precio_de_venta)}</span>
        {qty !== undefined && (
          <span className={`pos-card-stock${agotado ? ' pos-card-stock--agotado' : qty <= QUEDA_POCO ? ' pos-card-stock--poco' : ''}`}>
            {qty < 0 ? `Faltan ${cantidad(-qty)} por registrar` : agotado ? 'Agotado' : `Quedan ${cantidad(qty)}`}
          </span>
        )}
      </span>
    </button>
  );
});

function POSCatalogo({
  productosFiltrados,
  todosProductos,
  departamentos,
  departamento,
  setDepartamento,
  loadingProds,
  cargarProductos,
  agregarProducto,
  stockMap,
  codigoElegido,
}) {
  return (
    <section className="pos-catalogo" aria-label="Catálogo">
      <div className="pos-deptos">
        {['', ...departamentos].map(d => (
          <button
            key={d}
            type="button"
            className={`pos-depto${departamento === d ? ' pos-depto--activo' : ''}`}
            aria-pressed={departamento === d}
            onClick={() => setDepartamento(d)}
          >
            {d && <i style={{ background: deptColor(d) }} />}
            {d || 'Todos'}
          </button>
        ))}
        <button
          type="button"
          className="pos-depto pos-recargar"
          onClick={cargarProductos}
          title="Recargar catálogo y existencias"
          aria-label="Recargar catálogo y existencias"
          disabled={loadingProds}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="pos-products-grid">
        {productosFiltrados.length === 0 ? (
          <p className="pos-empty-products">
            {loadingProds ? 'Cargando productos…'
              : todosProductos.length === 0 ? 'No hay productos terminados registrados.'
                : 'Ningún producto coincide.'}
          </p>
        ) : (
          productosFiltrados.map(prod => (
            <Tarjeta key={prod.item_code} prod={prod} qty={stockMap?.get(prod.item_code)}
              elegido={codigoElegido === prod.item_code} agregarProducto={agregarProducto} />
          ))
        )}
      </div>
    </section>
  );
}

export default React.memo(POSCatalogo);
