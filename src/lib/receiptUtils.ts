export interface ReceiptLineItem {
  name: string;
  quantity: number;
  price: number;
  hasExtraCheese?: boolean;
  fillings?: string[];
  notes?: string;
  productId?: string;
}

/**
 * Consolida artículos iguales (mismo nombre, precio unitario y queso extra)
 * sumando sus cantidades para imprimir y mostrar en recibos de cobro sin desglosar duplicados.
 */
export function consolidateReceiptItems<T extends ReceiptLineItem>(items: T[]): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const map = new Map<string, T>();

  for (const item of items) {
    if (!item) continue;
    const qty = Number(item.quantity) || 1;
    const price = Number(item.price) || 0;
    const normalizedName = (item.name || '').trim().toLowerCase();
    const extraKey = item.hasExtraCheese ? '1' : '0';
    const key = `${normalizedName}__${price.toFixed(2)}__${extraKey}`;

    const existing = map.get(key);
    if (existing) {
      existing.quantity = (Number(existing.quantity) || 0) + qty;
    } else {
      map.set(key, {
        ...item,
        name: (item.name || '').trim(),
        quantity: qty,
        price,
      });
    }
  }

  return Array.from(map.values());
}
