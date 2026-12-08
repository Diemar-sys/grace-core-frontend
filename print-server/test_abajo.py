#!/usr/bin/env python3
"""Check de la impresora de ABAJO (LPD): `/opt/print-server-venv/bin/python3 test_abajo.py`.

Levanta un servidor LPD falso en 127.0.0.1 que habla RFC 1179 como Windows (ack 0 por paso, rechaza otra cola)
y comprueba: ?destino=abajo llega COMPLETO a la cola correcta y NO toca la USB; sin destino va a la USB;
cola equivocada o sin configurar = error 500 (el front cae a imprimir en el navegador), nunca «ok».
"""
import os
import socket
import threading

import print_server as ps

recibido = []


def lpd_falso(srv, cola_ok):
    while True:
        c, _ = srv.accept()
        with c:
            f = c.makefile('rb')
            if f.readline() != b'\x02' + cola_ok + b'\n':
                c.sendall(b'\x01'); continue
            c.sendall(b'\0')
            trabajo = {}
            for _ in range(2):                       # control y datos, cada uno: línea, ack, bytes+\0, ack
                linea = f.readline()
                n = int(linea[1:].split(b' ')[0])
                c.sendall(b'\0')
                cuerpo = f.read(n + 1)
                assert cuerpo[-1:] == b'\0'
                trabajo[linea[:1]] = cuerpo[:-1]
                c.sendall(b'\0')
            recibido.append(trabajo)


srv = socket.socket(); srv.bind(('127.0.0.1', 0)); srv.listen()
threading.Thread(target=lpd_falso, args=(srv, b'SICAR'), daemon=True).start()
puerto = srv.getsockname()[1]
_lpd = ps.lpd_enviar
ps.lpd_enviar = lambda h, c, d: _lpd(h, c, d, puerto=puerto)

usb = []
class UsbFalsa:
    def __init__(self, *a, **k): pass
    def __getattr__(self, n): return lambda *a, **k: usb.append(n)
ps.File = UsbFalsa
import escpos.printer; escpos.printer.File = UsbFalsa

cli = ps.app.test_client()
fallos = 0
def ok(cond, msg):
    global fallos
    print(('OK ' if cond else 'MAL ') + msg); fallos += not cond

os.environ['PRINTER_ABAJO_HOST'] = '127.0.0.1'; os.environ['PRINTER_ABAJO_COLA'] = 'SICAR'
r = cli.post('/imprimir-regalo?destino=abajo', json={'concepto': 'PRUEBA', 'filas': [], 'total': 0})
import gc; gc.collect(); import time; time.sleep(0.3)      # escpos llama close() otra vez en __del__
ok(r.status_code == 200 and len(recibido) == 1 and not usb, f'abajo: {r.status_code}, trabajos {len(recibido)} (UNO, aunque se destruya), USB tocada {bool(usb)}')
if recibido:
    datos, control = recibido[0].get(b'\x03', b''), recibido[0].get(b'\x02', b'')
    ok(b'\x1dV' in datos and len(datos) > 1000, f'abajo: llegó el ticket entero con su corte ({len(datos)} bytes)')
    ok(b'ldfA001grace' in control, 'abajo: control pide RAW (l) para que Windows no lo toque')

recibido.clear(); usb.clear()
r = cli.post('/imprimir-regalo', json={'concepto': 'PRUEBA', 'filas': [], 'total': 0})
ok(r.status_code == 200 and usb and not recibido, f'sin destino: arriba (USB {usb[:3]}), LPD {len(recibido)}')

os.environ['PRINTER_ABAJO_COLA'] = 'OTRA'
r = cli.post('/imprimir-regalo?destino=abajo', json={'concepto': 'PRUEBA', 'filas': [], 'total': 0})
ok(r.status_code == 500 and 'rechazó' in r.get_json()['error'], f'cola equivocada: {r.status_code} {r.get_json()}')

del os.environ['PRINTER_ABAJO_HOST']
r = cli.post('/imprimir-regalo?destino=abajo', json={'concepto': 'PRUEBA', 'filas': [], 'total': 0})
ok(r.status_code == 500 and 'no está configurada' in r.get_json()['error'], f'sin configurar: {r.status_code}')

raise SystemExit(1 if fallos else 0)
