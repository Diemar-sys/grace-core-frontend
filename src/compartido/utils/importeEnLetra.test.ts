import { expect, it } from 'vitest';
import { importeEnLetra } from './importeEnLetra';

it.each([
  [133, 'CIENTO TREINTA Y TRES PESOS 00/100 M.N.'], [0, 'CERO PESOS 00/100 M.N.'], [1, 'UN PESO 00/100 M.N.'], [0.5, 'CERO PESOS 50/100 M.N.'],
  [16, 'DIECISÉIS PESOS 00/100 M.N.'], [21, 'VEINTIÚN PESOS 00/100 M.N.'], [30, 'TREINTA PESOS 00/100 M.N.'], [100, 'CIEN PESOS 00/100 M.N.'],
  [101, 'CIENTO UN PESOS 00/100 M.N.'], [1000, 'MIL PESOS 00/100 M.N.'], [2500.5, 'DOS MIL QUINIENTOS PESOS 50/100 M.N.'],
  [31045.07, 'TREINTA Y UN MIL CUARENTA Y CINCO PESOS 07/100 M.N.'],
  [1.999, 'DOS PESOS 00/100 M.N.'],   // redondea antes de partir: nunca «UN PESO 100/100»
])('%s', (n, letra) => expect(importeEnLetra(n)).toBe(letra));
it('lo que no es un importe no imprime letra', () => expect([NaN, -1, 1_000_000].map(importeEnLetra)).toEqual(['', '', '']));
