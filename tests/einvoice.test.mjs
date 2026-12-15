// Run: node --test tests/einvoice.test.mjs   (Node 22.18+ or 24)
// The fixture is the schema published on NIC's Generate IRN page, so the JSON
// is checked against the government's own rules rather than ours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEInvoice, hasValidGstinChecksum, toStateCode, toUqc } from '../src/lib/einvoice.ts';

const schema = JSON.parse(readFileSync(new URL('./fixtures/einvoice-schema-1.1.json', import.meta.url), 'utf8'));
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Made-up GSTIN with a correct check digit. */
const gstin = (first14) => [...CHARS].map((c) => first14 + c).find(hasValidGstinChecksum);

function check(node, value, path, problems) {
  if (Array.isArray(node)) {
    if (!Array.isArray(value)) problems.push(`${path}: not a list`);
    else value.forEach((v, i) => check(node[0], v, `${path}[${i}]`, problems));
    return;
  }
  const type = node.type.toLowerCase();
  if (type === 'object') {
    for (const key of node.required || []) if (value[key] === undefined) problems.push(`${path}.${key}: missing`);
    for (const [key, v] of Object.entries(value)) {
      if (!node.properties[key]) problems.push(`${path}.${key}: unknown field`);
      else check(node.properties[key], v, `${path}.${key}`, problems);
    }
    return;
  }
  if (typeof value !== type) return void problems.push(`${path}: ${typeof value}, expected ${type}`);
  if (type === 'number') {
    if (value < node.minimum || value > node.maximum) problems.push(`${path}: ${value} out of range`);
    if (Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-4) problems.push(`${path}: ${value} has too many decimals`);
    return;
  }
  if (value.length < node.minLength || value.length > node.maxLength) problems.push(`${path}: length ${value.length}`);
  const pattern = node.pattern?.replace('(?i)', '');
  if (pattern && !new RegExp(pattern, node.pattern.includes('(?i)') ? 'i' : '').test(value)) problems.push(`${path}: "${value}" fails ${pattern}`);
  if (node.enum && !node.enum.includes(value)) problems.push(`${path}: "${value}" not allowed`);
}

function assertPortalReady({ payload, errors }) {
  assert.deepEqual(errors, []);
  const problems = [];
  for (const key of schema.required) assert.ok(payload[key], `${key} missing`);
  for (const key of Object.keys(payload)) {
    if (key === 'Version') assert.equal(payload.Version, '1.1');
    else check(schema[key], payload[key], key, problems);
  }
  assert.deepEqual(problems, []);

  // NIC's "Calculation of Values" rules.
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.011, `${what}: ${a} vs ${b}`);
  const total = (key) => payload.ItemList.reduce((s, i) => s + i[key], 0);
  for (const i of payload.ItemList) {
    near(i.AssAmt, i.TotAmt - i.Discount, 'AssAmt');
    near(i.TotItemVal, i.AssAmt + i.IgstAmt + i.CgstAmt + i.SgstAmt, 'TotItemVal');
    near(i.IgstAmt + i.CgstAmt + i.SgstAmt, i.AssAmt * i.GstRt / 100, 'tax');
  }
  near(payload.ValDtls.AssVal, total('AssAmt'), 'AssVal');
  near(payload.ValDtls.IgstVal, total('IgstAmt'), 'IgstVal');
  near(payload.ValDtls.CgstVal, total('CgstAmt'), 'CgstVal');
  near(payload.ValDtls.TotInvVal, total('TotItemVal') + payload.ValDtls.RndOffAmt, 'TotInvVal');
}

/** Same arithmetic as InvoiceCreate: unrounded lines, total floored to the rupee. */
function invoice(overrides = {}, inter = false) {
  const lines = overrides.lines ?? [
    { item: 'Steel rod', description: '12 mm', hsn: '7214', qty: 10.5, unit: 'Kgs', rate: 99.99, discount: 2.5, gst: 18 },
    { item: 'Fitting', description: '', hsn: '998719', qty: 1, unit: 'JOB', rate: 1500, discount: 0, gst: 18 },
  ];
  const sub = lines.reduce((s, l) => s + l.qty * l.rate * (1 - l.discount / 100), 0);
  const tax = lines.reduce((s, l) => s + l.qty * l.rate * (1 - l.discount / 100) * l.gst / 100, 0);
  return {
    invoiceNumber: 'INV-42', invoiceDate: '2026-12-10', status: 'pending', customerType: 'B2B',
    placeOfSupply: '', reverseCharge: false, today: '2026-12-15',
    cgst: inter ? 0 : tax / 2, sgst: inter ? 0 : tax / 2, igst: inter ? tax : 0,
    totalAmount: Math.floor(Math.round((sub + tax) * 100) / 100),
    seller: { name: 'Test Traders', gstin: gstin('24AAAAA0000A1Z'), address: '1 Ring Road', city: 'Surat', pinCode: '395002', phone: '+91 98765 43210', email: 'a@b.in' },
    buyer: { name: 'Sample "Buyer" LLP', gstin: gstin('24BBBBB1111B1Z'), address: 'Plot 5,\nGIDC', city: 'Vapi', pinCode: '396195' },
    ...overrides, lines,
  };
}
const mumbai = { name: 'Mumbai Buyer', gstin: gstin('27BBBBB1111B1Z'), address: 'Fort', city: 'Mumbai', pinCode: '400001' };
const fails = (input, pattern) => {
  const r = buildEInvoice(input);
  assert.equal(r.payload, null);
  assert.match(r.errors.join('\n'), pattern);
};

test('sale within the state uses CGST and SGST', () => {
  const r = buildEInvoice(invoice());
  assertPortalReady(r);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.payload.DocDtls.Dt, '10/12/2026');
  assert.equal(r.payload.SellerDtls.Ph, '9876543210');
  assert.equal(r.payload.BuyerDtls.LglNm, 'Sample Buyer LLP');
  assert.equal(r.payload.ItemList[0].Unit, 'KGS');
  assert.equal(r.payload.ItemList[1].IsServc, 'Y');
  assert.equal(r.payload.ValDtls.IgstVal, 0);
});

test('sale to another state uses IGST', () => {
  const r = buildEInvoice(invoice({ buyer: mumbai }, true));
  assertPortalReady(r);
  assert.equal(r.payload.BuyerDtls.Pos, '27');
  assert.equal(r.payload.ValDtls.CgstVal, 0);
});

test('place of supply decides the tax, not the buyer address', () => {
  const r = buildEInvoice(invoice({ placeOfSupply: 'Maharashtra' }, true));
  assertPortalReady(r);
  assert.equal(r.payload.BuyerDtls.Pos, '27');
  assert.equal(r.payload.BuyerDtls.Stcd, '24');
});

test('SEZ with and without payment, and export without payment', () => {
  const sez = buildEInvoice(invoice({ customerType: 'SEZ' }, true));
  assertPortalReady(sez);
  assert.equal(sez.payload.TranDtls.SupTyp, 'SEZWP');
  const line = { item: 'Rod', hsn: '7214', qty: 2, unit: 'Pcs', rate: 100, discount: 0, gst: 0 };
  const zero = buildEInvoice(invoice({ customerType: 'SEZ', lines: [line] }, true));
  assertPortalReady(zero);
  assert.equal(zero.payload.TranDtls.SupTyp, 'SEZWOP');
  const exp = buildEInvoice(invoice({ customerType: 'Export', lines: [line], buyer: { name: 'Acme Inc', gstin: '', address: '5th Ave', city: 'New York', pinCode: '' } }, true));
  assertPortalReady(exp);
  assert.equal(exp.payload.TranDtls.SupTyp, 'EXPWOP');
  assert.deepEqual([exp.payload.BuyerDtls.Gstin, exp.payload.BuyerDtls.Pin, exp.payload.BuyerDtls.Stcd, exp.payload.BuyerDtls.Pos], ['URP', 999999, '96', '96']);
});

test('many awkward lines still add up', () => {
  const rates = [0, 0.25, 3, 5, 12, 18, 28, 40];
  for (let n = 1; n <= 60; n += 1) {
    const lines = Array.from({ length: n }, (_, i) => ({
      item: `Part ${i}`, hsn: '8483', qty: 1 + (i * 7 % 13) / 8, unit: 'Nos', rate: 3.33 + i * 17.77, discount: (i * 3) % 11, gst: rates[i % 8],
    }));
    assertPortalReady(buildEInvoice(invoice({ lines })));
    assertPortalReady(buildEInvoice(invoice({ lines, buyer: mumbai }, true)));
  }
});

test('long address is split, not cut', () => {
  const address = 'Unit 12 Third Floor Shree Ganesh Industrial Estate Behind Old Octroi Naka Near Railway Crossing Number Nine Udhna Main Road';
  const { payload } = buildEInvoice(invoice({ buyer: { ...invoice().buyer, address } }));
  assert.equal(`${payload.BuyerDtls.Addr1} ${payload.BuyerDtls.Addr2}`, address);
});

test('problems the portal would reject are reported', () => {
  const b = invoice().buyer;
  fails(invoice({ status: 'draft' }), /draft/);
  fails(invoice({ customerType: 'B2C' }), /B2C/);
  fails(invoice({ buyer: { ...b, gstin: '' } }), /no GSTIN/);
  fails(invoice({ buyer: { ...b, gstin: '24ABC' } }), /Customer GSTIN/);
  fails(invoice({ buyer: { ...b, pinCode: '' } }), /Customer PIN code is missing/);
  fails(invoice({ buyer: { ...b, gstin: invoice().seller.gstin } }), /same/);
  for (const n of ['042', '-1', 'INV 42', 'INV_1', 'ABCDEFGHIJKLMNOPQ']) fails(invoice({ invoiceNumber: n }), /not accepted/);
  fails(invoice({ invoiceDate: '2025-03-31' }), /1 April 2025/);
  fails(invoice({ invoiceDate: '2026-12-16' }), /future/);
  fails(invoice({ placeOfSupply: 'Atlantis' }), /Atlantis/);
  fails(invoice({ buyer: mumbai }), /inter-state/);
  fails(invoice({}, true), /within your state/);
  fails(invoice({ customerType: 'SEZ' }), /must charge IGST/);
  fails(invoice({ totalAmount: 100 }), /does not match/);
  fails(invoice({ lines: [{ item: 'Rod', hsn: '', qty: 1, unit: 'Nos', rate: 10, discount: 0, gst: 18 }] }), /HSN\/SAC code is missing/);
  fails(invoice({ lines: [{ item: 'Rod', hsn: '72141', qty: 1, unit: 'Nos', rate: 10, discount: 0, gst: 18 }] }), /4, 6 or 8/);
});

test('doubtful details are warnings', () => {
  const b = invoice().buyer;
  const last = b.gstin.slice(-1);
  const r = buildEInvoice(invoice({ invoiceDate: '2026-11-01', buyer: { ...b, pinCode: '400001', gstin: b.gstin.slice(0, 14) + (last === 'A' ? 'B' : 'A') } }));
  assertPortalReady(r);
  assert.match(r.warnings.join('\n'), /44 days old[\s\S]*mistyped[\s\S]*400001/);
});

test('codes', () => {
  assert.equal(hasValidGstinChecksum('27AAPFU0939F1ZV'), true); // widely published sample GSTIN
  assert.deepEqual(['Nos', 'Kgs', 'MTR', 'SQFT', 'Bags', 'Pcs', 'sq. ft', 'JOB', ''].map(toUqc), ['NOS', 'KGS', 'MTR', 'SQF', 'BAG', 'PCS', 'SQF', '', '']);
  const states = readFileSync(new URL('../src/lib/indianStates.ts', import.meta.url), 'utf8').match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.equal(states.length, 36);
  assert.deepEqual(states.filter((s) => !toStateCode(s)), []);
  assert.equal(toStateCode('Andhra Pradesh'), '37');
});
