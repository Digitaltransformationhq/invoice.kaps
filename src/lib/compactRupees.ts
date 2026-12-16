/**
 * Rupee amount for summary cards: paise below ₹1,000, whole rupees below one
 * lakh, then lakhs (L) and crores (Cr). Small totals never round down to
 * "₹0.00L", and every result fits a half-width card on a phone.
 */
export function compactRupees(value: number): string {
  const size = Math.abs(value);
  if (size >= 10000000) return `₹${(value / 10000000).toFixed(2)}Cr`;
  if (size >= 100000) return `₹${(value / 100000).toFixed(2)}L`;
  const decimals = size >= 1000 ? 0 : 2;
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}
