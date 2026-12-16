// Turns saved invoices into GSTR-1 figures.
//
// Pure on purpose (no hooks, no supabase), so the numbers can be tested alone.
// Amounts are added up in paise: a return must match its invoices exactly, and
// adding rupees as decimals drifts.
//
// The JSON follows the shape GSTN's own Offline Tool 3.2.4 writes (schema 4.1).
// Rules used, checked December 2026:
//   B2C Large is over Rs 1 lakh from August 2024, Rs 2.5 lakh before:
//     https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm
//   HSN table split into B2B and B2C from May 2025, 4 digits or more:
//     https://tutorial.gst.gov.in/downloads/news/updated_advisory_hsn_table12_25042025.pdf

import { getGstinStateCode, getGstinStateName, getStateCodeByName } from './gstin.ts';
import { unitToUqc } from './uqc.ts';

const HSN_CODE = /^(\d{4}|\d{6}|\d{8})$/;

const toPaise = (value: unknown) => Math.round((Number(value) || 0) * 100);

export interface SavedInvoiceItem {
  item_name?: string | null;
  hsn?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  gst_rate?: number | string | null;
  taxable_amount?: number | string | null;
  tax_amount?: number | string | null;
}

interface SavedCustomer {
  gstin?: string | null;
  state?: string | null;
}

export interface SavedInvoice {
  status?: string | null;
  customer_type?: string | null;
  place_of_supply?: string | null;
  reverse_charge?: boolean | null;
  customers?: SavedCustomer | SavedCustomer[] | null;
  invoice_number: string;
  /** yyyy-mm-dd */
  invoice_date: string;
  subtotal?: number | string | null;
  total_tax?: number | string | null;
  cgst?: number | string | null;
  sgst?: number | string | null;
  igst?: number | string | null;
  total_amount?: number | string | null;
  invoice_items?: SavedInvoiceItem[] | null;
}

export interface RateRow {
  /** Percent, exactly as on the invoice lines. */
  rate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface RateSplit {
  rows: RateRow[];
  /** The lines do not add up to the saved invoice, beyond paise rounding. */
  mismatch: boolean;
}

/**
 * One row per GST rate on the invoice; the return never takes a blended rate.
 *
 * Lines are saved rounded to the paisa but the invoice totals are rounded only
 * once, so the two can differ by a few paise. That difference goes to the
 * largest row, which makes the rows add up to the invoice the customer holds.
 */
export function splitByRate(invoice: SavedInvoice): RateSplit {
  const items = invoice.invoice_items || [];
  const interState = toPaise(invoice.igst) > 0;

  const groups = new Map<number, { taxable: number; tax: number }>();
  for (const item of items) {
    const rate = Number(item.gst_rate || 0);
    const group = groups.get(rate) || { taxable: 0, tax: 0 };
    group.taxable += toPaise(item.taxable_amount);
    group.tax += toPaise(item.tax_amount);
    groups.set(rate, group);
  }
  if (groups.size === 0) return { rows: [], mismatch: true };

  const rows = [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, { taxable, tax }]) => ({
      rate,
      taxable,
      cgst: interState ? 0 : Math.round(tax / 2),
      sgst: interState ? 0 : Math.round(tax / 2),
      igst: interState ? tax : 0,
    }));

  // Half a paisa per line, plus half a paisa for each row's CGST/SGST halving.
  const tolerance = items.length + rows.length + 1;
  let mismatch = false;

  const settle = (key: 'taxable' | 'cgst' | 'sgst' | 'igst', saved: unknown) => {
    const difference = toPaise(saved) - rows.reduce((sum, row) => sum + row[key], 0);
    if (difference === 0) return;
    if (Math.abs(difference) > tolerance) {
      mismatch = true;
      return;
    }
    const candidates = key === 'taxable' ? rows : rows.filter((row) => row.rate > 0);
    if (candidates.length === 0) {
      mismatch = true;
      return;
    }
    candidates.reduce((big, row) => (row.taxable > big.taxable ? row : big))[key] += difference;
  };
  settle('taxable', invoice.subtotal);
  settle('cgst', invoice.cgst);
  settle('sgst', invoice.sgst);
  settle('igst', invoice.igst);

  return {
    mismatch,
    rows: rows.map((row) => ({
      rate: row.rate,
      taxableValue: row.taxable / 100,
      cgst: row.cgst / 100,
      sgst: row.sgst / 100,
      igst: row.igst / 100,
    })),
  };
}

// ---------------------------------------------------------------------------
// The whole return
// ---------------------------------------------------------------------------

export interface B2BRow extends RateRow {
  gstin: string;
  invoiceNo: string;
  /** yyyy-mm-dd */
  invoiceDate: string;
  invoiceValue: number;
}

export interface B2CLRow extends RateRow {
  invoiceNo: string;
  /** yyyy-mm-dd */
  invoiceDate: string;
  state: string;
  invoiceValue: number;
}

export interface B2CSRow extends RateRow {
  interState: boolean;
  state: string;
  pos: string;
}

export interface HSNRow extends RateRow {
  buyers: 'B2B' | 'B2C';
  hsnCode: string;
  description: string;
  uqc: string;
  totalQuantity: number;
}

export interface Gstr1Input {
  sellerGstin: string;
  /** yyyy-mm-dd */
  from: string;
  to: string;
  invoices: SavedInvoice[];
  /** Issued credit and debit notes in the period; null when it could not be checked. */
  noteCount: number | null;
}

export interface Gstr1Result {
  b2b: B2BRow[];
  b2cl: B2CLRow[];
  b2cs: B2CSRow[];
  hsn: HSNRow[];
  summary: {
    totalInvoices: number;
    totalTaxableValue: number;
    totalCGST: number;
    totalSGST: number;
    totalIGST: number;
    totalTax: number;
    totalInvoiceValue: number;
  };
  /** Must be put right first; there is no JSON while any remain. */
  errors: string[];
  /** Real parts of the return that the JSON does not carry. */
  addOnPortal: string[];
  /** The GST portal's upload file, or null. */
  payload: Record<string, unknown> | null;
}

/** Rates the offline tool accepts. */
const PORTAL_RATES = new Set([0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40]);

/** Documents that belong in the return: issued, and dated inside the period. */
export function issuedInPeriod<T extends { status?: string | null }>(
  documents: T[], dateOf: (document: T) => string, from: string, to: string,
): T[] {
  return documents.filter((document) => {
    const date = (dateOf(document) || '').slice(0, 10);
    return document.status !== 'draft' && document.status !== 'cancelled' && date >= from && date <= to;
  });
}

/**
 * The return period (MMYYYY) for a date range, or '' when the range is not one
 * whole month or one whole quarter: a return cannot cover anything else. A
 * quarterly return is named after its last month.
 */
export function returnPeriod(from: string, to: string): string {
  const [fromYear, fromMonth, fromDay] = from.split('-').map(Number);
  const [toYear, toMonth, toDay] = to.split('-').map(Number);
  if (!fromYear || !toYear || fromDay !== 1 || fromYear !== toYear) return '';
  if (toDay !== new Date(toYear, toMonth, 0).getDate()) return '';
  const oneMonth = fromMonth === toMonth;
  const oneQuarter = toMonth - fromMonth === 2 && toMonth % 3 === 0;
  return oneMonth || oneQuarter ? `${String(toMonth).padStart(2, '0')}${toYear}` : '';
}

/** Two-digit code the portal uses today; it merged 25 into 26 and 28 into 37. */
function currentStateCode(code: string): string {
  if (code === '25') return '26';
  return code === '28' ? '37' : code;
}

const stateCode = (name?: string | null) =>
  currentStateCode(getStateCodeByName((name || '').replace(/&/g, ' and ')));

const cleanGstin = (gstin?: string | null) => (gstin || '').toUpperCase().replace(/\s/g, '');
const isGstin = (gstin: string) => /^[0-9]{2}[0-9A-Z]{13}$/.test(gstin) && getGstinStateCode(gstin) !== '';

const portalDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('-');

const addRupees = (a: number, b: number) => (toPaise(a) + toPaise(b)) / 100;

function addTo(target: RateRow, row: RateRow) {
  target.taxableValue = addRupees(target.taxableValue, row.taxableValue);
  target.cgst = addRupees(target.cgst, row.cgst);
  target.sgst = addRupees(target.sgst, row.sgst);
  target.igst = addRupees(target.igst, row.igst);
}

const taxAmounts = (row: RateRow, interState: boolean) =>
  interState ? { iamt: row.igst, csamt: 0 } : { camt: row.cgst, samt: row.sgst, csamt: 0 };

/** One rate of an invoice. The offline tool numbers the lines by rate: 18% is 1801. */
const rateLine = (row: RateRow, interState: boolean) => ({
  num: Math.round(row.rate * 100) + 1,
  itm_det: { txval: row.taxableValue, rt: row.rate, ...taxAmounts(row, interState) },
});

export function buildGstr1(input: Gstr1Input): Gstr1Result {
  const { from, to } = input;
  const invoices = issuedInPeriod(input.invoices, (invoice) => invoice.invoice_date, from, to)
    .sort((a, b) => a.invoice_date.localeCompare(b.invoice_date)
      || a.invoice_number.localeCompare(b.invoice_number, 'en', { numeric: true }));

  const errors: string[] = [];
  const addOnPortal: string[] = [];
  const b2b: B2BRow[] = [];
  const b2cl: B2CLRow[] = [];
  const b2csByKey = new Map<string, B2CSRow>();
  const hsnByKey = new Map<string, HSNRow>();
  const b2bJson = new Map<string, Record<string, unknown>[]>();
  const b2clJson = new Map<string, Record<string, unknown>[]>();

  const period = returnPeriod(from, to);
  if (!period) {
    errors.push('Choose one full month (or one full quarter if you file quarterly). A GST return cannot cover other dates.');
  } else if (from < '2025-05-01') {
    errors.push('The JSON is available for periods from May 2025, when the HSN table changed. For older periods use the CSV files.');
  }

  const sellerGstin = cleanGstin(input.sellerGstin);
  const sellerState = isGstin(sellerGstin) ? currentStateCode(getGstinStateCode(sellerGstin)) : '';
  if (!sellerState) errors.push('Your company GSTIN is missing or not valid. Correct it in Settings.');

  const totals = { taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, value: 0 };
  const exports: string[] = [];
  let zeroRatedB2c = 0;
  let b2cWithoutHsn = 0;

  for (const invoice of invoices) {
    const number = invoice.invoice_number;
    const customer = Array.isArray(invoice.customers) ? invoice.customers[0] : invoice.customers;
    const buyerGstin = cleanGstin(customer?.gstin);
    const isExport = invoice.customer_type === 'Export';
    const isSez = invoice.customer_type === 'SEZ';
    const chargesIgst = toPaise(invoice.igst) > 0;
    const chargesLocal = toPaise(invoice.cgst) + toPaise(invoice.sgst) > 0;
    const invoiceValue = toPaise(invoice.total_amount) / 100;
    const buyers = buyerGstin && !isExport ? 'B2B' : 'B2C';

    totals.taxable += toPaise(invoice.subtotal);
    totals.cgst += toPaise(invoice.cgst);
    totals.sgst += toPaise(invoice.sgst);
    totals.igst += toPaise(invoice.igst);
    totals.tax += toPaise(invoice.total_tax);
    totals.value += toPaise(invoice.total_amount);

    const { rows, mismatch } = splitByRate(invoice);
    if (mismatch) errors.push(`Invoice ${number}: its items do not add up to its total. Open it and save it again.`);
    for (const { rate } of rows) {
      if (!PORTAL_RATES.has(rate)) errors.push(`Invoice ${number}: ${rate}% is not a GST rate the portal accepts.`);
    }
    if (!/^[A-Za-z0-9/-]{1,16}$/.test(number)) {
      errors.push(`Invoice ${number}: the portal allows up to 16 letters, digits, - and / in an invoice number.`);
    }

    // HSN table: every issued invoice, B2B and B2C apart.
    for (const item of invoice.invoice_items || []) {
      const hsnCode = (item.hsn || '').replace(/\s/g, '');
      if (!HSN_CODE.test(hsnCode)) {
        if (buyers === 'B2B') {
          errors.push(`Invoice ${number}: "${item.item_name || 'item'}" needs an HSN/SAC code of 4, 6 or 8 digits.`);
        } else {
          b2cWithoutHsn += 1;
        }
      }
      const isService = hsnCode.startsWith('99');
      const tax = toPaise(item.tax_amount);
      const line: HSNRow = {
        buyers,
        hsnCode: hsnCode || '—',
        description: item.item_name || '',
        uqc: isService ? 'NA' : unitToUqc(item.unit),
        totalQuantity: isService ? 0 : Number(item.quantity || 0),
        rate: Number(item.gst_rate || 0),
        taxableValue: toPaise(item.taxable_amount) / 100,
        cgst: chargesIgst ? 0 : Math.round(tax / 2) / 100,
        sgst: chargesIgst ? 0 : Math.round(tax / 2) / 100,
        igst: chargesIgst ? tax / 100 : 0,
      };
      const key = [buyers, line.hsnCode, line.uqc, line.rate].join('|');
      const existing = hsnByKey.get(key);
      if (existing) {
        existing.totalQuantity = Math.round((existing.totalQuantity + line.totalQuantity) * 1000) / 1000;
        addTo(existing, line);
      } else {
        hsnByKey.set(key, line);
      }
    }

    if (isExport) {
      exports.push(number);
      continue;
    }

    // Place of supply: what the invoice says, else where the buyer is.
    const pos = stateCode(invoice.place_of_supply)
      || stateCode(customer?.state)
      || currentStateCode(getGstinStateCode(buyerGstin));
    const state = invoice.place_of_supply || customer?.state || getGstinStateName(buyerGstin);
    // No tax charged means no split to read, so the states decide.
    const interState = isSez || chargesIgst || (!chargesLocal && pos !== sellerState);
    if (!pos) {
      errors.push(`Invoice ${number}: no place of supply. Choose the state on the invoice.`);
    } else if (sellerState && (interState ? chargesLocal || (!isSez && pos === sellerState) : pos !== sellerState)) {
      errors.push(`Invoice ${number}: it charges ${chargesIgst ? 'IGST' : 'CGST and SGST'}, which does not match its place of supply.`);
    }
    const header = { inum: number, idt: portalDate(invoice.invoice_date), val: invoiceValue };

    if (buyerGstin) {
      if (!isGstin(buyerGstin)) errors.push(`Invoice ${number}: the customer's GSTIN ${buyerGstin} is not valid.`);
      for (const row of rows) {
        b2b.push({ ...row, gstin: buyerGstin, invoiceNo: number, invoiceDate: invoice.invoice_date, invoiceValue });
      }
      b2bJson.set(buyerGstin, [...(b2bJson.get(buyerGstin) || []), {
        ...header,
        pos,
        rchrg: invoice.reverse_charge ? 'Y' : 'N',
        inv_typ: isSez ? (chargesIgst ? 'SEWP' : 'SEWOP') : 'R',
        itms: rows.map((row) => rateLine(row, interState)),
      }]);
      continue;
    }
    if (isSez) errors.push(`Invoice ${number}: a sale to an SEZ needs the customer's GSTIN.`);

    // Buyers without a GSTIN. Their 0% sales go in table 8, which asks whether
    // they are nil-rated, exempt or non-GST; the app does not record that.
    const taxed = rows.filter((row) => row.rate > 0);
    zeroRatedB2c += rows.filter((row) => row.rate === 0).reduce((sum, row) => sum + toPaise(row.taxableValue), 0);
    if (taxed.length === 0) continue;

    const largeLimit = invoice.invoice_date >= '2024-08-01' ? 100000 : 250000;
    if (interState && invoiceValue > largeLimit) {
      for (const row of taxed) {
        b2cl.push({ ...row, invoiceNo: number, invoiceDate: invoice.invoice_date, state, invoiceValue });
      }
      b2clJson.set(pos, [...(b2clJson.get(pos) || []), { ...header, itms: taxed.map((row) => rateLine(row, true)) }]);
      continue;
    }
    for (const row of taxed) {
      const key = [interState, pos, row.rate].join('|');
      const existing = b2csByKey.get(key);
      if (existing) addTo(existing, row);
      else b2csByKey.set(key, { ...row, interState, state, pos });
    }
  }

  const b2cs = [...b2csByKey.values()].sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate);
  const hsn = [...hsnByKey.values()]
    .sort((a, b) => a.buyers.localeCompare(b.buyers) || b.taxableValue - a.taxableValue);

  if (input.noteCount === null) {
    addOnPortal.push('Credit and debit notes: could not be checked. Add any issued in this period.');
  } else if (input.noteCount > 0) {
    addOnPortal.push(`Credit and debit notes: ${input.noteCount} issued in this period. They are not in any figure on this page.`);
  }
  if (exports.length > 0) addOnPortal.push(`Export invoices (table 6A): ${exports.join(', ')}.`);
  if (zeroRatedB2c > 0) {
    addOnPortal.push(`0% sales to customers without a GSTIN (table 8): ₹${(zeroRatedB2c / 100).toLocaleString('en-IN')}.`);
  }
  if (b2cWithoutHsn > 0) {
    addOnPortal.push(`HSN summary: ${b2cWithoutHsn} B2C item line(s) have no 4, 6 or 8 digit HSN code and are left out.`);
  }
  if (invoices.length > 0) {
    addOnPortal.push('Documents issued (table 13): your first and last invoice numbers, and how many were cancelled.');
  }

  const hsnJson = (buyers: HSNRow['buyers']) => hsn
    .filter((row) => row.buyers === buyers && HSN_CODE.test(row.hsnCode))
    .map((row, index) => ({
      num: index + 1,
      hsn_sc: row.hsnCode,
      uqc: row.uqc,
      qty: Math.round(row.totalQuantity * 100) / 100,
      rt: row.rate,
      txval: row.taxableValue,
      iamt: row.igst,
      camt: row.cgst,
      samt: row.sgst,
      csamt: 0,
    }));

  let payload: Record<string, unknown> | null = null;
  if (errors.length === 0 && invoices.length > 0) {
    const hsnB2b = hsnJson('B2B');
    const hsnB2c = hsnJson('B2C');
    payload = {
      gstin: sellerGstin,
      fp: period,
      version: 'GST3.2.4',
      hash: 'hash',
      ...(b2bJson.size > 0 && { b2b: [...b2bJson].map(([ctin, inv]) => ({ ctin, inv })) }),
      ...(b2clJson.size > 0 && { b2cl: [...b2clJson].map(([pos, inv]) => ({ pos, inv })) }),
      ...(b2cs.length > 0 && {
        b2cs: b2cs.map((row) => ({
          sply_ty: row.interState ? 'INTER' : 'INTRA',
          typ: 'OE',
          pos: row.pos,
          rt: row.rate,
          txval: row.taxableValue,
          ...taxAmounts(row, row.interState),
        })),
      }),
      ...(hsnB2b.length + hsnB2c.length > 0 && {
        hsn: {
          ...(hsnB2b.length > 0 && { hsn_b2b: hsnB2b }),
          ...(hsnB2c.length > 0 && { hsn_b2c: hsnB2c }),
        },
      }),
    };
  }

  return {
    b2b,
    b2cl,
    b2cs,
    hsn,
    summary: {
      totalInvoices: invoices.length,
      totalTaxableValue: totals.taxable / 100,
      totalCGST: totals.cgst / 100,
      totalSGST: totals.sgst / 100,
      totalIGST: totals.igst / 100,
      totalTax: totals.tax / 100,
      totalInvoiceValue: totals.value / 100,
    },
    errors: [...new Set(errors)],
    addOnPortal,
    payload,
  };
}
