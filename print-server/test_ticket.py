#!/usr/bin/env python3
"""Ticket del POS por sucursal: `python3 test_ticket.py`. 🔴 Lo que no puede pasar: imprimir el RFC o la dirección de otra tienda."""
import test_fmt  # noqa: F401  (simula escpos)
import print_server as ps

VENTA = {'items': [{'item_name': 'GALLETA SUR. MINI', 'qty': 2, 'precio': 3}, {'item_name': 'BISQUET', 'qty': 1, 'precio': 20}],
         'cliente': 'Público en General', 'pagos': [{'metodo': 'Efectivo', 'monto': 50}], 'total': 26, 'cambio': 24,
         'folio': 'A1B2C3D4', 'letra': 'VEINTISÉIS PESOS 00/100 M.N.'}
PIRAMIDES = {'nombre': 'PIRÁMIDES', 'rfc': 'TOHL790625BZ4', 'direccion': 'PIRÁMIDE DE LA LUNA No. 292 COL. LAS TROJES', 'telefono': '4425991147'}


def texto(**extra):
    """Lo que se dibujaría, renglón por renglón (sin leer la imagen)."""
    vistos, real = [], ps.render_lines_image
    ps.render_lines_image = lambda rows, *a, **k: (vistos.extend(rows), real(rows, *a, **k))[1]
    try:
        img = ps.render_venta_pos_image({**VENTA, **extra})
    finally:
        ps.render_lines_image = real
    for r in vistos:   # ningún renglón se sale del papel
        if 'text' in r:
            assert len(r['text']) <= ps._cols(r['size']), r
    return '\n'.join(r.get('text') or ' '.join(r.get('lr', ())) for r in vistos), img


completo, img = texto(sucursal=PIRAMIDES)
for debe in ('PIRÁMIDES', 'RFC: TOHL790625BZ4', 'TROJES', 'TEL. 4425991147', 'No. TICKET: A1B2C3D4', 'ARTICULOS: 3', 'TOTAL: $26.00',
             'EFECTIVO: $50.00', 'CAMBIO: $24.00', 'VEINTISÉIS PESOS 00/100 M.N.'):
    assert debe in completo, (debe, completo)
assert '$6.00' in completo and '$3.00' in completo
assert ps._logo_ticket() is not None and img.width == ps.PRINTER_DOTS
for vacio in (None, {}, 'basura', {'nombre': 'SANTUARIOS'}):   # sin datos: sale el ticket, sin datos ajenos
    t, _ = texto(sucursal=vacio)
    assert 'TOTAL: $26.00' in t and 'RFC' not in t and 'TEL.' not in t and 'MILAGRO' not in t, t
print('OK — ticket por sucursal')
