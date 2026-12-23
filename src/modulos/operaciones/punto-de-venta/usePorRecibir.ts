import { useCallback, useEffect, useRef, useState } from 'react';
import { posService } from '../../../compartido/services/frappePOS';
import { escucharRealtime } from '../pedido-vivo/realtime';
import type { PorRecibir } from './recepcion';

const RELEER_MS = 60_000;   // respaldo del socket, igual que Mi cuenta

/** Lo que matriz le manda a esta tienda, EN VIVO: cada ENVIADO guardado en la Hoja llega por el socket. */
export function usePorRecibir() {
  const [datos, setDatos] = useState<PorRecibir | null>(null);
  const [error, setError] = useState('');
  const turno = useRef(0);   // dos lecturas a la vez: gana la última pedida, no la última en llegar

  const poner = useCallback((d: PorRecibir) => { turno.current++; setDatos(d); setError(''); }, []);
  const releer = useCallback(async () => {
    const mio = ++turno.current;
    try {
      const d = await posService.porRecibir();
      if (mio === turno.current) { setDatos(d); setError(''); }
    } catch (e) {
      if (mio === turno.current) setError(e instanceof Error ? e.message : 'No se pudo leer lo enviado.');
    }
  }, []);
  useEffect(() => { void releer(); }, [releer]);

  const sitio = datos?.sitio;
  useEffect(() => {
    if (!sitio) return;
    const id = setInterval(() => { if (!document.hidden) void releer(); }, RELEER_MS);
    const cerrar = escucharRealtime(sitio, {
      alEvento: evento => { if (evento === 'pan_enviado') void releer(); },
      alConectar: reconexion => { if (reconexion) void releer(); },
      alCaer: () => { /* reconecta solo cada 3 s */ },
    });
    return () => { clearInterval(id); cerrar(); };
  }, [sitio, releer]);

  return { datos, error, releer, poner };
}
