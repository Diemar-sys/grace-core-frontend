#!/usr/bin/env python3
from flask import Flask, request, jsonify, make_response
from escpos.printer import File
from datetime import datetime
import traceback
import glob
import os
import sys

app = Flask(__name__)

# Permitir peticiones desde cualquier IP de la red local por defecto (*)
# En producción muy estricta, puedes poner el dominio exacto.
ALLOWED_ORIGIN = os.environ.get('PRINT_ALLOWED_ORIGIN', '*')


def resolve_dev_path():
    explicit = os.environ.get('PRINTER_DEV')
    if explicit:
        return explicit
    candidates = sorted(glob.glob('/dev/usb/lp*'))
    return candidates[0] if candidates else '/dev/usb/lp0'


# 07-dic: segunda térmica (la de ABAJO), la misma SICAR conectada por USB a una PC con Windows en la LAN. Windows la
# comparte con su «Servicio de impresión LPD» (puerto 515) y aquí se le manda el MISMO ESC/POS que a la de arriba.
# Config en el servicio de systemd: PRINTER_ABAJO_HOST (IP fija de esa PC) y PRINTER_ABAJO_COLA (nombre del recurso
# compartido). El front escoge con ?destino=abajo; sin destino, o cualquier otro, imprime arriba como siempre.
def lpd_enviar(host, cola, datos, puerto=515, timeout=10):
    """Manda un trabajo RAW por LPD (RFC 1179). `l` en el control = «no interpretar»: Windows lo pasa tal cual."""
    import socket
    with socket.create_connection((host, puerto), timeout=timeout) as s:
        def paso(b):
            s.sendall(b)
            if s.recv(1) != b'\0':
                raise IOError(f'LPD {host}: la cola «{cola}» rechazó el trabajo (¿nombre del recurso compartido?)')
        control = b'Hgrace\nPgrace\nldfA001grace\n'
        paso(b'\x02' + cola.encode() + b'\n')
        paso(b'\x02%d cfA001grace\n' % len(control))
        paso(control + b'\0')
        paso(b'\x03%d dfA001grace\n' % len(datos))
        paso(datos + b'\0')


def get_printer():
    if request and request.args.get('destino') == 'abajo':
        from escpos.printer import Dummy
        host = os.environ.get('PRINTER_ABAJO_HOST')
        if not host:
            raise IOError('la impresora de ABAJO no está configurada (PRINTER_ABAJO_HOST)')
        cola = os.environ.get('PRINTER_ABAJO_COLA', 'SICAR')

        class Abajo(Dummy):
            # Los endpoints cierran al final y ahí se manda todo junto. 🔴 escpos vuelve a llamar close() en __del__:
            # sin la marca, cada ticket de abajo salía DOS veces (lo cazó test_abajo.py).
            enviado = False

            def close(self):
                if self.enviado:
                    return
                self.enviado = True
                lpd_enviar(host, cola, self.output)
        return Abajo(profile="default")
    if sys.platform == 'win32':
        from escpos.printer import Win32Raw
        # Nombre de la impresora instalada en el Panel de Control de Windows
        printer_name = os.environ.get('PRINTER_NAME', 'SICAR')
        return Win32Raw(printer_name)
    else:
        from escpos.printer import File
        return File(resolve_dev_path(), profile="default")

from decimal import Decimal, ROUND_HALF_UP


def _round(n, places='0.01'):
    """Redondeo mitad-ARRIBA, igual que el navegador.

    f"{n:.2f}" usa banker's rounding (mitad al par): 329.25 Kg x $22.50 =
    7408.125 exacto -> imprime 7408.12, mientras el modal en pantalla muestra
    7408.13. Ese centavo de diferencia aparecia en el ticket como una linea
    "AJUSTE" que no existe en el documento. JS redondea mitad-arriba, asi que
    el ticket tambien.
    """
    return Decimal(str(float(n or 0))).quantize(Decimal(places), rounding=ROUND_HALF_UP)


def fmt(n):
    # El signo va ANTES del peso: "-$493.36", no "$-493.36". Aparece en el
    # subsidio al empleo y en los ajustes al neto, que son justo los renglones
    # que el contador revisa con lupa.
    v = _round(n)
    return f"-${abs(v):,.2f}" if v < 0 else f"${v:,.2f}"


def _num(v, default=0.0):
    """float tolerante para los desgloses que llegan del front.

    float(x, default) NO existe y `d.get('k', 0)` solo cubre la llave ausente:
    un campo que el usuario dejó vacío llega como '' y float('') revienta. Pasó
    con una carga de gas sin aditivo — el ticket se caía al navegador.
    """
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def fmt_unit(n):
    """Precio unitario con hasta 6 decimales.

    La cuota de IEPS ($6.4556/L) y el precio del combustible se capturan con esa
    precisión: a 2 decimales el renglón no multiplica ($6.46 x 38.5 no da el
    importe impreso) y parece que el ticket está mal.
    """
    s = f"{_round(n, '0.000001'):,.6f}".rstrip('0').rstrip('.')
    return f"${s}"


# ── Renderizado de ticket como IMAGEN (fuente TTF pequeña) ────────────────────
# ESC/POS solo trae fuentes A/B; para letra más chica y evitar cortes con
# cantidades fraccionarias + precios largos, dibujamos el ticket con PIL y lo
# mandamos como imagen. Ancho en puntos configurable por printer (58mm≈384).
from PIL import Image, ImageDraw, ImageFont

# Fuente: env > la empacada junto a este script > la del sistema. Empacar el
# .ttf hace al print-server self-contained (la torre puede no traer DejaVu).
_HERE = os.path.dirname(os.path.abspath(__file__))
_FONT_CANDIDATES = [
    os.environ.get('TICKET_FONT'),
    os.path.join(_HERE, 'DejaVuSansMono.ttf'),
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
]
FONT_PATH = next((p for p in _FONT_CANDIDATES if p and os.path.exists(p)), _FONT_CANDIDATES[-1])
PRINTER_DOTS = int(os.environ.get('PRINTER_DOTS', '576'))
_FONT_CACHE = {}


def _font(size):
    if size not in _FONT_CACHE:
        _FONT_CACHE[size] = ImageFont.truetype(FONT_PATH, size)
    return _FONT_CACHE[size]


def _cols(size, width=PRINTER_DOTS, margin=8):
    d = ImageDraw.Draw(Image.new('L', (10, 10), 255))
    cw = d.textlength('0', font=_font(size)) or 1
    return int((width - 2 * margin) / cw)


def _pad_lr(left, right, cols):
    """left a la izquierda, right pegado a la derecha (monospace = alineado)."""
    if len(left) + len(right) + 1 > cols:
        return (left + ' ' + right)[:cols]
    return left + right.rjust(cols - len(left))


def _qty(q):
    q = float(q or 0)
    return str(int(q)) if q == int(q) else f"{q:.3f}".rstrip('0').rstrip('.')


def render_lines_image(rows, width=PRINTER_DOTS, margin=8, gap=4):
    """rows: [{'text','size','align'} | {'rule':True}] -> PIL Image B/N para térmica."""
    heights = []
    for r in rows:
        if r.get('rule'):
            heights.append(8)
        else:
            asc, desc = _font(r['size']).getmetrics()
            heights.append(asc + desc + gap)
    img = Image.new('L', (width, sum(heights) + 2 * margin), 255)
    d = ImageDraw.Draw(img)
    y = margin
    for r, h in zip(rows, heights):
        if r.get('rule'):
            d.line([(margin, y + 3), (width - margin, y + 3)], fill=0, width=1)
            y += h
            continue
        f = _font(r['size'])
        if 'lr' in r:
            left, right = r['lr']
            d.text((margin, y), left, font=f, fill=0)
            rw = d.textlength(right, font=f)
            d.text((width - margin - rw, y), right, font=f, fill=0)
            y += h
            continue
        w = d.textlength(r['text'], font=f)
        align = r.get('align', 'l')
        x = (width - w) / 2 if align == 'c' else (width - margin - w) if align == 'r' else margin
        d.text((x, y), r['text'], font=f, fill=0)
        y += h
    return img.convert('1')


def render_b2b_image(data):
    """Mismo contenido/formato que el PDF de ventas (ModalReciboPDF), en chico."""
    body = 22
    small = 18
    cols = _cols(body)
    money = fmt
    titulo = 'PREVENTA - PENDIENTE' if data.get('es_borrador') else 'COMPROBANTE DE VENTA'
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': 18, 'align': 'c'},
        {'rule': True},
        {'text': titulo, 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"No. Venta:  #{data['num_str']}", 'size': body},
        {'text': f"Fecha:      {data['fecha']}", 'size': body},
        {'text': f"Hora:       {data['hora']}", 'size': body},
        {'text': f"Cliente:    {str(data['cliente'])[:cols - 12]}", 'size': body},
        {'rule': True},
        {'lr': ('PRODUCTO', 'TOTAL'), 'size': body},
        {'rule': True},
    ]
    for it in data['items']:
        nombre = str(it.get('item_name') or it.get('item_code') or '')
        qty = float(it.get('qty', 0) or 0)
        uom = str(it.get('uom', '') or '')
        rate = float(it.get('rate', 0) or 0)
        imp_rate = float(it.get('impuesto_rate', 0) or 0)
        imp_label = str(it.get('impuesto_label', '') or '')
        cant_pres = float(it.get('cantidad_por_presentacion', 0) or 0)
        presentacion = str(it.get('presentacion', '') or '')
        sub = qty * rate
        imp_monto = sub * imp_rate
        total_linea = sub + imp_monto
        rows.append({'text': nombre[:cols], 'size': body})
        rows.append({'lr': (f"  {_qty(qty)} {uom} x {money(rate)}".rstrip(), money(total_linea)), 'size': body})
        # Sub-línea de presentación (ej: 0.06 PZA -> "(1 CAJA)"), como el PDF.
        if cant_pres > 1 and presentacion:
            rows.append({'text': f"    ({_qty(qty / cant_pres)} {presentacion})", 'size': small})
        if imp_monto > 0:
            rows.append({'lr': (f"    {imp_label}", money(imp_monto)), 'size': small})
    rows.append({'rule': True})

    def tline(label, val):
        rows.append({'lr': (label, money(val)), 'size': body})

    tline('Subtotal IVA 16%', data.get('subtotal_iva16', 0))
    tline('Subtotal IEPS 8%', data.get('subtotal_ieps', 0))
    tline('Subtotal IVA 0%', data.get('subtotal_tasa0', 0))
    tline('Subtotal', data['subtotal'])
    if data['iva'] > 0:
        tline('IVA 16%', data['iva'])
    if data['ieps'] > 0:
        tline('IEPS 8%', data['ieps'])
    if data['ajuste'] != 0:
        tline('Ajuste', data['ajuste'])
    if data.get('descuento', 0) > 0:   # 26-nov: P.REAL 20% sobre el total con impuesto
        tline('Descuento', -data['descuento'])
    rows.append({'rule': True})
    rows.append({'lr': ('TOTAL:', money(data['total'])), 'size': 30})
    rows.append({'rule': True})
    return render_lines_image(rows)


def render_compra_image(data):
    """Ticket de compra (resumen con desglose de impuestos), en imagen chica."""
    body = 22
    money = fmt
    titulo = 'PRECOMPRA - PENDIENTE' if data.get('es_borrador') else 'COMPROBANTE DE COMPRA'
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': 18, 'align': 'c'},
        {'rule': True},
        {'text': titulo, 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"No. Compra:  #{data['num_str']}", 'size': body},
        {'text': f"No. Factura: {str(data['no_factura'])[:25]}", 'size': body},
        {'text': f"Proveedor:   {str(data['proveedor'])[:25]}", 'size': body},
        {'text': f"Facturado a: {str(data['facturado_a'])[:25]}", 'size': body},
        {'text': f"Estado pago: {'PAGADO' if data['pagado'] else 'PENDIENTE'}", 'size': body},
        {'text': f"Fecha:       {data['fecha']}", 'size': body},
        {'text': f"Hora:        {data['hora']}", 'size': body},
        {'rule': True},
    ]

    def tline(label, val):
        rows.append({'lr': (label, money(val)), 'size': body})

    tline('Subtotal IVA 16%', data['subtotal_iva16'])
    tline('Subtotal IEPS 8%', data['subtotal_ieps'])
    tline('Subtotal IVA 0%', data['subtotal_tasa0'])
    tline('Subtotal', data['subtotal'])
    if data['descuento'] > 0:
        tline('Descuento', -data['descuento'])
    if data['iva'] > 0:
        tline('IVA 16%', data['iva'])
    if data['ieps'] > 0:
        tline('IEPS 8%', data['ieps'])
    if data['ajuste'] != 0:
        tline('Ajuste', data['ajuste'])
    rows.append({'rule': True})
    rows.append({'lr': ('TOTAL:', money(data['total'])), 'size': 30})
    rows.append({'rule': True})
    return render_lines_image(rows)


def render_consolidado_image(data):
    """Ticket consolidado (varias notas -> una factura), en imagen chica.

    Reemplaza el render ESC/POS fuente A/B, que se cortaba con remisiones/totales
    largos. Monospace (DejaVuSansMono) mantiene las 3 columnas alineadas.
    """
    body = 22
    small = 18
    money = fmt
    cols = _cols(body)
    proveedor = str(data.get('proveedor', '') or '-')
    factura = str(data.get('factura', '') or '-')
    fecha = data.get('fecha', '') or datetime.now().strftime('%d/%m/%Y')
    facturado = str(data.get('facturado_a', '') or 'SIN FACTURA').upper()
    notas = data.get('notas', []) or []
    gran_total = sum(float(n.get('total') or 0) for n in notas)
    # Columnas monospace: total a la derecha (11), #compra izq (9), remision el resto.
    c_tot, c_num = 11, 9
    c_rem = max(6, cols - c_num - c_tot)
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': 18, 'align': 'c'},
        {'rule': True},
        {'text': 'TICKET CONSOLIDADO', 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"Proveedor:   {proveedor[:cols - 13]}", 'size': body},
        {'text': f"Factura:     {factura[:cols - 13]}", 'size': body},
        {'text': f"Fecha:       {fecha}", 'size': body},
        {'text': f"Facturado a: {facturado[:cols - 13]}", 'size': body},
        {'rule': True},
        {'text': f"{'#COMPRA':<{c_num}}{'REMISION':<{c_rem}}{'TOTAL':>{c_tot}}", 'size': body},
        {'rule': True},
    ]
    for n in notas:
        num = ('#' + str(n.get('no_compra') or '-'))[:c_num]
        rem = str(n.get('remision') or '-')[:c_rem]
        tot = money(float(n.get('total') or 0))
        rows.append({'text': f"{num:<{c_num}}{rem:<{c_rem}}{tot:>{c_tot}}", 'size': body})
    rows.append({'rule': True})
    rows.append({'lr': ('GRAN TOTAL:', money(gran_total)), 'size': 30})
    rows.append({'rule': True})
    rows.append({'text': f"{len(notas)} nota(s)", 'size': small, 'align': 'c'})
    rows.append({'text': f"Generado {fecha}", 'size': small, 'align': 'c'})
    rows.append({'text': 'www.panaderiasgrace.mx', 'size': small, 'align': 'c'})
    return render_lines_image(rows)


def render_camioneta_image(data):
    """Ticket de la Hoja del día (14-oct camioneta; 23-oct cualquier destino): lo que se
    lleva, UN renglón por pan con PZS / $ / IMPORTE en columnas, descuento si lleva y
    firmas lado a lado. Importes, descuento y total llegan calculados del front (mismo $
    del servidor que se cobra); aquí solo se pintan."""
    body = 20
    cols = _cols(body)
    pesos = lambda n: f"{_round(n):,.2f}"   # sin «$»: el encabezado lo dice
    # PZS 4 · $ 7 · IMPORTE 10 (hasta 99,999.99); el nombre se lleva lo que sobra
    ancho_nombre = cols - 21

    def renglon(nombre, pzs, precio, importe):
        return f"{nombre:<{ancho_nombre}.{ancho_nombre}}{pzs:>4}{precio:>7}{importe:>10}"

    destino = str(data.get('destino') or data.get('camioneta') or '-')
    camioneta = data.get('es_camioneta', 'destino' not in data)   # payload viejo = camioneta
    rows = [
        {'text': 'GRACE', 'size': 30, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': 16, 'align': 'c'},
        {'rule': True},
        {'lr': (destino[:cols - 17], f"{data.get('fecha', '')} {data.get('hora', '')}"[:16]), 'size': body},
        {'rule': True},
        {'text': renglon('PAN', 'PZS', '$', 'IMPORTE'), 'size': body, 'align': 'r'},
    ]
    for it in data.get('filas', []):
        nombre = str(it.get('producto') or '')
        rows.append({'text': renglon(nombre, _qty(it.get('piezas')), pesos(_num(it.get('precio'))), pesos(_num(it.get('importe')))), 'size': body, 'align': 'r'})
        # nombre más largo que su columna: el resto abajo, sin perderlo
        for i in range(ancho_nombre, len(nombre), ancho_nombre):
            rows.append({'text': '  ' + nombre[i:i + ancho_nombre - 2], 'size': body})
    rows.append({'rule': True})
    descuento = _num(data.get('descuento'))
    if descuento:
        rows.append({'lr': (f"Subtotal ({_qty(data.get('piezas'))} pz)", fmt(_num(data.get('subtotal')))), 'size': body})
        rows.append({'lr': (f"Descuento {_qty(_num(data.get('descuento_pct')) * 100)}%", fmt(-descuento)), 'size': body})
        rows.append({'lr': ('TOTAL', fmt(_num(data.get('total')))), 'size': 26})
    else:
        rows.append({'lr': (f"TOTAL ({_qty(data.get('piezas'))} pz)", fmt(_num(data.get('total')))), 'size': 26})
    mitad = (cols - 2) // 2
    recibe = 'Repartidor' if camioneta else 'Recibe'
    rows += [
        {'text': '', 'size': body}, {'text': '', 'size': body},
        {'text': '_' * mitad + '  ' + '_' * mitad, 'size': body},
        {'text': f"{'Entrega':^{mitad}}  {recibe:^{mitad}}", 'size': body},
    ]
    return render_lines_image(rows, gap=1)


def render_traspaso_image(data):
    """Ticket de traspaso a sucursal (productos + cantidad, firmas, Nota.), imagen."""
    body = 22
    small = 18
    cols = _cols(body)
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': 18, 'align': 'c'},
        {'rule': True},
        {'text': 'TRASPASO A SUCURSAL', 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"Sucursal:  {str(data['sucursal'])[:cols - 11]}", 'size': body},
        {'text': f"Destino:   {str(data['destino'])[:cols - 11]}", 'size': body},
        {'text': f"No. envio: {str(data['no_envio'])[:cols - 11]}", 'size': body},
        {'text': f"Fecha:     {data['fecha']}", 'size': body},
        {'text': f"Hora:      {data['hora']}", 'size': body},
        {'text': f"Origen:    {str(data['origen'])[:cols - 11]}", 'size': body},
        {'rule': True},
        {'lr': ('PRODUCTO', 'CANTIDAD'), 'size': body},
        {'rule': True},
    ]
    for it in data['items']:
        nombre = str(it.get('item_name') or it.get('item_code') or '')
        qty = float(it.get('qty', 0) or 0)
        uom = str(it.get('uom', '') or '')
        cant_pres = float(it.get('cantidad_por_presentacion', 0) or 0)
        presentacion = str(it.get('presentacion', '') or '')
        rows.append({'lr': (nombre[:cols - 12], f"{_qty(qty)} {uom}".strip()), 'size': body})
        if cant_pres > 1 and presentacion:
            rows.append({'lr': ('', f"({_qty(qty / cant_pres)} {presentacion})"), 'size': small})
    rows.append({'rule': True})
    rows.append({'text': f"Articulos: {len(data['items'])}", 'size': body})
    # Firmas (espacio para firmar + línea + etiqueta)
    for etiqueta in ('Firma de quien entrega', 'Firma de quien recibe'):
        rows.append({'text': '', 'size': body})
        rows.append({'text': '', 'size': body})
        rows.append({'rule': True})
        rows.append({'text': etiqueta, 'size': body})
    rows.append({'text': '', 'size': body})
    rows.append({'text': 'Nota.', 'size': body})
    return render_lines_image(rows)


def render_venta_pos_image(data):
    """Ticket de venta de mostrador (POS): items, pagos, cambio. Imagen chica."""
    body = 22
    small = 18
    cols = _cols(body)
    money = fmt
    now = datetime.now()
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': small, 'align': 'c'},
        {'text': 'AV. SANTUARIO DEL MILAGRO', 'size': small, 'align': 'c'},
        {'text': 'TEL. 4425991147', 'size': small, 'align': 'c'},
        {'rule': True},
        {'text': 'TICKET DE VENTA', 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"Fecha:   {now.strftime('%d/%m/%Y')}", 'size': body},
        {'text': f"Hora:    {now.strftime('%H:%M')}", 'size': body},
        {'text': f"Cliente: {str(data['cliente'])[:cols - 9]}", 'size': body},
        {'rule': True},
        {'lr': ('PRODUCTO', 'TOTAL'), 'size': body},
        {'rule': True},
    ]
    total_qty = 0
    for it in data['items']:
        nombre = str(it.get('item_name') or '')
        qty = float(it.get('qty', 1) or 0)
        precio = float(it.get('precio', 0) or 0)
        total_qty += qty
        rows.append({'text': nombre[:cols], 'size': body})
        rows.append({'lr': (f"  {_qty(qty)} x {money(precio)}", money(qty * precio)), 'size': body})
    rows.append({'rule': True})
    rows.append({'text': f"Articulos: {_qty(total_qty)}", 'size': body})
    rows.append({'rule': True})
    rows.append({'lr': ('TOTAL:', money(data['total'])), 'size': 30})
    rows.append({'rule': True})
    for pago in data['pagos']:
        monto = float(pago.get('monto', 0) or 0)
        if monto > 0:
            metodo = str(pago.get('metodo', '') or '').upper()
            rows.append({'lr': (metodo, money(monto)), 'size': body})
    if float(data.get('cambio', 0) or 0) > 0:
        rows.append({'lr': ('CAMBIO', money(data['cambio'])), 'size': body})
    rows.append({'rule': True})
    rows.append({'text': 'GRACIAS POR SU COMPRA', 'size': small, 'align': 'c'})
    rows.append({'text': 'www.panaderiasgrace.mx', 'size': small, 'align': 'c'})
    return render_lines_image(rows)


def render_egreso_image(data):
    """Comprobante de egreso (con desglose GAS opcional). Imagen chica."""
    body = 22
    small = 18
    cols = _cols(body)
    money = fmt
    no_de_compra = data.get('no_de_compra')
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': small, 'align': 'c'},
        {'rule': True},
        {'text': 'COMPROBANTE DE EGRESO', 'size': 22, 'align': 'c'},
        {'rule': True},
    ]
    # El consecutivo de COMPRA es el ID protagonista (lo pide contabilidad);
    # el folio interno del egreso queda como referencia.
    if no_de_compra:
        rows.append({'text': f"COMPRA #{no_de_compra}", 'size': 26, 'align': 'c'})
    rows.append({'text': f"No. Egreso:   {data['no_egreso']}", 'size': body})
    if data.get('no_factura'):
        rows.append({'text': f"No. Factura:  {str(data['no_factura'])[:cols - 14]}", 'size': body})
    rows.append({'text': f"Fecha:        {data['fecha']}  {data['hora']}", 'size': body})
    rows.append({'text': f"Categoria:    {str(data['categoria'])[:cols - 14]}", 'size': body})
    if data.get('subcategoria'):
        rows.append({'text': f"Subcategoria: {str(data['subcategoria'])[:cols - 14]}", 'size': body})
    if data.get('concepto'):
        rows.append({'text': f"Concepto:     {str(data['concepto'])[:cols - 14]}", 'size': body})
    rows.append({'text': f"Facturado a:  {str(data['facturado_a'])[:cols - 14]}", 'size': body})
    rows.append({'text': f"Con factura:  {'SI' if data['con_factura'] else 'NO'}", 'size': body})
    rows.append({'rule': True})

    gasolina = data.get('gasolina')
    gas = data.get('gas')
    if gasolina:
        # El IEPS de combustibles es cuota fija por litro (no %), y el IVA va
        # sobre base + IEPS. Se imprime el desglose tal como sale en el CFDI.
        lit = _num(gasolina.get('litros')); pre = _num(gasolina.get('precio'))
        base_comb = _num(gasolina.get('base'), lit * pre)
        cuota = _num(gasolina.get('cuota'))
        ieps = _num(gasolina.get('ieps'), lit * cuota)
        base = _num(gasolina.get('base_gravable'), base_comb + ieps)
        iva = _num(gasolina.get('iva'), _num(data['monto_impuesto']))
        rows.append({'text': 'COMBUSTIBLE', 'size': body})
        rows.append({'lr': (f"  {lit:.3f} L x {fmt_unit(pre)}", money(base_comb)), 'size': body})
        if ieps > 0:
            # cuota solo viene en gastos viejos; hoy el IEPS se deriva del total del CFDI.
            if cuota:
                rows.append({'text': 'IEPS (cuota por litro)', 'size': body})
                rows.append({'lr': (f"  {lit:.3f} L x {fmt_unit(cuota)}", money(ieps)), 'size': body})
            else:
                rows.append({'lr': ('IEPS', money(ieps)), 'size': body})
        rows.append({'rule': True})
        rows.append({'lr': ('Base gravable', money(base)), 'size': body})
        rows.append({'lr': ('IVA 16%', money(iva)), 'size': body})
    elif gas:
        g_lit = _num(gas.get('litros')); g_pre = _num(gas.get('precio'))
        g_sub = _num(gas.get('subtotal_gas'), g_lit * g_pre)
        a_lit = _num(gas.get('aditivo_litros')); a_pre = _num(gas.get('aditivo_precio'))
        a_sub = _num(gas.get('aditivo_subtotal'), a_lit * a_pre)
        subtotal = _num(gas.get('subtotal'), g_sub + a_sub)
        descuento = _num(gas.get('descuento'))
        base = _num(gas.get('base'), subtotal - descuento)
        iva = _num(gas.get('iva'), _num(data['monto_impuesto']))
        rows.append({'text': 'GAS', 'size': body})
        rows.append({'lr': (f"  {g_lit:.2f} L x {fmt_unit(g_pre)}", money(g_sub)), 'size': body})
        if a_lit > 0:
            rows.append({'text': 'ADITIVO', 'size': body})
            rows.append({'lr': (f"  {a_lit:.2f} L x {fmt_unit(a_pre)}", money(a_sub)), 'size': body})
        rows.append({'rule': True})
        rows.append({'lr': ('Subtotal', money(subtotal)), 'size': body})
        if descuento > 0:
            rows.append({'lr': ('Descuento', money(-descuento)), 'size': body})
        rows.append({'lr': ('Base gravable', money(base)), 'size': body})
        rows.append({'lr': ('IVA 16%', money(iva)), 'size': body})
    else:
        total = float(data['total'])
        monto_impuesto = float(data['monto_impuesto'])
        base = total - monto_impuesto
        imp = data.get('impuesto_tipo', '')
        tasa = 'IVA 16%' if imp == 'IVA' else 'IEPS 8%' if imp == 'IEPS' else 'IVA  0%'
        rows.append({'lr': (f"Subtotal {tasa}", money(base)), 'size': body})
        if monto_impuesto > 0:
            rows.append({'lr': (tasa, money(monto_impuesto)), 'size': body})
    rows.append({'rule': True})
    rows.append({'lr': ('TOTAL:', money(data['total'])), 'size': 30})
    rows.append({'rule': True})
    rows.append({'text': 'www.panaderiasgrace.mx', 'size': small, 'align': 'c'})
    return render_lines_image(rows)


def render_regalo_image(data):
    """Comprobante de regalo de proveedor (free goods -> ingreso en especie)."""
    body = 22
    small = 18
    cols = _cols(body)
    money = fmt
    qty = _num(data.get('qty'))
    unidad = str(data.get('unidad') or '')
    qty_base = _num(data.get('qty_base'))
    uom_base = str(data.get('uom_base') or '')
    precio = _num(data.get('precio'))
    rate_base = _num(data.get('rate_base'))
    total = _num(data.get('total'), qty * precio)
    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': small, 'align': 'c'},
        {'rule': True},
        {'text': 'REGALO DE PROVEEDOR', 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"No. Entrada: {str(data.get('no_entrada') or '-')[:cols - 13]}", 'size': body},
        {'text': f"Fecha:       {data.get('fecha', '')}  {data.get('hora', '')}", 'size': body},
        {'text': f"Almacen:     {str(data.get('almacen') or '-')[:cols - 13]}", 'size': body},
        {'rule': True},
        {'lr': ('PRODUCTO', 'VALOR'), 'size': body},
        {'rule': True},
        {'text': str(data.get('item_name') or '-')[:cols], 'size': body},
        {'lr': (f"  {_qty(qty)} {unidad} x {money(precio)}".rstrip(), money(total)), 'size': body},
    ]
    # Sub-linea en unidad base: es lo que de verdad entro al inventario.
    if qty_base > 0 and uom_base and (qty_base != qty or uom_base != unidad):
        rows.append({'text': f"    ({_qty(qty_base)} {uom_base} a {fmt_unit(rate_base)}/{uom_base})", 'size': small})
    rows.append({'rule': True})
    rows.append({'lr': ('VALOR DEL REGALO:', money(total)), 'size': 30})
    rows.append({'rule': True})
    rows.append({'text': 'Ingreso en especie - NO se paga', 'size': small, 'align': 'c'})
    rows.append({'text': 'Entra a costo de mercado', 'size': small, 'align': 'c'})
    rows.append({'text': 'www.panaderiasgrace.mx', 'size': small, 'align': 'c'})
    return render_lines_image(rows)


def render_nomina_image(data):
    """Comprobante de una corrida de nomina: SOLO TOTALES.

    A proposito no lleva nombres ni el neto de cada quien. Un ticket termico se
    queda en el mostrador y ahi no puede estar lo que gana cada empleado; el
    desglose por persona ya vive en la pantalla, con permisos.
    """
    body = 22
    small = 18
    cols = _cols(body)
    money = fmt

    def concepto(etiqueta, valor):
        """Sumatoria dispersa: un concepto en cero no se imprime. Un renglon de
        $0.00 hace dudar de si se capturo mal o de verdad no hubo."""
        v = _num(valor)
        if v:
            rows.append({'lr': (etiqueta, money(v)), 'size': body})

    rows = [
        {'text': 'GRACE', 'size': 34, 'align': 'c'},
        {'text': 'Panaderia & Reposteria', 'size': small, 'align': 'c'},
        {'rule': True},
        {'text': 'CORRIDA DE NOMINA', 'size': 22, 'align': 'c'},
        {'rule': True},
        {'text': f"Folio:      {str(data.get('folio') or '-')[:cols - 12]}", 'size': body},
        {'text': f"Pago:       {data.get('fecha_pago', '')}  {data.get('hora', '')}", 'size': body},
        {'text': f"Nomina de:  {str(data.get('nomina_de') or '-')[:cols - 12]}", 'size': body},
    ]
    if data.get('semana_del') and data.get('semana_al'):
        rows.append({'text': f"Semana:     {data['semana_del']} al {data['semana_al']}", 'size': body})
    rows.append({'rule': True})

    # El orden, los codigos y los nombres son los de la Lista de Raya de
    # CONTPAQi (Total General). Se copian tal cual a proposito: el contador
    # coteja ticket contra lista renglon por renglon, y un concepto renombrado
    # "para que se lea mejor" lo obliga a traducir.
    rows.append({'text': 'PERCEPCIONES', 'size': body})
    concepto('  1 Sueldo',                       data.get('total_sueldo'))
    concepto('  3 Septimo dia',                  data.get('total_septimo_dia'))
    concepto(' 10 Prima dominical',              data.get('total_prima_dominical'))
    concepto(' 12 Gratificacion',                data.get('total_gratificacion'))
    concepto(' 19 Vacaciones a tiempo',          data.get('total_vacaciones'))
    concepto(' 20 Prima de vacaciones a tiempo', data.get('total_prima_vacacional'))
    concepto(' 55 Dias de descanso oblig.',      data.get('total_descanso_obligatorio'))
    concepto(' 24 Aguinaldo',                    data.get('total_aguinaldo'))
    rows.append({'rule': True})
    rows.append({'lr': ('Total Percepciones', money(_num(data.get('total_declarado')))), 'size': body})

    rows.append({'rule': True})
    rows.append({'text': 'DEDUCCIONES', 'size': body})
    # Los tres primeros NO deducen: van en la lista porque CONTPAQi los imprime
    # (el prestamo es saldo, el subsidio ya viene dentro del ISR (mes), y el ISR
    # antes de subsidio es el paso previo del calculo). Suman cero al total.
    concepto(' 15 Prestamo infonavit (FD)',      data.get('total_prestamo_infonavit'))
    concepto(' 32 Subs al Empleo acreditado',    data.get('total_subsidio_empleo'))
    concepto(' 41 I.S.R. antes de Subs',         data.get('total_isr_antes_subsidio'))
    concepto(' 43 I.S.R. Art. 174',              data.get('total_isr_art174'))
    concepto(' 45 I.S.R. (mes)',                 data.get('total_isr'))
    concepto(' 52 I.M.S.S.',                     data.get('total_imss'))
    concepto(' 99 Ajuste al neto',               data.get('total_ajuste'))
    concepto('180 Infonavit FD correspondiente', data.get('total_infonavit'))
    rows.append({'rule': True})
    rows.append({'lr': ('Total Deducciones', money(_num(data.get('total_retenciones')))), 'size': body})

    rows.append({'rule': True})
    # "Neto general" es el MISMO numero que el de la Lista de Raya. Lo pagado por
    # fuera no entra: se captura como Egreso NOMINA/EFECTIVO y por eso ya no vive
    # en la corrida. Cuando estaba aqui, este renglon decia 61,907.80 mientras
    # CONTPAQi decia 41,907.80 con el mismo nombre.
    rows.append({'lr': ('NETO GENERAL:', money(_num(data.get('total_neto')))), 'size': 30})
    rows.append({'rule': True})

    empleados = int(_num(data.get('empleados')))
    if empleados:
        rows.append({'text': f"Total de empleados general: {empleados}",
                     'size': small, 'align': 'c'})
    rows.append({'text': 'www.panaderiasgrace.mx', 'size': small, 'align': 'c'})
    return render_lines_image(rows)


@app.route('/imprimir-nomina', methods=['POST', 'OPTIONS'])
def imprimir_nomina():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        data = dict(data)
        data['hora'] = datetime.now().strftime('%H:%M')
        img = render_nomina_image(data)
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir', methods=['POST', 'OPTIONS'])
def imprimir():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)
        img = render_venta_pos_image({
            'items':   data.get('items', []),
            'cliente': data.get('cliente', 'Publico en General'),
            'pagos':   data.get('pagos', []),
            'total':   float(data.get('total', 0)),
            'cambio':  float(data.get('cambio', 0)),
        })
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)

FORMA_PAGO_LABEL = {
    'Cash':          'Efectivo',
    'Bank Draft':    'Tarjeta',
    'Wire Transfer': 'Transferencia',
}

@app.route('/imprimir-corte', methods=['POST', 'OPTIONS'])
def imprimir_corte():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)
        rango_inicio      = data.get('rango_inicio', '')
        rango_fin         = data.get('rango_fin', '')
        num_transacciones = data.get('num_transacciones', 0)
        por_forma_pago    = data.get('por_forma_pago', [])
        por_departamento  = data.get('por_departamento', [])
        total_ventas      = float(data.get('total_ventas', 0))

        es_rango = rango_inicio != rango_fin
        if es_rango:
            periodo = f"{rango_inicio} al {rango_fin}"
        else:
            periodo = rango_inicio

        p = get_printer()
        try:
            # Encabezado
            p.set(align='center', bold=True, double_height=True, double_width=True)
            p.text("GRACE\n")
            p.set(align='center', bold=False, double_height=False, double_width=False)
            p.text("Panaderia & Reposteria\n")
            p.text("-" * 32 + "\n")

            now = datetime.now()
            p.set(align='left')
            p.text(f"PERIODO : {periodo}\n")
            p.text(f"HORA    : {now.strftime('%H:%M')}\n")
            p.text(f"No. VENTAS: {num_transacciones}\n")
            p.text("=" * 32 + "\n")
            p.set(align='center', bold=True)
            p.text("** CORTE DE CAJA **\n")
            p.set(align='left', bold=False)
            p.text("-" * 32 + "\n")

            # Forma de pago
            p.set(bold=True)
            p.text("FORMA DE PAGO\n")
            p.set(bold=False)
            p.text("-" * 32 + "\n")
            for fp in por_forma_pago:
                label = FORMA_PAGO_LABEL.get(fp.get('forma_pago', ''), fp.get('forma_pago', ''))
                total = float(fp.get('total', 0))
                p.text(f"{label.upper():<16}{fmt(total):>16}\n")

            p.text("-" * 32 + "\n")

            # Ventas por categoría
            p.set(bold=True)
            p.text("VENTAS POR CATEGORIA\n")
            p.set(bold=False)
            p.text("-" * 32 + "\n")
            for dep in por_departamento:
                nombre = dep.get('departamento', '')[:16]
                cant   = dep.get('cantidad', 0)
                tot    = float(dep.get('total', 0))
                p.text(f"{nombre:<12}{cant:>4} pz{fmt(tot):>14}\n")

            p.text("=" * 32 + "\n")
            p.set(bold=True, double_height=True)
            label_total = "TOTAL PERIODO:" if es_rango else "TOTAL DEL DIA:"
            p.text(f"{label_total}\n{fmt(total_ventas):>32}\n")
            p.set(bold=False, double_height=False)
            p.text("-" * 32 + "\n")
            p.set(align='center')
            p.text("GRACIAS POR SU COMPRA\n")
            p.text("www.panaderiasgrace.mx\n")
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)

@app.route('/imprimir-compra', methods=['POST', 'OPTIONS'])
def imprimir_compra():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        no_compra  = data.get('no_compra')
        no_factura = data.get('no_factura', '') or '-'
        proveedor  = data.get('proveedor', '') or '-'
        facturado_a = (data.get('facturado_a', '') or 'SIN FACTURA').upper()
        pagado      = bool(data.get('pagado', False))
        fecha      = data.get('fecha', '')
        hora       = data.get('hora', '')
        subtotal_iva16 = float(data.get('subtotal_iva16', 0))
        subtotal_ieps  = float(data.get('subtotal_ieps', 0))
        subtotal_tasa0 = float(data.get('subtotal_tasa0', 0))
        subtotal   = float(data.get('subtotal', 0))
        iva        = float(data.get('iva', 0))
        ieps       = float(data.get('ieps', 0))
        ajuste     = float(data.get('ajuste', 0))
        descuento  = float(data.get('descuento', 0))
        total      = float(data.get('total', 0))
        es_borrador = bool(data.get('es_borrador', False))

        num_str = str(no_compra).zfill(4) if no_compra is not None else '----'

        img = render_compra_image({
            'num_str': num_str, 'no_factura': no_factura, 'proveedor': proveedor,
            'facturado_a': facturado_a, 'pagado': pagado, 'fecha': fecha, 'hora': hora,
            'subtotal_iva16': subtotal_iva16, 'subtotal_ieps': subtotal_ieps,
            'subtotal_tasa0': subtotal_tasa0, 'subtotal': subtotal,
            'descuento': descuento, 'iva': iva, 'ieps': ieps, 'ajuste': ajuste,
            'total': total, 'es_borrador': es_borrador,
        })
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)

@app.route('/imprimir-egreso', methods=['POST', 'OPTIONS'])
def imprimir_egreso():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        no_egreso     = data.get('no_egreso', '') or '-'
        no_de_compra  = data.get('no_de_compra')  # solo gastos categoría GASTO
        fecha         = data.get('fecha', '')
        categoria     = (data.get('categoria', '') or '').upper()
        subcategoria  = (data.get('subcategoria', '') or '').upper()
        concepto      = data.get('concepto', '') or ''
        facturado_a   = data.get('facturado_a', '') or '-'
        con_factura   = bool(data.get('con_factura', 0))
        no_factura    = data.get('no_factura', '') or ''
        total         = float(data.get('monto', 0))
        impuesto_tipo = (data.get('impuesto_tipo', '') or '').upper()
        monto_impuesto = float(data.get('monto_impuesto', 0))
        gas           = data.get('gas')       # desglose solo para subcategoria GAS
        gasolina      = data.get('gasolina')  # desglose solo para subcategoria GASOLINA

        hora = datetime.now().strftime('%H:%M')

        img = render_egreso_image({
            'no_egreso': no_egreso, 'no_de_compra': no_de_compra,
            'fecha': fecha, 'hora': hora, 'categoria': categoria,
            'subcategoria': subcategoria, 'concepto': concepto,
            'facturado_a': facturado_a, 'con_factura': con_factura,
            'no_factura': no_factura, 'total': total,
            'impuesto_tipo': impuesto_tipo, 'monto_impuesto': monto_impuesto,
            'gas': gas, 'gasolina': gasolina,
        })
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir-ticket-consolidado', methods=['POST', 'OPTIONS'])
def imprimir_ticket_consolidado():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        img = render_consolidado_image(data)
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir-venta-b2b', methods=['POST', 'OPTIONS'])
def imprimir_venta_b2b():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        no_venta = data.get('no_venta')
        cliente  = str(data.get('cliente', '') or '-')
        fecha    = data.get('fecha', '')
        hora     = data.get('hora', '')
        items    = data.get('items', [])
        subtotal = float(data.get('subtotal', 0))
        iva      = float(data.get('iva', 0))
        ieps     = float(data.get('ieps', 0))
        ajuste   = float(data.get('ajuste', 0))
        total    = float(data.get('total', 0))
        num_str  = str(no_venta).zfill(4) if no_venta is not None else '----'

        img = render_b2b_image({
            'num_str': num_str, 'cliente': cliente, 'fecha': fecha, 'hora': hora,
            'items': items, 'subtotal': subtotal, 'iva': iva, 'ieps': ieps,
            'subtotal_iva16': float(data.get('subtotal_iva16', 0)),
            'subtotal_ieps': float(data.get('subtotal_ieps', 0)),
            'subtotal_tasa0': float(data.get('subtotal_tasa0', 0)),
            'ajuste': ajuste, 'total': total, 'descuento': float(data.get('descuento', 0) or 0),
            'es_borrador': bool(data.get('es_borrador', 0)),
        })
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir-traspaso', methods=['POST', 'OPTIONS'])
def imprimir_traspaso():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        sucursal = (data.get('sucursal', '') or '-')
        destino  = (data.get('warehouse_destino', '') or '-')
        no_envio = (data.get('no_envio', '') or '-')
        fecha    = data.get('fecha', '')
        hora     = data.get('hora', '')
        origen   = (data.get('origen', '') or 'Bodega Central')
        items    = data.get('items', [])

        img = render_traspaso_image({
            'sucursal': sucursal, 'destino': destino, 'no_envio': no_envio,
            'fecha': fecha, 'hora': hora, 'origen': origen, 'items': items,
        })
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir-camioneta', methods=['POST', 'OPTIONS'])
def imprimir_camioneta():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)
        img = render_camioneta_image(data)
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()
        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


@app.route('/imprimir-regalo', methods=['POST', 'OPTIONS'])
def imprimir_regalo():
    if request.method == 'OPTIONS':
        return cors(make_response('', 200))
    try:
        data = request.get_json(force=False, silent=True)
        if not data:
            return cors(jsonify({'ok': False, 'error': 'Se requiere Content-Type: application/json y un cuerpo JSON válido'}), 400)

        img = render_regalo_image(data)
        p = get_printer()
        try:
            p.image(img)
            p.text("\n\n")
            p.cut()
        finally:
            p.close()

        return cors(jsonify({'ok': True}))
    except Exception as e:
        traceback.print_exc()
        return cors(jsonify({'ok': False, 'error': str(e)}), 500)


def cors(response, status=None):
    if status:
        response.status_code = status
    response.headers['Access-Control-Allow-Origin']  = ALLOWED_ORIGIN
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
    response.headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS'
    return response

if __name__ == '__main__':
    # Solo docker0 (172.17.0.1), NO 0.0.0.0: el único cliente legítimo es el
    # nginx del frontend, que llega por host.docker.internal — y eso resuelve
    # justo a 172.17.0.1, comprobado con getent dentro del contenedor. Atado a
    # 0.0.0.0 el puerto quedaba abierto a toda la LAN sin autenticación, con el
    # servidor de desarrollo de Flask: cualquiera en el wifi podía imprimir.
    # Ninguna sucursal le pegaba directo (el log solo tiene IPs 172.18.0.x).
    #
    # Si algún día deja de arrancar con "Cannot assign requested address", es
    # que docker0 no existía todavía: el servicio arrancó antes que Docker.
    print("Servidor de impresion corriendo en http://172.17.0.1:6789")
    app.run(host='172.17.0.1', port=6789, debug=False, use_reloader=False)
