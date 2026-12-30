const UNIDADES = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE',
  'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIÚN', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO',
  'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const DECENAS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const CENTENAS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function hasta999(n: number): string {
  if (n === 100) return 'CIEN';
  const resto = n % 100;
  const decenas = resto < 30 ? UNIDADES[resto] : [DECENAS[Math.floor(resto / 10)], UNIDADES[resto % 10]].filter(Boolean).join(' Y ');
  return [CENTENAS[Math.floor(n / 100)], decenas].filter(Boolean).join(' ');
}

/** 133 → «CIENTO TREINTA Y TRES PESOS 00/100 M.N.». Fuera de $0 a $999,999.99 regresa '' (el renglón no sale). */
export function importeEnLetra(importe: number): string {
  const centavos = Math.round(Number(importe) * 100);
  if (!(centavos >= 0 && centavos < 100_000_000)) return '';
  const pesos = Math.floor(centavos / 100);
  const miles = Math.floor(pesos / 1000);
  const letra = [miles > 1 && hasta999(miles), miles > 0 && 'MIL', hasta999(pesos % 1000)].filter(Boolean).join(' ') || 'CERO';
  return `${letra} ${pesos === 1 ? 'PESO' : 'PESOS'} ${String(centavos % 100).padStart(2, '0')}/100 M.N.`;
}
