import { describe, it, expect } from 'vitest';
import { leerTrama } from './realtime';

const NS = '/bakedata.local';

describe('leerTrama (Engine.IO 4 / socket.io a mano)', () => {
  it('apertura, ping, conectado, rechazado', () => {
    expect(leerTrama('0{"sid":"x","pingInterval":25000}', NS).tipo).toBe('abrir');
    expect(leerTrama('2', NS).tipo).toBe('ping');
    expect(leerTrama(`40${NS},{"sid":"y"}`, NS).tipo).toBe('conectado');
    expect(leerTrama(`44${NS},{"message":"Invalid namespace"}`, NS).tipo).toBe('rechazado');
  });
  it('evento: nombre y datos', () => {
    expect(leerTrama(`42${NS},["pedido_celda",{"piezas":12}]`, NS)).toEqual({ tipo: 'evento', evento: 'pedido_celda', datos: { piezas: 12 } });
  });
  it('evento de OTRO sitio o trama rota no se cuela', () => {
    expect(leerTrama('42/bakedata.locaX,["pedido_celda",{}]', NS).tipo).toBe('otro');   // mismo largo: el slice no lo salva
    expect(leerTrama(`42${NS},["pedido_celda",{`, NS).tipo).toBe('otro');
    expect(leerTrama(`42${NS},[5]`, NS).tipo).toBe('otro');
  });
});
