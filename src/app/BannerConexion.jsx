import { WifiOff, Wifi } from "lucide-react";
import { useLocation } from "react-router-dom";
import { useConexion } from "../compartido/hooks/useConexion";
import "./BannerConexion.css";

/**
 * Aviso de red caída, para cualquier pantalla.
 *
 * Se monta UNA vez en App.jsx, arriba de las rutas, y no dentro de Layout: el
 * Panel principal —donde la gente se queda todo el día— trae su propio topbar y
 * nunca pasó por Layout, así que ahí no salía nada. Montarlo en la raíz también
 * lo hace inmune a la próxima pantalla que se olvide de envolverse en Layout.
 *
 * Sin esto, quedarse sin WiFi se veía como un error de programador en pantalla
 * («Cannot read properties of null»).
 *
 * 11-dic: el pedido en vivo y la Hoja se recuperan SOLOS al volver la red (reintentan lo pendiente y releen
 * por el socket), así que ahí «Recarga» sobra y confunde: el aviso verde no sale. El rojo de «sin conexión» sí.
 * El POS igual, y su rojo dice otra cosa: la venta SÍ queda guardada en la caja y `drainOutbox` la sube al volver la red.
 */
const SE_RECUPERAN_SOLAS = ["/pedido-vivo", "/hoja", "/pos"];
const SIN_RED = "Sin conexión. Revisa el WiFi — lo que guardes ahora puede no registrarse.";
const SIN_RED_POS = "Sin conexión. Sigue cobrando: las ventas se guardan en esta caja y suben solas al volver el internet.";

export default function BannerConexion() {
  const estado = useConexion();
  const { pathname } = useLocation();
  if (estado === "ok") return null;
  if (estado === "volvio" && SE_RECUPERAN_SOLAS.includes(pathname)) return null;

  const sinRed = estado === "sin-conexion";
  return (
    <div
      className={`banner-conexion ${sinRed ? "banner-sin-red" : "banner-volvio"}`}
      role={sinRed ? "alert" : "status"}
    >
      {sinRed ? <WifiOff size={15} aria-hidden="true" /> : <Wifi size={15} aria-hidden="true" />}
      <span>
        {sinRed
          ? (pathname === "/pos" ? SIN_RED_POS : SIN_RED)
          : "Ya hay conexión. Recarga para seguir trabajando."}
      </span>
      {!sinRed && (
        <button type="button" onClick={() => window.location.reload()}>
          Recargar
        </button>
      )}
    </div>
  );
}
