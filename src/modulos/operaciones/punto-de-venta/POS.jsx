import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Layout from '../../../app/Layout';
import POSCodigo from './POSCodigo';
import POSCatalogo from './POSCatalogo';
import POSTicket from './POSTicket';
import POSModalCobro from './POSModalCobro';
import POSModalEspera from './POSModalEspera';
import POSModalCantidad from './POSModalCantidad';
import RecibirPan from './RecibirPan';
import RetiroEfectivo from '../../consultas/punto-de-venta/RetiroEfectivo';
import VentasRechazadas from './VentasRechazadas';
import { usePorRecibir } from './usePorRecibir';
import { porContar } from './recepcion';
import {
  fmt, calcularCobro, buscarProductos, elegirProducto, leerCodigo, pagarTodoCon, MAX_PIEZAS_CODIGO, PAGOS_VACIOS,
} from '../../../compartido/components/pos/posUtils';
import { generarHTMLTicket } from '../../../compartido/utils/print/ticketTemplate';
import { imprimirHTML } from '../../../compartido/utils/print/printUtils';
import { imprimirTicketTermico } from '../../../compartido/services/printService';
import { posService } from '../../../compartido/services/frappePOS';
import '../../../compartido/styles/global.css';
import './POS.css';
import '../../../compartido/styles/pos/POSModals.css';
import { db } from '../../../compartido/db/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { seedCatalogo, seedStock, drainOutbox, leerRechazadas, reintentarErrores } from '../../../compartido/db/sync';
import { folioTicket, generateUUID } from '../../../compartido/db/uuid';
import { DEFAULT_CUSTOMER } from '../../../compartido/config/constants';


/** Pantalla touch: tocar un botón o un renglón NO se lleva el cursor del código. 🔴 Si se lo lleva, el siguiente escaneo
 *  se pierde y el Enter del lector vuelve a presionar el último pan: se cobra de más. */
function conservarCursor(e) {
  if (!e.target.closest('button, tbody tr')) return;
  e.preventDefault();
  const campo = document.getElementById('pos-busqueda');
  campo?.focus();
  campo?.select();   // el código siguiente reemplaza lo que haya
}

function PuntoDeVenta() {
  // ── Catálogo ──────────────────────────────────

  // Constante para obtener los productos de Dexie en tiempo real
  const todosProductos = useLiveQuery(() => db.catalogo.toArray(), [], []);
  const stockRaw = useLiveQuery(() => db.stock.toArray(), [], []);
  const stockMap = useMemo(
    // `factor`: el abarrote por Kg se guarda en kilos y se vende por bolsa → bolsas que hay
    () => {
      if (!stockRaw.length) return new Map();   // aún no se lee: no decir «Agotado» de todo
      const hay = new Map(stockRaw.map(s => [s.item_code, s.qty]));
      return new Map(todosProductos.map(p => [p.item_code, Math.floor((hay.get(p.item_code) || 0) / (p.factor || 1) + 1e-6)]));
    },
    [stockRaw, todosProductos]
  );

  const departamentos = useMemo(() => {
    const depts = new Set();
    todosProductos.forEach(p => {
      if (p.custom_departamento) {
        p.custom_departamento.split(',').forEach(d => {
          const t = d.trim();
          if (t) depts.add(t);
        });
      }
    });
    return Array.from(depts).sort();
  }, [todosProductos]);

  const [busqueda, setBusqueda] = useState('');
  const [departamento, setDepartamento] = useState('');
  const [loadingProds, setLoadingProds] = useState(false);

  // ── Ticket ────────────────────────────────────
  const [ticket, setTicket] = useState([]);
  const [cliente, setCliente] = useState(DEFAULT_CUSTOMER);

  // ── Espera ────────────────────────────────────
  const [enEspera, setEnEspera] = useState([]);
  const [modalEspera, setModalEspera] = useState(false);

  // Lo que queda DESPUÉS de lo que ya está en el ticket y en espera: baja al ir marcando. Solo es pantalla;
  // la existencia guardada baja una vez, al cobrar (`ventaGuardada`: ya bajó, falta imprimir → no restar otra vez).
  const [ventaGuardada, setVentaGuardada] = useState(false);
  const disponible = useMemo(() => {
    const queda = new Map(stockMap);
    for (const renglones of [ventaGuardada ? [] : ticket, ...enEspera.map(e => e.ticket)]) {
      for (const i of renglones) if (queda.has(i.item_code)) queda.set(i.item_code, queda.get(i.item_code) - i.qty);
    }
    return queda;
  }, [stockMap, ticket, enEspera, ventaGuardada]);
  const disponibleAhora = useRef(disponible);   // para avisar sin recrear agregarProducto (repintaría las 277 tarjetas)
  useEffect(() => { disponibleAhora.current = disponible; }, [disponible]);

  // ── Selección + cantidad ──────────────────────
  const [itemSeleccionado, setItemSeleccionado] = useState(null);
  const [modalCantidad, setModalCantidad] = useState(false);
  const [recibiendo, setRecibiendo] = useState(false);
  const [retirando, setRetirando] = useState(false);
  const [retiroOcupado, setRetiroOcupado] = useState(false);
  const { datos: porRecibir, error: errorRecibir, releer: releerRecibir, poner: ponerRecibido } = usePorRecibir();

  // ── Cobro ───────────────────────────────────
  const [modalCobrar, setModalCobrar] = useState(false);
  const [pagos, setPagos] = useState(PAGOS_VACIOS);
  const [loadingCobro, setLoadingCobro] = useState(false);
  const [errorCobro, setErrorCobro] = useState('');

  // ── Toast ─────────────────────────────────────
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);

  // ─────────────────────────────────────────────
  // CARGA INICIAL
  // ─────────────────────────────────────────────
  const cargarProductos = useCallback(async () => {
    setLoadingProds(true);
    try {
      await Promise.all([seedCatalogo(), seedStock()]);
    }
    finally {
      setLoadingProds(false);
    }
  }, []);

  useEffect(() => { cargarProductos(); }, [cargarProductos]);
  useEffect(() => { posService.guardarDatosTicket().catch(() => {}); }, []);   // si falla, se usa lo ya guardado

  // Ventas rechazadas por el server (outbox estado='error'): sin este contador
  // una venta cobrada en mostrador podía morir invisible en la cola. La banda
  // la hace visible; «Ver» dice el motivo y la regresa a 'pendiente' para reintentar.
  const [rechazadas, setRechazadas] = useState([]);
  const [viendoRechazadas, setViendoRechazadas] = useState(false);
  const refrescarErrores = useCallback(() => {
    leerRechazadas().then(setRechazadas).catch(() => {});
  }, []);

  // Drain del outbox: al montar (por si quedaron ventas offline de una sesión
  // anterior) y cada vez que vuelve la red. El tercer trigger es post-venta,
  // dentro de confirmarVenta. Wrapper: el listener recibe un Event y
  // drainOutbox espera un objeto de deps.
  useEffect(() => {
    drainOutbox().finally(refrescarErrores);
    const onOnline = () => drainOutbox().finally(refrescarErrores);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [refrescarErrores]);

  const reintentarVentasError = useCallback(async () => {
    await reintentarErrores();
    await drainOutbox();
    const quedan = await leerRechazadas();
    setRechazadas(quedan);
    if (!quedan.length) setViendoRechazadas(false);
  }, []);

  // ─────────────────────────────────────────────
  // FILTRADO EN CLIENTE
  // ─────────────────────────────────────────────
  const { codigo: buscado } = leerCodigo(busqueda);   // «30*negr» busca negr
  const productosFiltrados = useMemo(
    () => buscarProductos(todosProductos, buscado, departamento), [todosProductos, buscado, departamento]);
  const elegido = useMemo(
    () => elegirProducto(todosProductos, buscado, departamento), [todosProductos, buscado, departamento]);


  // ─────────────────────────────────────────────
  // TICKET — helpers
  // ─────────────────────────────────────────────
  const agregarProducto = useCallback((prod, piezas = 1) => {
    const queda = disponibleAhora.current.get(prod.item_code);
    if (queda < piezas) {
      showToast(`${prod.item_name}: ${queda > 0 ? `en el sistema solo quedan ${queda}` : 'el sistema no tiene existencia'}. Verifica que haya.`);
    }
    setTicket(prev => {
      const existing = prev.find(i => i.item_code === prod.item_code);
      if (existing) {
        return prev.map(i =>
          i.item_code === prod.item_code ? { ...i, qty: i.qty + piezas } : i
        );
      }
      return [...prev, {
        item_code: prod.item_code,
        item_name: prod.item_name,
        qty: piezas,
        precio: parseFloat(prod.custom_precio_de_venta) || 0,
        stock_uom: prod.stock_uom || 'PZA',
        factor: prod.factor || 1,
      }];
    });
    setItemSeleccionado(prod.item_code);   // lo último agregado es a lo que apuntan F5 y F6
    // showToast va excluido a proposito: es useCallback(deps=[]), su identidad
    // nunca cambia. Meterlo recrearia agregarProducto en cada render sin motivo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cambiarCantidad = useCallback((itemCode, delta) => {
    setTicket(prev =>
      prev
        .map(i => i.item_code === itemCode ? { ...i, qty: Math.max(0, i.qty + delta) } : i)
        .filter(i => i.qty > 0)
    );
  }, []);

  const setCantidadDirecta = useCallback((itemCode, val) => {
    const qty = Math.max(0, parseInt(val, 10) || 0);
    if (qty === 0) {
      setTicket(prev => prev.filter(i => i.item_code !== itemCode));
    } else {
      setTicket(prev => prev.map(i => i.item_code === itemCode ? { ...i, qty } : i));
    }
  }, []);

  const quitarItem = useCallback((itemCode) => {
    setTicket(prev => prev.filter(i => i.item_code !== itemCode));
  }, []);

  const limpiarTicket = useCallback(() => {
    setTicket([]);
    setCliente(DEFAULT_CUSTOMER);
    setItemSeleccionado(null);
    setPagos(PAGOS_VACIOS);
  }, []);

  // ─────────────────────────────────────────────
  // TOAST
  // ─────────────────────────────────────────────
  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4_000);
  }, []);

  const agregarCodigo = useCallback((tecleado) => {
    const { piezas, codigo } = leerCodigo(tecleado);
    if (!codigo) return;
    if (!piezas) { showToast(`La cantidad va de 1 a ${MAX_PIEZAS_CODIGO}`); return; }
    const prod = elegirProducto(todosProductos, codigo, departamento);
    if (!prod) {
      const parecidos = buscarProductos(todosProductos, codigo, departamento).length;
      showToast(parecidos ? `«${codigo}» no es un código completo o lo comparten varios: elige de la lista` : `No encontré «${codigo}»`);
      return;
    }
    agregarProducto(prod, piezas);
  }, [todosProductos, departamento, agregarProducto, showToast]);

  // ─────────────────────────────────────────────
  // ESPERA
  // ─────────────────────────────────────────────
  const ponerEnEspera = useCallback(() => {
    if (!ticket.length) return;
    setEnEspera(prev => [...prev, {
      id: Date.now(),
      ticket: [...ticket],
      cliente,
      hora: new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
    }]);
    limpiarTicket();
    showToast('⏸ Ticket en espera');
  }, [ticket, cliente, limpiarTicket, showToast]);

  const retomarEspera = useCallback((id) => {
    const hold = enEspera.find(e => e.id === id);
    if (!hold) return;
    if (ticket.length) {
      setEnEspera(prev => [
        ...prev.filter(e => e.id !== id),
        {
          id: Date.now(),
          ticket: [...ticket],
          cliente,
          hora: new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } else {
      setEnEspera(prev => prev.filter(e => e.id !== id));
    }
    setTicket(hold.ticket);
    setCliente(hold.cliente);
    setItemSeleccionado(null);
    setModalEspera(false);
  }, [enEspera, ticket, cliente]);

  const eliminarEspera = useCallback((id) => {
    setEnEspera(prev => prev.filter(e => e.id !== id));
  }, []);

  // ─────────────────────────────────────────────
  // CANTIDAD
  // ─────────────────────────────────────────────
  const confirmarCantidad = useCallback((qty) => {
    setCantidadDirecta(itemSeleccionado, qty);
    if (qty === 0) setItemSeleccionado(null);
    setModalCantidad(false);
  }, [itemSeleccionado, setCantidadDirecta]);

  // ─────────────────────────────────────────────
  // ACCIONES Y TECLAS
  // ─────────────────────────────────────────────
  const quitarSeleccionado = () => { if (itemSeleccionado) { quitarItem(itemSeleccionado); setItemSeleccionado(null); } };
  const pedirCantidad = () => { if (itemSeleccionado) setModalCantidad(true); };
  const esperar = () => (ticket.length ? ponerEnEspera() : setModalEspera(true));

  // ── Totales (lógica pura testeada en posUtils) ─
  const { total, totalQty, pendiente, cambio, importeOk } = calcularCobro(ticket, pagos);

  const abrirCobro = () => {
    if (!ticket.length) return;
    setErrorCobro('');
    setPagos(pagarTodoCon('Efectivo', total));
    setModalCobrar(true);
  };

  const hayModal = modalCobrar || modalEspera || modalCantidad || recibiendo || viendoRechazadas || retirando;
  const teclas = useRef({});
  teclas.current = hayModal ? {} : { F2: () => document.getElementById('pos-busqueda')?.focus(), F5: pedirCantidad, F6: quitarSeleccionado, F7: () => setRetirando(true), F8: esperar, F9: () => setRecibiendo(true), F10: abrirCobro };
  useEffect(() => {
    const alTeclear = (e) => {
      // F5 es Cantidad (como en SICAR): nunca recarga, ni con una ventana abierta. Ctrl+F5 sí.
      if (e.key === 'F5') { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); }
      const accion = teclas.current[e.key];
      if (!accion) return;
      e.preventDefault();
      if (!e.repeat) accion();
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, []);

  // ── Item seleccionado (una sola búsqueda) ──────
  const itemSeleccionadoData = useMemo(
    () => ticket.find(i => i.item_code === itemSeleccionado) ?? null,
    [ticket, itemSeleccionado]
  );

  // ─────────────────────────────────────────────
  // CONFIRMAR VENTA
  // ─────────────────────────────────────────────
  const confirmarVenta = useCallback(async () => {
    if (!ticket.length || !importeOk) return;
    setLoadingCobro(true);
    setErrorCobro('');

    const pagosArray = Object.entries(pagos)
      .filter(([, v]) => parseFloat(v) > 0)
      .map(([metodo, v]) => ({ metodo, monto: parseFloat(v) }));

    try {
      // 1) Armar el objeto venta que vivirá en el outbox
      const venta = {
        uuid: generateUUID(),
        estado: 'pendiente',
        items: ticket, cliente, pagos: pagosArray, total, cambio,
        created_at: new Date().toISOString(),
      };

      // 2) Escritura atómica: venta entra + stock baja, todo o nada
      await db.transaction('rw', db.outbox, db.stock, async () => {
        await db.outbox.add(venta);
        for(const item of ticket) {
          const stockItem = await db.stock.get(item.item_code);
          if (!stockItem) {
            continue
          }
          await db.stock.update(item.item_code, { qty: stockItem.qty - item.qty * (item.factor || 1) });
        }
      });

      setVentaGuardada(true);

      // 3) Empujar a ERPNext en segundo plano; la UI no espera la red.
      //    Sin red el drain aborta solo y la venta queda 'pendiente' en outbox.
      drainOutbox().finally(refrescarErrores);

      // 4) Impresión — no toca red
      const folio = folioTicket(venta.uuid);
      const sucursal = posService.datosTicketGuardados();
      try {
        await imprimirTicketTermico({ items: ticket, cliente, pagos: pagosArray, total, cambio, folio, sucursal });
      } catch {
        imprimirHTML(generarHTMLTicket(ticket, cliente, pagosArray, total, cambio, folio, sucursal));
      }
      const cambioFmt = cambio > 0 ? ` | Cambio: ${fmt(cambio)}` : '';
      showToast(`Venta registrada — Total: ${fmt(total)}${cambioFmt}`);
      limpiarTicket();
      setModalCobrar(false);
    } catch (err) {
      setErrorCobro(err.message || 'Error al guardar la venta');
    } finally {
      setLoadingCobro(false);
      setVentaGuardada(false);
    }
  }, [ticket, importeOk, cliente, pagos, cambio, total, showToast, limpiarTicket, refrescarErrores]);

  // ─────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────
  return (
    <Layout sinMenu>
      {rechazadas.length > 0 && (
        <div className="pos-outbox-error" role="alert">
          ⚠ {rechazadas.length === 1 ? '1 venta no se guardó' : `${rechazadas.length} ventas no se guardaron`} en el sistema
          <button type="button" onClick={() => setViendoRechazadas(true)}>Ver</button>
        </div>
      )}
      <div className="pos-pantalla" onMouseDown={conservarCursor}>
      <POSCodigo
        busqueda={busqueda}
        setBusqueda={setBusqueda}
        onCodigo={agregarCodigo}
        enfocar={hayModal}
        haySeleccion={!!itemSeleccionadoData}
        numEspera={enEspera.length}
        onCantidad={pedirCantidad}
        onQuitar={quitarSeleccionado}
        onEspera={esperar}
        onRetiro={() => setRetirando(true)}
        onRecibir={() => setRecibiendo(true)}
        numRecibir={porContar(porRecibir)}
      />
      <div className="pos-view">
        <POSCatalogo
          productosFiltrados={productosFiltrados}
          todosProductos={todosProductos}
          departamentos={departamentos}
          departamento={departamento}
          setDepartamento={setDepartamento}
          loadingProds={loadingProds}
          cargarProductos={cargarProductos}
          agregarProducto={agregarProducto}
          stockMap={disponible}
          codigoElegido={elegido?.item_code}
        />
        <POSTicket
          ticket={ticket}
          disponible={disponible}
          cliente={cliente}
          setCliente={setCliente}
          total={total}
          totalQty={totalQty}
          cambiarCantidad={cambiarCantidad}
          onCantidad={codigo => { setItemSeleccionado(codigo); setModalCantidad(true); }}
          quitarItem={quitarItem}
          onCobrar={abrirCobro}
          onVaciar={limpiarTicket}
          itemSeleccionado={itemSeleccionado}
          setItemSeleccionado={setItemSeleccionado}
        />
      </div>
      </div>

      {modalCobrar && (
        <POSModalCobro
          total={total}
          cliente={cliente}
          pagos={pagos}
          setPagos={setPagos}
          pendiente={pendiente}
          cambio={cambio}
          importeOk={importeOk}
          loadingCobro={loadingCobro}
          errorCobro={errorCobro}
          onConfirmar={confirmarVenta}
          onCancelar={() => setModalCobrar(false)}
        />
      )}

      {modalEspera && (
        <POSModalEspera
          pendientes={enEspera}
          onRetomar={retomarEspera}
          onEliminar={eliminarEspera}
          onCerrar={() => setModalEspera(false)}
        />
      )}

      {modalCantidad && itemSeleccionadoData && (
        <POSModalCantidad
          itemName={itemSeleccionadoData.item_name}
          qtyActual={itemSeleccionadoData.qty}
          onConfirmar={confirmarCantidad}
          onCerrar={() => setModalCantidad(false)}
        />
      )}

      {viendoRechazadas && (
        <VentasRechazadas ventas={rechazadas} onReintentar={reintentarVentasError} onCerrar={() => setViendoRechazadas(false)} />
      )}

      {retirando && (
        <div className="pos-modal-overlay" role="dialog" aria-modal="true" aria-label="Retiro de efectivo"
          onKeyDown={e => { if (e.key === 'Escape' && !retiroOcupado) setRetirando(false); }}>
          <RetiroEfectivo onOcupado={setRetiroOcupado} onHecho={aviso => { setRetirando(false); showToast(aviso); }}>
            <button type="button" className="corte-btn" disabled={retiroOcupado} onClick={() => setRetirando(false)}>Cancelar</button>
          </RetiroEfectivo>
        </div>
      )}

      {recibiendo && (
        <RecibirPan
          datos={porRecibir}
          errorLectura={errorRecibir}
          releer={releerRecibir}
          poner={ponerRecibido}
          onCerrar={() => setRecibiendo(false)}
          // ventas pendientes ANTES de releer existencia: si no, resucita pan ya vendido
          onRecibido={aviso => { showToast(aviso); drainOutbox().then(() => seedStock()).finally(refrescarErrores); }}
        />
      )}

      {toast && <div className="pos-toast">{toast}</div>}
    </Layout>
  );
}

export default PuntoDeVenta;
