// Run: node --test tests/gstr1Return.test.mjs   (Node 22.18+ or 24)
// Every company, GSTIN and amount here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGstr1, returnPeriod } from '../src/lib/gstr1.ts';
import { unitToUqc } from '../src/lib/uqc.ts';

const SELLER = '24AAAAA0000A1Z5';
const GUJARAT_BUYER = { gstin: '24BBBBB0000B1Z5', state: 'Gujarat' };

/** lines: [rate, taxable, hsn, unit, qty] */
const invoice = (invoice_number, lines, extra = {}, interState = false) => {
  const invoice_items = lines.map(([gst_rate, taxable, hsn = '8471', unit = 'Nos', quantity = 1]) => ({
    item_name: 'Item', hsn, unit, quantity, gst_rate, taxable_amount: taxable, tax_amount: taxable * gst_rate / 100,
  }));
  const subtotal = lines.reduce((sum, line) => sum + line[1], 0);
  const tax = invoice_items.reduce((sum, item) => sum + item.tax_amount, 0);
  return {
    invoice_number, invoice_date: '2026-12-05', status: 'sent', customer_type: 'B2B', place_of_supply: 'Gujarat',
    customers: GUJARAT_BUYER, invoice_items, subtotal, total_tax: tax, total_amount: Math.floor(subtotal + tax),
    cgst: interState ? 0 : tax / 2, sgst: interState ? 0 : tax / 2, igst: interState ? tax : 0, ...extra,
  };
};
const b2c = (state) => ({ customer_type: 'B2C', customers: { gstin: null, state }, place_of_supply: state });

const build = (invoices, extra = {}) =>
  buildGstr1({ sellerGstin: SELLER, from: '2026-12-01', to: '2026-12-31', invoices, noteCount: 0, ...extra });

const december = () => [
  invoice('INV-1', [[5, 1000, '1905', 'Kgs', 4], [18, 1000]]),
  invoice('INV-2', [[18, 100000]], b2c('Maharashtra'), true),
  invoice('INV-3', [[5, 200, '1905', 'Kgs', 4], [0, 500, '0713', 'Kgs', 10]], b2c('Gujarat')),
  invoice('INV-4', [[18, 900, '998314', 'JOB']], { customer_type: 'SEZ' }, true),
  invoice('INV-5', [[18, 300]], b2c('Dadra & Nagar Haveli and Daman & Diu'), true),
];

test('a month of mixed invoices lands in the right tables', () => {
  const result = build(december());
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.b2b.map((r) => [r.invoiceNo, r.rate]), [['INV-1', 5], ['INV-1', 18], ['INV-4', 18]]);
  assert.deepEqual(result.b2cl.map((r) => r.invoiceNo), ['INV-2']);
  assert.deepEqual(result.b2cs.map((r) => [r.pos, r.rate, r.interState]), [['24', 5, false], ['26', 18, true]]);
  assert.match(result.addOnPortal.join('\n'), /table 8.*₹500/);

  const { payload } = result;
  assert.equal(payload.fp, '122026');
  const [first, sez] = payload.b2b[0].inv;
  assert.equal(first.idt, '05-12-2026');
  assert.deepEqual(first.itms.map((i) => i.num), [501, 1801]);
  assert.deepEqual(first.itms[1].itm_det, { txval: 1000, rt: 18, camt: 90, samt: 90, csamt: 0 });
  assert.equal(sez.inv_typ, 'SEWP');
  assert.deepEqual(payload.b2cl[0].pos, '27');
  const service = payload.hsn.hsn_b2b.find((r) => r.hsn_sc === '998314');
  assert.deepEqual([service.uqc, service.qty], ['NA', 0]);
  // INV-2 and INV-5 share a code, unit and rate, so they make one row.
  assert.deepEqual(payload.hsn.hsn_b2c.map((r) => [r.hsn_sc, r.txval]), [['8471', 100300], ['0713', 500], ['1905', 200]]);
});

test('tables add up to the invoices', () => {
  const { b2b, b2cl, b2cs, hsn, summary } = build(december());
  const sum = (rows, key) => Math.round(rows.reduce((s, r) => s + r[key], 0) * 100) / 100;
  // 500 is the 0% sale, which the app sends the user to table 8 for.
  assert.equal(sum([...b2b, ...b2cl, ...b2cs], 'taxableValue') + 500, summary.totalTaxableValue);
  assert.equal(sum([...b2b, ...b2cl, ...b2cs], 'igst'), summary.totalIGST);
  assert.equal(sum(hsn, 'taxableValue'), summary.totalTaxableValue);
  assert.equal(sum(hsn, 'cgst'), summary.totalCGST);
});

test('B2C Large starts above 1 lakh, and 2.5 lakh before August 2024', () => {
  const sale = (date, value) => invoice('A-1', [[0.25, value]], { ...b2c('Kerala'), invoice_date: date, total_amount: value }, true);
  const large = (date, value) => buildGstr1({
    sellerGstin: SELLER, from: date, to: date, invoices: [sale(date, value)], noteCount: 0,
  }).b2cl.length;
  assert.equal(large('2026-12-05', 100000), 0);
  assert.equal(large('2026-12-05', 100001), 1);
  assert.equal(large('2024-07-31', 200000), 0);
});

test('drafts, cancelled invoices and other dates stay out', () => {
  const result = build([
    invoice('A', [[18, 1]], { status: 'draft' }), invoice('B', [[18, 1]], { status: 'cancelled' }),
    invoice('C', [[18, 1]], { invoice_date: '2026-11-30' }), invoice('D', [[18, 100]]),
  ]);
  assert.equal(result.summary.totalInvoices, 1);
});

test('invoices of one day are listed by number', () => {
  const result = build(['INV-10', 'INV-9', 'INV-2'].map((number) => invoice(number, [[18, 100]])));
  assert.deepEqual(result.b2b.map((r) => r.invoiceNo), ['INV-2', 'INV-9', 'INV-10']);
});

test('no JSON while something would be wrong', () => {
  const problem = (inv, pattern, extra) => {
    const result = build([inv], extra);
    assert.equal(result.payload, null);
    assert.match(result.errors.join('\n'), pattern);
  };
  problem(invoice('A', [[18, 100]]), /full month/, { to: '2026-12-16' });
  problem(invoice('A', [[18, 100]]), /company GSTIN/, { sellerGstin: '-' });
  problem(invoice('A', [[18, 100, '']]), /HSN/);
  problem(invoice('A', [[18, 100]], { place_of_supply: 'Kerala' }), /does not match/);
  problem(invoice('A', [[18, 100]], { customer_type: 'SEZ' }), /does not match/);
  problem(invoice('A', [[18, 100]], { place_of_supply: null, customers: null }), /no place of supply/);
  problem(invoice('INV 2026 & 1', [[18, 100]]), /16 letters/);
  problem(invoice('A', [[14, 100]]), /not a GST rate/);
});

test('exports and notes are handed to the user, not dropped', () => {
  const result = build([invoice('EX-1', [[0, 100]], { customer_type: 'Export', customers: null })], { noteCount: 2 });
  assert.match(result.addOnPortal.join('\n'), /2 issued[^]*EX-1/);
  assert.match(build([], { noteCount: null }).addOnPortal.join('\n'), /could not be checked/);
});

test('return period', () => {
  assert.equal(returnPeriod('2026-12-01', '2026-12-31'), '122026');
  assert.equal(returnPeriod('2028-02-01', '2028-02-29'), '022028');
  assert.equal(returnPeriod('2026-10-01', '2026-12-31'), '122026');
  assert.equal(returnPeriod('2026-11-01', '2027-01-31'), '');
  assert.equal(returnPeriod('2026-12-01', '2026-12-16'), '');
});

test('units become portal codes', () => {
  assert.deepEqual(['Nos', 'Kgs', 'Bags', 'SQFT', 'JOB', ''].map(unitToUqc), ['NOS', 'KGS', 'BAG', 'SQF', 'OTH', 'OTH']);
});
