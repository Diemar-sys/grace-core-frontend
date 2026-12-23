import { Banknote, CreditCard, Landmark } from 'lucide-react';

const ICONOS: Record<string, typeof Banknote> = { Efectivo: Banknote, Tarjeta: CreditCard, Transferencia: Landmark };

/** Icono + nombre de la forma de pago; lo comparten Historial y Corte. */
export default function FormaPago({ forma, size = 18 }: { forma: string; size?: number }) {
  const Icono = ICONOS[forma] ?? Banknote;
  return <span className="forma-pago"><Icono size={size} strokeWidth={1.8} aria-hidden="true" />{forma}</span>;
}
