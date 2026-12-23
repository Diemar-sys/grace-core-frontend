import { memo, type ReactNode } from 'react';

/* Dibujos del POS, 48×48, hechos a mano: sin librería ni red (sirven sin internet). */
const M = '#d9924e', O = '#a8602b', L = '#f2c88c', C = '#fff4de', K = '#6b3f2a', R = '#ee8fa6', B = '#c8503c';
const linea = { fill: 'none', stroke: O, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

const DIBUJOS = {
  bollo: <><path d="M5 32c0-13 8-20 19-20s19 7 19 20c0 5-38 5-38 0z" fill={M} /><path d="M12 24c2-5 6-7 11-7" {...linea} stroke={L} strokeWidth={3} /></>,
  bolillo: <><path d="M3 26c5-10 12-13 21-13s16 3 21 13c-5 9-12 11-21 11S8 35 3 26z" fill={M} /><path d="M11 25c8-6 18-6 26 0-8 4-18 4-26 0z" fill={C} /><path d="M11 25c8-6 18-6 26 0" {...linea} /></>,
  telera: <><ellipse cx="24" cy="26" rx="20" ry="12" fill={M} /><path d="M10 20c8 4 20 4 28 0M8 29c9 4 23 4 32 0" {...linea} /></>,
  baguette: <><path d="M6 36C4 32 32 6 38 7c6 1 6 7 1 12C31 28 10 42 6 36z" fill={M} /><path d="M15 27l5 5M22 20l5 5M29 13l5 5" {...linea} stroke={C} strokeWidth={3} /></>,
  caja: <><path d="M8 18c-4-9 6-10 16-10s20 1 16 10v20c0 2-1 3-3 3H11c-2 0-3-1-3-3z" fill={O} /><path d="M12 18c-3-6 4-7 12-7s15 1 12 7v17c0 2-1 3-2 3H14c-1 0-2-1-2-3z" fill={L} /></>,
  concha: <><path d="M5 32C5 18 13 11 24 11s19 7 19 21c0 5-38 5-38 0z" fill={M} /><path d="M8 28c1-10 7-15 16-15s15 5 16 15c-9 4-23 4-32 0z" fill={C} /><path d="M24 13v17M17 15c-3 4-4 9-4 14M31 15c3 4 4 9 4 14" {...linea} stroke={M} /></>,
  dona: <><circle cx="24" cy="24" r="18" fill={M} /><path d="M24 8c10 0 16 7 16 15 0 4-3 3-5 5s-3 6-7 5-6 1-9 0-3-4-7-5-4-3-4-6C8 14 15 8 24 8z" fill={R} /><circle cx="24" cy="23" r="6" fill="#fff" /><path d="M15 17l2 2M31 14l-2 2M34 23h-3M15 27l2-2M27 31l1-2" {...linea} stroke={C} /></>,
  cuerno: <><path d="M4 34C5 18 14 9 24 9s19 9 20 25c-5 2-9-1-11-6-2-4-5-6-9-6s-7 2-9 6c-2 5-6 8-11 6z" fill={M} /><path d="M17 11l1 12M31 11l-1 12M9 20l7 7M39 20l-7 7" {...linea} /></>,
  oreja: <><path d="M24 40C10 34 4 27 5 18c1-8 13-10 19-1 6-9 18-7 19 1 1 9-5 16-19 22z" fill={M} /><path d="M24 35V22c-3-7-12-7-13-2-1 4 4 6 6 3M24 22c3-7 12-7 13-2 1 4-4 6-6 3" {...linea} /></>,
  trenza: <><path d="M8 24c0-7 8-9 12-5 4-5 12-5 15 0 5-1 8 2 8 6s-4 7-8 5c-3 5-11 5-15 0-5 4-12 1-12-6z" fill={M} /><path d="M16 17c0 6 4 8 8 13M26 16c0 6 4 9 8 14M12 29c4-1 6-5 9-10M23 32c4-2 7-7 10-14" {...linea} /></>,
  rol: <><circle cx="24" cy="25" r="18" fill={M} /><path d="M24 25c0-3 5-3 5 1s-5 6-9 4-5-9-1-12 12-3 15 3 1 13-5 16" {...linea} strokeWidth={3} /><path d="M12 14c4 2 4 5 9 4s8-5 14-3" {...linea} stroke={C} strokeWidth={3} /></>,
  rosca: <><ellipse cx="24" cy="25" rx="20" ry="16" fill={M} /><ellipse cx="24" cy="24" rx="8" ry="5" fill="#fff" /><path d="M10 19l6 3M38 19l-6 3M24 11v5" {...linea} stroke={C} strokeWidth={4} /><path d="M12 31l4-2M36 31l-4-2" {...linea} stroke={B} strokeWidth={4} /><path d="M24 33v4" {...linea} stroke="#4d8b57" strokeWidth={4} /></>,
  muerto: <><path d="M5 33C5 19 13 13 24 13s19 6 19 20c0 5-38 5-38 0z" fill={M} /><path d="M10 28c8-2 11-6 14-12M38 28c-8-2-11-6-14-12" {...linea} stroke={L} strokeWidth={5} /><circle cx="24" cy="13" r="5" fill={L} /><path d="M17 32h.1M24 28h.1M31 32h.1" {...linea} stroke={C} strokeWidth={3} /></>,
  empanada: <><path d="M4 33C4 18 13 10 24 10s20 8 20 23c0 3-40 3-40 0z" fill={M} /><path d="M6 33c3-4 5-1 7-4 2-2 4 0 6-2s4-1 5-1 3-1 5 1 4 0 6 2c2 3 4 0 7 4" {...linea} /></>,
  churro: <><path d="M10 40L30 6M20 43L40 11" {...linea} stroke={M} strokeWidth={8} /><path d="M13 32l5 1M18 24l5 1M23 15l5 1M24 35l5 1M29 27l5 1M34 18l5 1" {...linea} /></>,
  galleta: <><circle cx="24" cy="24" r="17" fill={M} /><g fill={K}><circle cx="17" cy="18" r="2.6" /><circle cx="28" cy="15" r="2.2" /><circle cx="32" cy="25" r="2.8" /><circle cx="21" cy="28" r="2.4" /><circle cx="28" cy="34" r="2" /><circle cx="13" cy="27" r="1.8" /></g></>,
  mantecada: <><path d="M11 24h26l-4 17H15z" fill={B} /><path d="M18 26l2 14M24 26v14M30 26l-2 14" {...linea} stroke={R} /><path d="M8 24c-2-6 3-9 6-9 2-6 18-6 20 0 4 0 8 3 6 9-1 3-31 3-32 0z" fill={M} /></>,
  panque: <><path d="M6 24h36l-3 15H9z" fill={O} /><path d="M5 24c-2-8 5-12 19-12s21 4 19 12c-1 3-37 3-38 0z" fill={M} /><path d="M12 19c7-4 17 3 24-1" {...linea} stroke={C} strokeWidth={3} /></>,
  pastel: <><path d="M7 24h34v15c0 2-34 2-34 0z" fill={L} /><path d="M7 31h34" {...linea} stroke={B} strokeWidth={3} strokeLinecap="butt" /><path d="M7 25c0-9 34-9 34 0 0 4-4 4-5 1-1 5-6 5-7 0-1 4-6 4-7 0-1 5-6 5-7 0-1 3-8 3-8-1z" fill={R} /><circle cx="24" cy="14" r="4" fill={B} /></>,
  rebanada: <><path d="M5 26L34 11c5 2 8 7 8 13z" fill={C} /><path d="M5 26l37-2v13L5 39z" fill={L} /><path d="M5 32l37-2" {...linea} stroke={B} strokeWidth={3} strokeLinecap="butt" /><path d="M5 26L34 11c5 2 8 7 8 13z" {...linea} strokeWidth={1.5} /><circle cx="31" cy="16" r="4" fill={B} /></>,
  gelatina: <><path d="M13 12c3-4 19-4 22 0l6 24H7z" fill={B} opacity=".8" /><path d="M13 12c3-4 19-4 22 0l1 5c-6 3-18 3-24 0z" fill={R} /><path d="M17 21l-2 12" {...linea} stroke={C} strokeWidth={3} /><path d="M4 38h40" {...linea} stroke={O} strokeWidth={3} /></>,
  vaso: <><path d="M11 16h26l-4 25H15z" fill={C} stroke={L} strokeWidth="2" /><path d="M13 28h22l-2 12H15z" fill={R} /><path d="M10 16c2-8 26-8 28 0z" fill="#fff" stroke={L} strokeWidth="2" /><circle cx="24" cy="9" r="4" fill={B} /></>,
  pizza: <><path d="M5 13C16 5 32 5 43 13L24 43z" fill={L} /><path d="M5 13C16 5 32 5 43 13" {...linea} stroke={M} strokeWidth={6} /><g fill={B}><circle cx="18" cy="18" r="3.4" /><circle cx="30" cy="19" r="3.4" /><circle cx="24" cy="29" r="3.2" /></g></>,
  vela: <><path d="M19 20h10v22H19z" fill={R} /><path d="M19 28l10-5M19 36l10-5M21 42l8-4" {...linea} stroke="#fff" strokeWidth={3} /><path d="M24 20v-4" {...linea} stroke={K} /><path d="M24 4c5 6 5 11 0 12-5-1-5-6 0-12z" fill="#f59e0b" /></>,
  leche: <><path d="M13 17l5-8h12l5 8v24H13z" fill="#e8f1f8" /><path d="M13 25h22v10H13z" fill="#4b8fc4" /><path d="M18 5h12v4H18z" fill="#4b8fc4" /></>,
  taza: <><path d="M8 18h26v13c0 6-4 9-9 9h-8c-5 0-9-3-9-9z" fill={B} /><path d="M34 21c9-1 9 11 0 11" {...linea} stroke={B} strokeWidth={4} /><ellipse cx="21" cy="18" rx="13" ry="3.5" fill={K} /><path d="M16 12c-2-3 2-4 0-7M25 12c-2-3 2-4 0-7" {...linea} stroke={L} /></>,
  bolsa: <><path d="M12 13h24l3 27c0 2-30 2-30 0z" fill={C} stroke={L} strokeWidth="2" /><path d="M12 13l2-7h20l2 7z" fill={L} /><path d="M11 23h26l1 10H10z" fill={B} /></>,
} satisfies Record<string, ReactNode>;
export type Dibujo = keyof typeof DIBUJOS;

// En orden: gana la primera que coincide con el nombre (sin acentos, mayúsculas).
const POR_NOMBRE: [RegExp, Dibujo][] = [
  [/^PIZZA/, 'pizza'], [/^REB\b/, 'rebanada'], [/PASTEL(?!ERA)/, 'pastel'], [/MUERTO/, 'muerto'], [/^ROSCA|REYES|^CORONAS/, 'rosca'],
  [/CONCHA/, 'concha'], [/^DON(A|ITA)/, 'dona'], [/^CUERN|CROISS|BIGOTE/, 'cuerno'], [/OREJA/, 'oreja'], [/TRENZA/, 'trenza'],
  [/^ROL\b|^ROLLO|^NIDO/, 'rol'], [/EMPANADA|^TACO/, 'empanada'], [/CHURRO|BANDERILLA/, 'churro'],
  [/^GEL|^FLAN|MOSAICO DE/, 'gelatina'], [/^ARROZ C|^FRESAS C/, 'vaso'], [/PAY|CHEESE|^TARTA|^OPERA|CARLOTA|TIRAMISU|MIL HOJAS/, 'rebanada'],
  [/POLVORON|GALLETA|CHISPAS|CHIPS|ALFAJOR|FEITE|PASTIS/, 'galleta'], [/MANTECADA|CHINOS|CUBILETE|PANQUECITO|MAGDALENA|PINGUINO/, 'mantecada'],
  [/PANQUE|MARMOLEADO|BUDIN/, 'panque'], [/BAGUE/, 'baguette'], [/PAN CAJA|MOLIDO/, 'caja'], [/TELERA|CHAPATA|PAMBAZO/, 'telera'], [/BOLILLO/, 'bolillo'],
];
const REVENTA: [RegExp, Dibujo][] = [[/LECHE|LALA|SANTA CLARA|CLAVEL|NATA/, 'leche'], [/NESCAF|CHOCO|NESQUIK|COCOLATE/, 'taza']];
const POR_DEPTO: Record<string, Dibujo> = { 'PAN BLANCO': 'bolillo', PANQUELERIA: 'panque', PIZZERIA: 'pizza', REPOSTERIA: 'galleta', VELAS: 'vela', ABARROTES: 'bolsa' };

/** Por nombre; si nada coincide, el de su departamento; si no, un bollo. */
export function dibujoDe(nombre: string, departamento = ''): Dibujo {
  const n = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const depto = departamento.split(',')[0].trim().toUpperCase();
  if (depto === 'VELAS') return 'vela';
  const reglas = depto === 'ABARROTES' ? REVENTA : POR_NOMBRE;
  return reglas.find(([r]) => r.test(n))?.[1] ?? POR_DEPTO[depto] ?? 'bollo';
}

/** Adorno: el nombre ya está escrito al lado, por eso no se lee en voz alta. */
export default memo(function PanDibujo({ nombre, departamento }: { nombre: string; departamento?: string }) {
  return <svg className="pan-dibujo" viewBox="0 0 48 48" aria-hidden="true">{DIBUJOS[dibujoDe(nombre, departamento)]}</svg>;
});
