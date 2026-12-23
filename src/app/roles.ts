// Niveles de la app (deben coincidir con permisos.NIVELES del backend).
// Cada nivel define qué MÓDULOS ve (tiles/rutas) y si ve Reportes.
// El gating de módulos es frontend; los roles Frappe dan acceso API grueso.

export interface RoleConfig {
  modulosPanel: string[];
  reportes: boolean;
  rutas: string[];
  inicio: string;
}

const ROUTE: Record<string, string> = {
  catalogo: '/catalogo', inventario: '/inventario', compras: '/compras',
  venta_b2b: '/venta-b2b', envio_sucursal: '/envio-sucursal', proveedores: '/proveedores',
  pos: '/pos', pedido: '/pedido', produccion: '/produccion', egresos: '/egresos', nomina: '/nomina',
  hoja: '/hoja', pedido_vivo: '/pedido-vivo',
};

// Debe cubrir todo MODULOS_REPORTES de Panel.jsx: una tarjeta sin su ruta aquí
// se pinta pero el guard la rebota al panel, y parece que el clic no hace nada.
const RUTAS_REPORTES = ['/reportes/valorizacion', '/reportes/gastos-anual', '/reportes/ventas-categoria', '/reportes/compras', '/reportes/gastos', '/reportes/cuentas-por-pagar', '/reportes/cuentas-por-cobrar', '/reportes/por-grupo'];

// Construye la lista de rutas permitidas a partir de los módulos del nivel.
function rutasDe(modulos: string[], { reportes = false, cuentas = false }: { reportes?: boolean; cuentas?: boolean } = {}): string[] {
  return [
    '/panel',
    ...modulos.map(k => ROUTE[k]),
    ...(modulos.includes('pos') ? ['/consultas/pos'] : []),
    ...(modulos.includes('inventario') ? ['/consultas/kardex'] : []),
    ...(modulos.includes('pedido') ? ['/consultas/pedido', '/consultas/tablero'] : []),
    ...(reportes ? RUTAS_REPORTES : []),
    ...(cuentas ? ['/cuentas', '/auditoria'] : []),
  ];
}

const MOD_ALMACEN     = ['catalogo', 'inventario', 'compras', 'proveedores', 'pedido', 'egresos'];
const MOD_OPERACIONES = ['catalogo', 'inventario', 'compras', 'venta_b2b', 'envio_sucursal', 'proveedores', 'pedido', 'egresos', 'hoja'];
const MOD_GERENTE     = ['catalogo', 'inventario', 'compras', 'venta_b2b', 'envio_sucursal', 'proveedores', 'pos', 'pedido', 'produccion', 'egresos', 'nomina', 'hoja', 'pedido_vivo'];

export const ROLES: Record<string, RoleConfig> = {
  Vendedor: {
    modulosPanel: ['pos'],
    reportes: false,
    rutas: rutasDe(['pos']),
    inicio: '/panel',
  },
  'Almacén': {
    modulosPanel: MOD_ALMACEN,
    reportes: false,
    rutas: rutasDe(MOD_ALMACEN),
    inicio: '/panel',
  },
  Operaciones: {
    modulosPanel: MOD_OPERACIONES,
    reportes: false,
    rutas: rutasDe(MOD_OPERACIONES),
    inicio: '/panel',
  },
  // El repartidor NO ve el panel: entra, cierra su ruta y se va. Darle /panel
  // seria pintarle un tablero vacio. `inicio` lo manda directo a lo suyo, y
  // cualquier otra ruta lo devuelve ahi.
  Repartidor: {
    modulosPanel: [],
    reportes: false,
    rutas: ['/liquidacion'],
    inicio: '/liquidacion',
  },
  // 16-oct: un cliente (Alejandro, Puerta Real) ve SOLO su cuenta, de lectura. Como el
  // repartidor: sin panel, y cualquier otra ruta lo regresa a lo suyo.
  Cliente: {
    modulosPanel: [],
    reportes: false,
    // 27-nov: + el pedido en vivo (DELI y P.REAL editan su columna; a los demás clientes el servidor los rechaza)
    rutas: ['/mi-cuenta', '/pedido-vivo'],
    inicio: '/mi-cuenta',
  },
  Gerente: {
    modulosPanel: MOD_GERENTE,
    reportes: true,
    // /cuentas en rutas para que el dueño (Gerente + System Manager) navegue ahí;
    // el resto de Gerentes verá AccesoRestringido (lo corta el backend).
    rutas: rutasDe(MOD_GERENTE, { reportes: true, cuentas: true }),
    inicio: '/panel',
  },
};

/** Módulos de la pestaña Consultas. 🔴 Las ventas del POS van por persona (rol «Corte de Caja»), no por nivel:
 *  Guillermo es Gerente y no corta; Miriam o Fernando pueden cortar con cualquier nivel. Cortesía: el servidor vuelve a exigir el rol.
 *  Sesión de antes del cambio (sin `puedeCorte`): por nivel, hasta que vuelva a entrar. */
export function modulosConsulta(user: { role: string; puedeCorte?: boolean } | null): string[] {
  const modulos = getRoleConfig(user?.role ?? '').modulosPanel;
  const puede = user?.puedeCorte ?? modulos.includes('pos');
  return [...modulos.filter(m => m !== 'pos'), ...(puede ? ['pos'] : [])];
}

export const NIVELES_VALIDOS = Object.keys(ROLES);

// Fail-closed: nivel desconocido → Vendedor (mínimo privilegio).
export function getRoleConfig(role: string): RoleConfig {
  return ROLES[role] || ROLES.Vendedor;
}
