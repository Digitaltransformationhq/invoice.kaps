import test from 'node:test';
import assert from 'node:assert/strict';
import { splitByRate } from '../src/lib/gstr1.ts';

const item = (gst_rate, taxable_amount, tax_amount) => ({ gst_rate, taxable_amount, tax_amount });
const total = (rows, key) => Math.round(rows.reduce((s, r) => s + r[key], 0) * 100) / 100;

test('a 5% and 18% invoice gives one row per rate, never a blend', () => {
  const { rows, mismatch } = splitByRate({
    subtotal: '2000.00', cgst: '115.00', sgst: '115.00', igst: 0,
    invoice_items: [item('18.00', '1000.00', '180.00'), item('5.00', '1000.00', '50.00')],
  });
  assert.equal(mismatch, false);
  assert.deepEqual(rows, [
    { rate: 5, taxableValue: 1000, cgst: 25, sgst: 25, igst: 0 },
    { rate: 18, taxableValue: 1000, cgst: 90, sgst: 90, igst: 0 },
  ]);
});

test('an inter-state invoice carries IGST only', () => {
  const { rows } = splitByRate({ subtotal: 300, igst: 40, invoice_items: [item(12, 100, 12), item(14, 200, 28)] });
  assert.deepEqual(rows.map((r) => [r.cgst, r.sgst, r.igst]), [[0, 0, 12], [0, 0, 28]]);
});

test('paise rounding is settled so rows equal the invoice', () => {
  // Three lines of 33.335, each saved as 33.34; the invoice was rounded once.
  const { rows, mismatch } = splitByRate({
    subtotal: 100.01, cgst: 9, sgst: 9, igst: 0,
    invoice_items: [item(18, 33.34, 6), item(18, 33.34, 6), item(18, 33.34, 6)],
  });
  assert.equal(mismatch, false);
  assert.equal(total(rows, 'taxableValue'), 100.01);
  assert.equal(total(rows, 'cgst'), 9);
});

test('lines that disagree with the invoice are reported, not hidden', () => {
  assert.equal(splitByRate({ subtotal: 500, cgst: 45, sgst: 45, invoice_items: [item(18, 100, 18)] }).mismatch, true);
  assert.equal(splitByRate({ subtotal: 500, cgst: 45, sgst: 45, invoice_items: [] }).mismatch, true);
});
