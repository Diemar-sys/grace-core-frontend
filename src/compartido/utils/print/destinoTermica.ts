// 07-dic (Diemar): hay dos térmicas SICAR iguales, la de ARRIBA (USB de la torre) y la de ABAJO (USB de una PC
// Windows en la LAN, por LPD). Se pregunta en CADA ticket dónde sale; el print-server decide con ?destino=abajo.
// Sin respuesta no hay ticket a medias: el diálogo no se cierra con Esc, hay que escoger.
export type DestinoTermica = 'arriba' | 'abajo';

export function urlTermica(ruta: string, destino: DestinoTermica) {
  return destino === 'abajo' ? `/print${ruta}?destino=abajo` : `/print${ruta}`;
}

function preguntarDestino(): Promise<DestinoTermica> {
  // ponytail: <dialog> nativo armado a mano, sin React: lo llaman servicios (fetch), no componentes.
  const dlg = document.createElement('dialog');
  dlg.className = 'dialogo-impresora';
  dlg.innerHTML = `<p class="dialogo-impresora-titulo">¿Dónde imprimo el ticket?</p>
    <div class="dialogo-impresora-botones">
      <button type="button" value="arriba">Arriba</button>
      <button type="button" value="abajo">Abajo</button>
    </div>`;
  document.body.appendChild(dlg);
  return new Promise(resolve => {
    dlg.addEventListener('cancel', e => e.preventDefault());
    dlg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      dlg.close();
      dlg.remove();
      resolve(b.value as DestinoTermica);
    }));
    dlg.showModal();
  });
}

export async function rutaTermica(ruta: string) {
  return urlTermica(ruta, await preguntarDestino());
}
