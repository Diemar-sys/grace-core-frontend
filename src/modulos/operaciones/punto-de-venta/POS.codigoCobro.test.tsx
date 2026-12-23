import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buscarPorCodigo, buscarProductos, calcularCobro, elegirProducto, leerCodigo, pagarTodoCon } from '../../../compartido/components/pos/posUtils';
import { dibujoDe } from './PanDibujo';
import POSCodigo from './POSCodigo';
import POSModalCobro from './POSModalCobro';

afterEach(cleanup);
const PANES = [
  { item_code: '30011', item_name: 'OTRO', 'custom_código_interno': '3001' },
  { item_code: '3001', item_name: 'BOLILLO', 'custom_código_interno': '' },
  { item_code: 'A1', item_name: 'UNO', 'custom_código_interno': '77' },
  { item_code: 'A2', item_name: 'DOS', 'custom_código_interno': '77' },
  { item_code: 'A3', item_name: 'TRES', 'custom_código_interno': '88' },
];

describe('código + Enter', () => {
  it('solo el código exacto; item_code manda y un interno repetido no se adivina', () => {
    expect(buscarPorCodigo(PANES, ' 3001 ')?.item_name).toBe('BOLILLO');
    expect(buscarPorCodigo(PANES, 'a3')?.item_name).toBe('TRES');
    expect(buscarPorCodigo(PANES, '88')?.item_name).toBe('TRES');
    for (const no of ['300', '77', 'BOLILLO', '', '  ']) expect(buscarPorCodigo(PANES, no)).toBeNull();
  });
  it('30*3001 son 30 piezas; una cantidad de 0 o absurda no agrega', () => {
    expect(leerCodigo('30*3001')).toEqual({ piezas: 30, codigo: '3001' });
    expect(leerCodigo(' 3001 ')).toEqual({ piezas: 1, codigo: '3001' });
    expect(leerCodigo('0*3001').piezas).toBe(0);
    expect(leerCodigo('7501055300846*3001').piezas).toBe(0);
  });
  it('cada Enter agrega; el multiplicador se quita para que el siguiente Enter sume 1; tecla atorada no cuenta', async () => {
    const onCodigo = vi.fn();
    const Barra = () => {
      const [b, setB] = useState('');
      return <POSCodigo busqueda={b} setBusqueda={setB} onCodigo={onCodigo} enfocar={0} haySeleccion={false} hayTicket={false} numEspera={0}
        onCantidad={vi.fn()} onQuitar={vi.fn()} onLimpiar={vi.fn()} onEspera={vi.fn()} onRecibir={vi.fn()} />;
    };
    render(<Barra />);
    const campo = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: '30*3001' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    fireEvent.keyDown(campo, { key: 'Enter' });
    fireEvent.keyDown(campo, { key: 'Enter', repeat: true });
    fireEvent.keyDown(campo, { key: '1' });
    expect(onCodigo.mock.calls).toEqual([['30*3001'], ['3001']]);
    await waitFor(() => expect([campo.selectionStart, campo.selectionEnd]).toEqual([0, 4]));
  });
});

describe('por nombre: el que más le pega', () => {
  const C = [
    { item_code: '20024', item_name: 'PASTEL GRANDE SELVA NEGRA', custom_departamento: 'REPOSTERIA' },
    { item_code: '20014', item_name: 'PASTEL CHICO SELVA NEGRA', custom_departamento: 'REPOSTERIA' },
    { item_code: '1040', item_name: 'NEGRITOS', custom_departamento: 'PAN DULCE' },
    { item_code: '3003', item_name: 'MINI BOLILLO', custom_departamento: 'PAN BLANCO' },
    { item_code: '3001', item_name: 'BOLILLO', custom_departamento: 'PAN BLANCO' },
    { item_code: '1010', item_name: 'P. PIÑA COLADA', custom_departamento: 'PANQUELERIA' },
  ];
  const elige = (t: string, d = '') => elegirProducto(C, t, d)?.item_name ?? null;
  it('idéntico > empieza > palabra > en medio; sin acentos; palabras sueltas', () => {
    expect(elige('NEGR')).toBe('NEGRITOS');
    // más cortos, pero le pegan menos: el parecido manda sobre el largo
    const cortos = [{ item_code: '1', item_name: 'X NEGRA' }, { item_code: '2', item_name: 'ANEGRO' }, ...C];
    expect(buscarProductos(cortos, 'negr').slice(0, 2).map(p => p.item_name)).toEqual(['NEGRITOS', 'X NEGRA']);
    expect(elige('selva')).toBe('PASTEL CHICO SELVA NEGRA');
    expect(elige('bolillo')).toBe('BOLILLO');
    expect(elige('pina')).toBe('P. PIÑA COLADA');
    expect(elige('grande negra')).toBe('PASTEL GRANDE SELVA NEGRA');
    expect(elige(leerCodigo('5*negr').codigo)).toBe('NEGRITOS');
  });
  it('código de barras ligado: uno se agrega; el mismo en azul y rosa no se adivina, pero los dos se ven', () => {
    const V = [...C, { item_code: '7500000000132', item_name: 'VELA 0 AZUL', custom_codigo_barras: '750155' },
      { item_code: '7500000000133', item_name: 'VELA 0 ROSA', custom_codigo_barras: '750155' },
      { item_code: '7500000000178', item_name: 'MASCABADO', custom_codigo_barras: '661440' }];
    expect(elegirProducto(V, '661440')?.item_name).toBe('MASCABADO');
    expect(elegirProducto(V, '750155')).toBeNull();
    expect(buscarProductos(V, '750155')).toHaveLength(2);
  });
  it('🔴 números incompletos o mal leídos no agregan nada, aunque el catálogo sí los muestre', () => {
    expect(buscarProductos(C, '300')).toHaveLength(2);
    for (const no of ['300', '30011', 'n', '', 'zzz']) expect(elige(no)).toBeNull();
  });
  it('el elegido es siempre el primero de la lista que se ve, con y sin departamento', () => {
    for (const d of ['', 'REPOSTERIA']) expect(elige('negr', d)).toBe(buscarProductos(C, 'negr', d)[0].item_name);
    expect(elige('negr', 'REPOSTERIA')).toBe('PASTEL CHICO SELVA NEGRA');
  });
});

describe('dibujos', () => {
  it('cada quien el suyo; lo desconocido cae en su departamento', () => {
    const casos: [string, string, string][] = [
      ['CONCHA VAINILLA', 'PAN DULCE', 'concha'], ['PASTEL CHICO FRESAS C/CREMA', 'REPOSTERIA', 'pastel'], ['CARLOTA C/PASTELERA', 'REPOSTERIA', 'rebanada'],
      ['REB PASTEL', 'REPOSTERIA', 'rebanada'], ['MINI BOLI TELERA', 'PAN BLANCO', 'telera'], ['PANQUECITOS', 'PANQUELERIA', 'mantecada'],
      ['OJOS', 'PAN DULCE', 'bollo'], ['P. VINO TINTO', 'PANQUELERIA', 'panque'], ['VELAS PIROTECNICA', 'VELAS', 'vela'], ['GRANOLA INIX', 'ABARROTES', 'bolsa']];
    for (const [n, d, esperado] of casos) expect([n, dibujoDe(n, d)]).toEqual([n, esperado]);
  });
});

describe('cobro', () => {
  const abrir = (total = 50) => {
    const onConfirmar = vi.fn();
    const Cobro = () => {
      const [pagos, setPagos] = useState(pagarTodoCon('Efectivo', total));
      return <POSModalCobro {...calcularCobro([{ qty: 1, precio: total }], { ...pagos })} cliente="x" pagos={pagos} setPagos={setPagos}
        loadingCobro={false} errorCobro="" onConfirmar={() => onConfirmar(pagos)} onCancelar={vi.fn()} />;
    };
    render(<Cobro />);
    return onConfirmar;
  };
  const poner = (n: string, value: string) => fireEvent.change(screen.getByLabelText(n), { target: { value } });
  const enviar = () => fireEvent.submit(screen.getByRole('dialog'));

  it('abre con el efectivo exacto: Enter cobra', () => {
    const cobro = abrir(); enviar();
    expect(cobro).toHaveBeenCalledWith({ Efectivo: '50', Tarjeta: '', Transferencia: '' });
  });
  it('🔴 tarjeta baja el efectivo prellenado: nunca pide dar cambio que no existe', () => {
    const cobro = abrir(); poner('Pago con tarjeta', '50'); enviar();
    expect(cobro).toHaveBeenCalledWith({ Efectivo: '', Tarjeta: '50', Transferencia: '' });
  });
  it('mixto: 30 con tarjeta deja 20 en efectivo; el efectivo tecleado a mano no se toca', () => {
    abrir(); poner('Pago con tarjeta', '30');
    const ef = screen.getByLabelText('Pago con efectivo') as HTMLInputElement;
    expect(ef.value).toBe('20');
    poner('Pago con efectivo', '100'); poner('Pago con tarjeta', '10');
    expect(ef.value).toBe('100');
    expect(screen.getByText('$60.00')).toBeTruthy();
  });
  const clic = (n: string) => fireEvent.click(screen.getByLabelText(n));
  const valores = () => ['efectivo', 'tarjeta', 'transferencia'].map(m => (screen.getByLabelText(`Pago con ${m}`) as HTMLInputElement).value);

  it('clic en tarjeta: el saldo pasa a tarjeta y efectivo queda en 0; ida y vuelta', () => {
    const cobro = abrir(); clic('Pago con tarjeta');
    expect(valores()).toEqual(['', '50', '']);
    clic('Pago con transferencia'); expect(valores()).toEqual(['', '', '50']);
    clic('Pago con efectivo'); expect(valores()).toEqual(['50', '', '']);
    clic('Pago con tarjeta'); enviar();
    expect(cobro).toHaveBeenCalledWith({ Efectivo: '', Tarjeta: '50', Transferencia: '' });
  });
  it('combinar: el resto se acomoda solo, también entre las tres', () => {
    abrir(); clic('Pago con tarjeta'); poner('Pago con tarjeta', '30');
    expect(valores()).toEqual(['20', '30', '']);
    clic('Pago con transferencia'); expect(valores()).toEqual(['', '30', '20']);
    poner('Pago con transferencia', '15'); expect(valores()).toEqual(['5', '30', '15']);
  });
  it('de tarjeta a parte en efectivo: la tarjeta baja a lo que falta', () => {
    abrir(); clic('Pago con tarjeta'); clic('Pago con efectivo'); poner('Pago con efectivo', '20');
    expect(valores()).toEqual(['20', '30', '']);
  });
  it('efectivo tecleado corto: la tarjeta toma solo lo que falta, con centavos', () => {
    abrir(50.3); poner('Pago con efectivo', '20.1'); clic('Pago con tarjeta');
    expect(valores()).toEqual(['20.1', '30.2', '']);
  });
  it('🔴 billete de $200 y se arrepiente: todo a tarjeta, sin cambio; el foco solo (Tab) no mueve dinero', () => {
    abrir(); fireEvent.click(screen.getByText('$200'));
    fireEvent.focus(screen.getByLabelText('Pago con tarjeta')); expect(valores()).toEqual(['200', '', '']);
    clic('Pago con tarjeta'); expect(valores()).toEqual(['', '50', '']);
  });
  it('si falta dinero, Enter no cobra', () => {
    const cobro = abrir(); poner('Pago con efectivo', '40'); enviar();
    expect(cobro).not.toHaveBeenCalled();
    expect(screen.getByText('Falta')).toBeTruthy();
  });
});
