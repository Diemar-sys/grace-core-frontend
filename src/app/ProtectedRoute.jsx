import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { auth } from '../compartido/services/frappeAuth';
import { getRoleConfig, modulosConsulta } from './roles';
import { useAutoUppercase } from '../compartido/hooks/useAutoUppercase';
import { loadAppConfig } from '../compartido/services/appConfig';
import { loadSucursalesConfig } from '../compartido/services/sucursalesConfig';

function ProtectedRoute({ children }) {
  useAutoUppercase();
  const user = auth.getUser();
  const location = useLocation();

  // Pre-cargar configs si session activa (cubre refresh página sin pasar por login).
  useEffect(() => {
    if (!user) return;
    Promise.all([loadAppConfig(), loadSucursalesConfig()]).catch(() => { });
    // `user` es un objeto nuevo en cada render (auth.getUser()): depender de el
    // recargaria las configs sin parar. El email es el primitivo estable que de
    // verdad identifica la sesion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email]);

  if (!user) return <Navigate to="/login" replace />;

  const config = getRoleConfig(user.role);

  // Normalizar pathname: eliminar trailing slash para evitar bypass con "/ruta/"
  const path = location.pathname.replace(/\/$/, '') || '/';

  const permitida = path === '/consultas/pos' ? modulosConsulta(user).includes('pos') : config.rutas.includes(path);
  if (!permitida) {
    return <Navigate to={config.inicio} replace />;
  }

  return children;
}

export default ProtectedRoute;
