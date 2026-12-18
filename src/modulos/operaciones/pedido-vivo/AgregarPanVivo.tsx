// 17-dic (Diemar): «+ Agregar pan» del Pedido en vivo. Sin Drive, un pan nuevo del catálogo no entraba a la rejilla
// (copia el pedido anterior). Se pinta en Pedido en vivo (`puede_enviar`) y en la pestaña Realizado (Héctor, 18-dic);
// quién puede lo decide el servidor (`_agregan_pan`), igual que sección y orden.
import { useEffect, useState } from 'react';
import { pedidoVivoService, type PanParaAgregar } from './frappePedidoVivo';

interface Props {
  fecha: string;
  onAgregado: () => void;
  onError: (mensaje: string) => void;
}

export default function AgregarPanVivo({ fecha, onAgregado, onError }: Props) {
  const [panes, setPanes] = useState<PanParaAgregar[]>([]);
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    pedidoVivoService.panesParaAgregar(fecha).then(setPanes).catch(() => { /* ponytail: sin lista igual se teclea la clave */ });
  }, [fecha]);

  // la sugerencia pinta «clave · nombre»: se manda solo la clave
  const agregar = async () => {
    const clave = texto.split(' · ')[0].trim();
    if (!clave) return;
    setOcupado(true);
    try {
      await pedidoVivoService.agregarPan(fecha, clave);
      setTexto('');
      setPanes(ps => ps.filter(p => p.item_code !== clave));
      onAgregado();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="pv-agregar">
      <input list="pv-panes-catalogo" className="pv-agregar-input" placeholder="Clave o nombre del pan"
        aria-label="Pan a agregar" value={texto} disabled={ocupado}
        onChange={e => setTexto(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') agregar(); }} />
      <datalist id="pv-panes-catalogo">
        {panes.map(p => <option key={p.item_code} value={`${p.item_code} · ${p.item_name}`}>{p.item_group}</option>)}
      </datalist>
      <button type="button" className="pv-agregar-btn" onClick={agregar} disabled={ocupado || !texto.trim()}>+ Agregar pan</button>
    </div>
  );
}
