import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../../../app/Layout';
import POSHistorial from './POSHistorial';
import CorteCaja from './CorteCaja';
import ConfirmModal from '../../../compartido/components/modals/ConfirmModal';
import ModalError from '../../../compartido/components/modals/ModalError';
import { auth } from '../../../compartido/services/frappeAuth';
import { posService } from '../../../compartido/services/frappePOS';
import '../../../compartido/styles/global.css';
import '../../../compartido/styles/Panel.css';
import '../../../compartido/styles/pos/POSModals.css';
import { hoyISO } from '../../../compartido/utils/hora';


const IconHistorial = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l4 2" />
  </svg>
);

const IconCaja = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6 12h.01M18 12h.01" />
  </svg>
);

const SUB_OPCIONES = [
  { key: 'historial', nombre: 'Historial de Ventas', sub: 'Consulta de ventas por fecha', icon: <IconHistorial />, color: '#bf360c', bg: '#fbe9e7' },
  { key: 'corte', nombre: 'Corte de Caja', sub: 'Contar la caja y cerrar el turno', icon: <IconCaja />, color: '#2e7d32', bg: '#e8f5e9' },
];

function LandingConsultasPOS({ onSeleccionar }) {
  return (
    <div className="panel-body" style={{ paddingTop: 40 }}>
      <div className="panel-greeting">
        <h2>Consultas — Punto de Venta</h2>
        <p>Selecciona una opción</p>
      </div>
      <div className="panel-grid" style={{ maxWidth: 600 }}>
        {SUB_OPCIONES.map(op => (
          <button
            key={op.key}
            className="panel-module"
            style={{ "--mod-color": op.color, "--mod-bg": op.bg, border: 'none', cursor: 'pointer' }}
            onClick={() => onSeleccionar(op.key)}
          >
            <div className="panel-module-icon">{op.icon}</div>
            <span className="panel-module-name">{op.nombre}</span>
            <span className="panel-module-sub">{op.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ConsultasPOS() {
  const nivel = auth.getUser()?.role;
  const esCliente = nivel === 'Cliente';   // sin barra de menú
  const [vista,          setVista]          = useState(null);
  const [ventasHoy,      setVentasHoy]      = useState([]);
  const [loadingHist,    setLoadingHist]    = useState(false);
  const [rangoInicio,    setRangoInicio]    = useState(hoyISO);
  const [rangoFin,       setRangoFin]       = useState(hoyISO);
  const [canal,          setCanal]          = useState('publico');
  const [datosReporte,   setDatosReporte]   = useState(null);
  const [loadingReporte, setLoadingReporte] = useState(false);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);
  const [errorModal,   setErrorModal]   = useState(null);

  // Entra, corta y cancela solo quien tiene el rol «Corte de Caja»: lo dice el servidor (cajas() truena si no lo tiene)
  const [puedeCorte, setPuedeCorte] = useState(false);
  const [sinAcceso, setSinAcceso] = useState('');
  useEffect(() => {
    posService.cajasCorte().then(() => setPuedeCorte(true)).catch(e => setSinAcceso(e.message || 'No se pudo abrir.'));
  }, []);

  useEffect(() => {
    if (vista !== 'historial') return;
    let vigente = true;   // al cambiar de pestaña o fecha, la respuesta tardía de la anterior no se pinta
    setLoadingHist(true);
    posService.getVentasDelDia(rangoInicio, rangoFin, canal)
      .then(v => { if (vigente) setVentasHoy(v); })
      .catch(err => { if (vigente) { setVentasHoy([]); console.error(err); } })
      .finally(() => { if (vigente) setLoadingHist(false); });
    return () => { vigente = false; };
  }, [vista, rangoInicio, rangoFin, canal]);

  useEffect(() => {
    if (vista !== 'historial') return;
    setLoadingReporte(true);
    setDatosReporte(null);
    let vigente = true;
    const t = setTimeout(() => {
      posService.getReporteVentas(rangoInicio, rangoFin, canal)
        .then(d => { if (vigente) setDatosReporte(d); })
        .catch(console.error)
        .finally(() => { if (vigente) setLoadingReporte(false); });
    }, 400);
    return () => { vigente = false; clearTimeout(t); };
  }, [vista, rangoInicio, rangoFin, canal]);

  const cancelarVenta = useCallback((name) => {
    setCancelTarget(name); setMotivo('');
  }, []);

  const confirmarCancelacion = useCallback(async () => {
    if (!cancelTarget || !motivo.trim()) return;
    setCancelLoading(true);
    try {
      await posService.cancelarVenta(cancelTarget, motivo);
      setVentasHoy(prev => prev.map(v =>
        v.name === cancelTarget ? { ...v, docstatus: 2, status: 'Cancelled' } : v
      ));
      setCancelTarget(null);
    } catch (err) {
      setCancelTarget(null);
      setErrorModal({ title: 'Error al cancelar', message: err.message || 'No se pudo cancelar la venta.' });
    } finally {
      setCancelLoading(false);
    }
  }, [cancelTarget, motivo]);

  return (
    <Layout>
      {esCliente && <Link to="/mi-cuenta" className="hist-volver">← Mi cuenta</Link>}
      {sinAcceso && <p className="no-data" role="alert">{sinAcceso}</p>}

      {vista === null && puedeCorte && (
        <LandingConsultasPOS onSeleccionar={setVista} />
      )}

      {vista === 'corte' && <CorteCaja />}

      {vista === 'historial' && (
        <POSHistorial
          canal={canal}
          setCanal={setCanal}
          verClientes={nivel === 'Gerente'}
          ventasHoy={ventasHoy}
          loadingHist={loadingHist}
          rangoInicio={rangoInicio}
          setRangoInicio={setRangoInicio}
          rangoFin={rangoFin}
          setRangoFin={setRangoFin}
          datosReporte={datosReporte}
          loadingReporte={loadingReporte}
          onCancelarVenta={cancelarVenta}
          onAbrirCorte={puedeCorte ? () => setVista('corte') : null}
          puedeCancel={puedeCorte}
        />
      )}

      {cancelTarget && (
        <ConfirmModal
          title={`Cancelar venta ${cancelTarget}`}
          description={<label className="hist-motivo">¿Por qué se cancela?
            <input autoFocus autoComplete="off" maxLength={140} placeholder="Ej. se cobró dos veces" value={motivo} onChange={e => setMotivo(e.target.value)} />
          </label>}
          confirmDisabled={!motivo.trim()}
          subdescription="Queda en el historial con tu nombre y el motivo. No se puede deshacer."
          confirmLabel="Sí, cancelar"
          loadingLabel="Cancelando..."
          confirmStyle={{ background: '#d97706' }}
          cancelLabel="Regresar"
          onConfirm={confirmarCancelacion}
          onCancel={() => setCancelTarget(null)}
          loading={cancelLoading}
        />
      )}

      <ModalError
        isOpen={!!errorModal}
        title={errorModal?.title}
        message={errorModal?.message}
        onClose={() => setErrorModal(null)}
      />
    </Layout>
  );
}

export default ConsultasPOS;
