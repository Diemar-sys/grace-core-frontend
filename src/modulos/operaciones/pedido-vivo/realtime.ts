// Socket.io a mano (Engine.IO 4 sobre WebSocket), sin librería: solo ESCUCHAMOS lo que el servidor publica al cuarto
// de nuestro usuario (`publish_realtime(user=…)`). Probado en el spike del 27-nov: Vite/nginx → contenedor websocket,
// namespace = nombre del sitio, auth por la cookie de sesión. Lo que mandamos al servidor va por HTTP, nunca por aquí.
// ponytail: sin acks ni binarios ni long-polling; si el socket cae, reconecta cada 3 s y la pantalla relee `abrir`.

export type Trama =
  | { tipo: 'abrir' }                              // «0{…}»: el servidor abrió → entrar al namespace
  | { tipo: 'ping' }                               // «2» → contestar «3»
  | { tipo: 'conectado' }                          // «40/ns,…»: la sesión fue aceptada
  | { tipo: 'rechazado' }                          // «44/ns,…»: sin sesión o namespace equivocado
  | { tipo: 'evento'; evento: string; datos: unknown }
  | { tipo: 'otro' };

/** PURO: una trama cruda → qué es. `ns` = «/sitio». */
export function leerTrama(m: string, ns: string): Trama {
  if (m[0] === '0') return { tipo: 'abrir' };
  if (m === '2') return { tipo: 'ping' };
  if (m.startsWith(`40${ns},`)) return { tipo: 'conectado' };
  if (m.startsWith(`44${ns},`)) return { tipo: 'rechazado' };
  if (m.startsWith(`42${ns},`)) {
    try {
      const [evento, datos] = JSON.parse(m.slice(ns.length + 3));
      if (typeof evento === 'string') return { tipo: 'evento', evento, datos };
    } catch { /* trama rota: se ignora */ }
  }
  return { tipo: 'otro' };
}

interface Oyentes {
  alEvento: (evento: string, datos: unknown) => void;
  alConectar: (reconexion: boolean) => void;      // reconexión = hubo hueco: lo que pasó en medio se perdió
  alCaer: () => void;
}

/** Abre el socket y lo mantiene vivo. Devuelve la función para cerrarlo. */
export function escucharRealtime(sitio: string, { alEvento, alConectar, alCaer }: Oyentes): () => void {
  const ns = `/${sitio}`;
  let ws: WebSocket | null = null;
  let activo = true;
  let yaConecto = false;
  let reintento: ReturnType<typeof setTimeout> | undefined;

  const abrir = () => {
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket.io/?EIO=4&transport=websocket`);
    ws = sock;
    sock.onmessage = ({ data }) => {
      const t = leerTrama(String(data), ns);
      if (t.tipo === 'abrir') sock.send(`40${ns},`);
      else if (t.tipo === 'ping') sock.send('3');
      else if (t.tipo === 'conectado') { alConectar(yaConecto); yaConecto = true; }
      else if (t.tipo === 'rechazado') sock.close();
      else if (t.tipo === 'evento') alEvento(t.evento, t.datos);
    };
    sock.onclose = () => {
      if (!activo) return;
      alCaer();
      reintento = setTimeout(abrir, 3000);
    };
  };
  abrir();
  return () => { activo = false; clearTimeout(reintento); ws?.close(); };
}
