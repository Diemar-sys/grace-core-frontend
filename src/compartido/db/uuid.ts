// crypto.randomUUID() requires secure context (HTTPS/localhost).
// getRandomValues() works on HTTP+LAN — safe for all deployment targets.
export function generateUUID(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant RFC 4122
  const h = Array.from(b, x => x.toString(16).padStart(2, '0'));
  return `${h.slice(0,4).join('')}-${h.slice(4,6).join('')}-${h.slice(6,8).join('')}-${h.slice(8,10).join('')}-${h.slice(10).join('')}`;
}

/** «No. TICKET»: nace con la venta, también sin internet. El servidor corta igual su `custom_uuid_venta` para el Historial. */
export const folioTicket = (uuid: string): string => uuid.slice(0, 8).toUpperCase();
