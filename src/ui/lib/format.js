const kes = new Intl.NumberFormat('en-KE');

export const fmtKES = (n) => `KES ${kes.format(n)}`;

export const CATEGORY_LABEL = { top: 'Tops', dress: 'Dresses', jacket: 'Jackets', trousers: 'Trousers', skirt: 'Skirts' };

export const MEASUREMENT_LABEL = {
  pitToPit: 'Pit to pit',
  waistFlat: 'Waist (flat)',
  hipsFlat: 'Hips (flat)',
  length: 'Length',
};

export const STATUS_LABEL = { available: 'Available', reserved: 'Reserved', sold: 'Sold' };

/** "M" from the tape, falling back to the label, for compact card display. */
export function sizeBadge(item) {
  const { measured, label } = item.size ?? {};
  if (measured && label && measured !== label) return `Fits like ${measured}`;
  return measured ?? label ?? item.labelSize ?? '';
}
