// 07-dic (Diemar): hay dos térmicas SICAR iguales, la de ARRIBA (USB de la torre) y la de ABAJO (USB de una PC
// Windows en la LAN, por LPD). Se pregunta en CADA ticket dónde sale; el print-server decide con ?destino=abajo.
// Esc o «Cancelar» = no sale ticket (08-dic: obligar a escoger ciclaba la pantalla).
export type DestinoTermica = 'arriba' | 'abajo';

export function urlTermica(ruta: string, destino: DestinoTermica) {
  return destino === 'abajo' ? `/print${ruta}?destino=abajo` : `/print${ruta}`;
}

function preguntarDestino(): Promise<DestinoTermica | null> {
  // ponytail: <dialog> nativo armado a mano, sin React: lo llaman servicios (fetch), no componentes.
  const dlg = document.createElement('dialog');
  dlg.className = 'dialogo-impresora';
  dlg.innerHTML = `<p class="dialogo-impresora-titulo">¿Dónde imprimo el ticket?</p>
    <div class="dialogo-impresora-botones">
      <button type="button" value="arriba">Arriba</button>
      <button type="button" value="abajo">Abajo</button>
    </div>
    <button type="button" value="" class="dialogo-impresora-cancelar">Cancelar</button>`;
  document.body.appendChild(dlg);
  return new Promise(resolve => {
    // 08-dic (Diemar): Esc o «Cancelar» = no hay ticket y la pantalla se suelta. Todo cierre pasa por aquí,
    // también el que fuerza el navegador: la promesa SIEMPRE se resuelve (colgada = Guardar/Ticket trabados).
    let escogido: DestinoTermica | null = null;
    dlg.addEventListener('close', () => { dlg.remove(); resolve(escogido); });
    dlg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      escogido = (b.value || null) as DestinoTermica | null;
      dlg.close();
    }));
    dlg.showModal();
  });
}

/** 29-dic (Diemar): lo del POS no pregunta. Sale en la térmica conectada a ESA computadora, como SICAR: el navegador le habla al
 *  print-server de la propia PC (setup_windows.bat). 🔴 No es «Abajo»: esa es una sola PC de Matriz, y una sucursal imprimiría allá. */
export const urlCaja = (ruta: string, dev: boolean = import.meta.env.DEV) => (dev ? `/print${ruta}` : `http://localhost:6789${ruta}`);

/** Ruta del print-server para el destino que escoja la persona; null = canceló (no se imprime nada). */
export async function rutaTermica(ruta: string) {
  const destino = await preguntarDestino();
  return destino && urlTermica(ruta, destino);
}
