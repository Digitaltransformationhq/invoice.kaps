// Which GST a document carries: IGST, or CGST + SGST.

/**
 * Supplies to SEZ units and exports are inter-state by law (IGST Act, section
 * 7(5)), even when buyer and seller are in the same state.
 */
export function isAlwaysInterState(customerType?: string | null): boolean {
  return customerType === 'SEZ' || customerType === 'Export';
}

interface SavedTax {
  cgst?: number | string | null;
  sgst?: number | string | null;
  igst?: number | string | null;
}

/**
 * The split a saved document was issued with: true for IGST, false for CGST +
 * SGST. A reprint must match the copy the customer holds, so this wins over
 * working it out again from today's rules and addresses.
 *
 * Undefined when the row holds no tax to tell from; the caller then compares
 * the states, as it always has.
 */
export function savedInterState(row: SavedTax): boolean | undefined {
  if (Number(row.igst || 0) > 0) return true;
  if (Number(row.cgst || 0) + Number(row.sgst || 0) > 0) return false;
  return undefined;
}

/**
 * A credit or debit note stores no split of its own. Against an SEZ or export
 * invoice it has to repeat that invoice's; every other note keeps comparing the
 * states.
 */
export function noteInterState(invoice?: (SavedTax & { customer_type?: string | null }) | null): boolean | undefined {
  return invoice && isAlwaysInterState(invoice.customer_type) ? savedInterState(invoice) : undefined;
}
