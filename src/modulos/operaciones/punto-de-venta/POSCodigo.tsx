import { useEffect, useRef, type KeyboardEvent } from 'react';
import { PackageCheck, Pause, Pencil, ScanBarcode, Trash2, X } from 'lucide-react';
import { leerCodigo } from '../../../compartido/components/pos/posUtils';
import './POSCodigo.css';

interface Props {
  busqueda: string; setBusqueda: (v: string) => void; onCodigo: (tecleado: string) => void;
  /** Cambia al cerrar una ventana o cobrar: el cursor regresa solo al código. */
  enfocar: unknown;
  haySeleccion: boolean; hayTicket: boolean; numEspera: number;
  onCantidad: () => void; onQuitar: () => void; onLimpiar: () => void; onEspera: () => void; onRecibir: () => void; numRecibir?: number;
}

export default function POSCodigo({ busqueda, setBusqueda, onCodigo, enfocar, haySeleccion, hayTicket, numEspera, onCantidad, onQuitar, onLimpiar, onEspera, onRecibir, numRecibir = 0 }: Props) {
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => { campo.current?.focus(); campo.current?.select(); }, [enfocar]);

  /** Enter = agregar. El código queda seleccionado: otro Enter suma uno y el código siguiente lo reemplaza. */
  const agregar = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;   // tecla atorada no es «otro Enter»
    const input = e.currentTarget;
    onCodigo(input.value);
    // «30*3001» queda en «3001»: el siguiente Enter suma 1, no otros 30
    const { codigo } = leerCodigo(input.value);
    setBusqueda(codigo);
    requestAnimationFrame(() => input.select());
  };

  return (
    <div className="pos-barra">
      <label className="pos-codigo">
        <ScanBarcode size={26} aria-hidden="true" />
        <input id="pos-busqueda" type="search" autoComplete="off" aria-label="Código o nombre del producto"
          placeholder="Código o nombre, y Enter" ref={campo}
          value={busqueda} onChange={e => setBusqueda(e.target.value)} onKeyDown={agregar} />
        <span className="pos-codigo-ayuda">Varias piezas: <b>30*3001</b> o <b>5*negritos</b></span>
      </label>
      <div className="pos-acciones">
        <button type="button" onClick={onCantidad} disabled={!haySeleccion}><Pencil size={19} />Cantidad<kbd>F4</kbd></button>
        <button type="button" onClick={onQuitar} disabled={!haySeleccion}><X size={19} />Quitar<kbd>F6</kbd></button>
        <button type="button" onClick={onEspera}><Pause size={19} />{numEspera > 0 ? `Espera (${numEspera})` : 'Espera'}<kbd>F8</kbd></button>
        <button type="button" onClick={onRecibir} className={numRecibir > 0 ? 'pos-accion--aviso' : undefined}><PackageCheck size={19} />{numRecibir > 0 ? `Recibir pan (${numRecibir})` : 'Recibir pan'}<kbd>F9</kbd></button>
        <button type="button" className="pos-accion--peligro" onClick={onLimpiar} disabled={!hayTicket}><Trash2 size={19} />Vaciar</button>
      </div>
    </div>
  );
}
