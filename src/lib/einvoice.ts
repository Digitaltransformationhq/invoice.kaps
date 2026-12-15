// Builds the e-invoice JSON (schema 1.1, form INV-01) for a saved invoice and
// lists everything that would make the government portal reject it.
//
// Rules follow NIC's "Generate IRN" page and master codes:
//   https://einv-apisandbox.nic.in/version1.03/generate-irn.html
//   https://einvoice1.gst.gov.in/Others/MasterCodes
//
// Pure on purpose (no hooks, no supabase): the same builder can later run in an
// Edge Function that sends the JSON to the portal through a GSP.

export interface EInvoiceParty {
  name: string;
  gstin: string;
  address: string;
  city: string;
  pinCode: string;
  phone?: string;
  email?: string;
}

export interface EInvoiceLine {
  item: string;
  description?: string;
  hsn: string;
  qty: number;
  unit: string;
  rate: number;
  /** Percent. */
  discount: number;
  /** Percent. */
  gst: number;
}

export interface EInvoiceInput {
  invoiceNumber: string;
  /** yyyy-mm-dd */
  invoiceDate: string;
  status: string;
  customerType: string;
  /** State name as saved on the invoice; blank means the buyer's own state. */
  placeOfSupply: string;
  reverseCharge: boolean;
  /** Tax and total exactly as saved, to catch an invoice that disagrees with itself. */
  cgst: number;
  sgst: number;
  igst: number;
  totalAmount: number;
  seller: EInvoiceParty;
  buyer: EInvoiceParty;
  lines: EInvoiceLine[];
  /** yyyy-mm-dd; passed in so the result does not depend on the clock. */
  today: string;
}

export interface EInvoiceResult {
  /** Null whenever there are errors. */
  payload: Record<string, any> | null;
  /** The portal would reject the invoice. */
  errors: string[];
  /** Worth checking, but the portal may still accept it. */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Master codes
// ---------------------------------------------------------------------------

const UQC_CODES = new Set([
  'BAG', 'BAL', 'BDL', 'BKL', 'BOU', 'BOX', 'BTL', 'BUN', 'CAN', 'CBM', 'CCM', 'CMS', 'CTN', 'DOZ', 'DRM',
  'GGK', 'GMS', 'GRS', 'GYD', 'KGS', 'KLR', 'KME', 'LTR', 'MLT', 'MTR', 'MTS', 'NOS', 'OTH', 'PAC', 'PCS',
  'PRS', 'QTL', 'ROL', 'SET', 'SQF', 'SQM', 'SQY', 'TBS', 'TGM', 'THD', 'TON', 'TUB', 'UGS', 'UNT', 'YDS',
]);

/** What people type for a unit -> the portal's code. Keys are lower case, letters only. */
const UNIT_ALIASES: Record<string, string> = {
  bags: 'BAG', bale: 'BAL', bales: 'BAL', bundle: 'BDL', bundles: 'BDL', boxes: 'BOX',
  bottle: 'BTL', bottles: 'BTL', bunch: 'BUN', bunches: 'BUN', cans: 'CAN',
  cum: 'CBM', cubicmeter: 'CBM', cubicmeters: 'CBM', cubicmetre: 'CBM', cubicmetres: 'CBM',
  cm: 'CMS', centimeter: 'CMS', centimeters: 'CMS', carton: 'CTN', cartons: 'CTN',
  dozen: 'DOZ', dozens: 'DOZ', dz: 'DOZ', drum: 'DRM', drums: 'DRM',
  g: 'GMS', gm: 'GMS', gram: 'GMS', grams: 'GMS', gross: 'GRS',
  kg: 'KGS', kilo: 'KGS', kilos: 'KGS', kilogram: 'KGS', kilograms: 'KGS',
  kl: 'KLR', kilolitre: 'KLR', km: 'KME', kms: 'KME', kilometre: 'KME', kilometer: 'KME',
  l: 'LTR', lt: 'LTR', ltrs: 'LTR', litre: 'LTR', litres: 'LTR', liter: 'LTR', liters: 'LTR',
  ml: 'MLT', millilitre: 'MLT', m: 'MTR', mtrs: 'MTR', meter: 'MTR', meters: 'MTR', metre: 'MTR', metres: 'MTR',
  mt: 'MTS', metricton: 'MTS', metrictons: 'MTS', no: 'NOS', number: 'NOS', numbers: 'NOS',
  pack: 'PAC', packs: 'PAC', packet: 'PAC', packets: 'PAC', pkt: 'PAC', pkts: 'PAC',
  pc: 'PCS', piece: 'PCS', pieces: 'PCS', pair: 'PRS', pairs: 'PRS', quintal: 'QTL', quintals: 'QTL', qtls: 'QTL',
  roll: 'ROL', rolls: 'ROL', sets: 'SET',
  sqft: 'SQF', sft: 'SQF', squarefeet: 'SQF', squarefoot: 'SQF',
  sqmt: 'SQM', sqmtr: 'SQM', sqmtrs: 'SQM', squaremeter: 'SQM', squaremeters: 'SQM', squaremetre: 'SQM',
  sqyd: 'SQY', sqyds: 'SQY', squareyard: 'SQY', squareyards: 'SQY',
  tablet: 'TBS', tablets: 'TBS', tonne: 'TON', tonnes: 'TON', tons: 'TON', tube: 'TUB', tubes: 'TUB',
  unit: 'UNT', units: 'UNT', yard: 'YDS', yards: 'YDS', yd: 'YDS', others: 'OTH', other: 'OTH',
};

/** The portal's unit code for a typed unit, or '' when there is no match. */
export function toUqc(unit: string): string {
  const key = (unit || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!key) return '';
  if (UQC_CODES.has(key.toUpperCase())) return key.toUpperCase();
  return UNIT_ALIASES[key] || '';
}

/** Current state codes only: the portal no longer takes 25 or 28. */
const STATE_CODES: Record<string, string> = {
  jammuandkashmir: '01', himachalpradesh: '02', punjab: '03', chandigarh: '04', uttarakhand: '05', haryana: '06',
  delhi: '07', rajasthan: '08', uttarpradesh: '09', bihar: '10', sikkim: '11', arunachalpradesh: '12', nagaland: '13',
  manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17', assam: '18', westbengal: '19', jharkhand: '20',
  odisha: '21', orissa: '21', chhattisgarh: '22', madhyapradesh: '23', gujarat: '24',
  damananddiu: '26', dadraandnagarhaveli: '26', dadraandnagarhavelianddamananddiu: '26',
  maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', tamilnadu: '33',
  puducherry: '34', pondicherry: '34', andamanandnicobarislands: '35', andamanandnicobar: '35',
  telangana: '36', andhrapradesh: '37', ladakh: '38', otherterritory: '97',
};

export function toStateCode(state: string): string {
  return STATE_CODES[(state || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')] || '';
}

/** First three digits of the PIN codes the portal expects in each state. */
const PIN_RANGES: Record<string, Array<[number, number]>> = {
  '01': [[180, 194]], '02': [[171, 177]], '03': [[140, 160]], '04': [[160, 160]], '05': [[244, 263]],
  '06': [[121, 136]], '07': [[110, 110]], '08': [[301, 345]], '09': [[201, 285]], '10': [[800, 855]],
  '11': [[737, 737]], '12': [[790, 792]], '13': [[797, 798]], '14': [[795, 795]], '15': [[796, 796]],
  '16': [[799, 799]], '17': [[793, 794]], '18': [[781, 788]], '19': [[700, 743]], '20': [[813, 835]],
  '21': [[751, 770]], '22': [[490, 497]], '23': [[450, 488]], '24': [[360, 396]], '26': [[396, 396], [362, 362]],
  '27': [[400, 445]], '29': [[560, 591]], '30': [[403, 403]], '31': [[682, 682]], '32': [[670, 695]],
  '33': [[600, 643]], '34': [[533, 533], [605, 605], [607, 607], [609, 609]], '35': [[744, 744]],
  '36': [[500, 509]], '37': [[500, 535]], '38': [[194, 194]],
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};
const money = (value: number) => round(value, 2);

/** Text the schema accepts: no double quotes or backslashes, single spaces, capped. */
const text = (value: string | undefined, max: number) =>
  (value || '').replace(/["\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();

const cleanGstin = (value: string) => (value || '').toUpperCase().replace(/\s/g, '');

const GSTIN_SHAPE = /^[0-9]{2}[0-9A-Z]{13}$/;
const GSTIN_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** True when the last character is the right check digit for the other fourteen. */
export function hasValidGstinChecksum(gstin: string): boolean {
  if (!GSTIN_SHAPE.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = GSTIN_DIGITS.indexOf(gstin[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_DIGITS[(36 - (sum % 36)) % 36] === gstin[14];
}

/** yyyy-mm-dd -> dd/mm/yyyy */
const portalDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

const daysBetween = (fromIso: string, toIso: string) =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000);

function partyFields(party: EInvoiceParty) {
  const address = text(party.address, 1000);
  // Addr1 holds 100 characters; break a longer address at a word.
  let addr1 = address;
  let addr2 = '';
  if (address.length > 100) {
    const cut = address.lastIndexOf(' ', 100);
    const at = cut > 40 ? cut : 100;
    addr1 = address.slice(0, at).trim();
    addr2 = address.slice(at).trim().slice(0, 100).trim();
  }
  let phone = (party.phone || '').replace(/\D/g, '');
  if (phone.length > 10 && phone.startsWith('91')) phone = phone.slice(2);
  if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  const email = (party.email || '').trim();

  return {
    LglNm: text(party.name, 100),
    Addr1: addr1,
    ...(addr2.length >= 3 ? { Addr2: addr2 } : {}),
    Loc: text(party.city, 50),
    ...(/^\d{6,12}$/.test(phone) ? { Ph: phone } : {}),
    ...(/^[a-zA-Z0-9+_.-]+@[a-zA-Z0-9.-]+$/.test(email) && email.length >= 6 && email.length <= 100 ? { Em: email } : {}),
  };
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export function buildEInvoice(input: EInvoiceInput): EInvoiceResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { seller, buyer } = input;

  const isExport = input.customerType === 'Export';
  const isSez = input.customerType === 'SEZ';
  const sellerGstin = cleanGstin(seller.gstin);
  const buyerGstin = isExport ? 'URP' : cleanGstin(buyer.gstin);

  // --- Is this document covered at all? -------------------------------------
  if (input.status === 'draft') errors.push('This invoice is still a draft. Create the invoice first.');
  if (input.status === 'cancelled') errors.push('This invoice is cancelled.');
  if (input.customerType === 'B2C' || (!isExport && !buyerGstin)) {
    return {
      payload: null,
      warnings,
      errors: [
        ...errors,
        input.customerType === 'B2C'
          ? 'E-invoices are not made for B2C sales. If this customer is registered, change their type to B2B and save the invoice again.'
          : 'The customer has no GSTIN. Add it to the customer, or leave this invoice out: sales to unregistered buyers do not need an e-invoice.',
      ],
    };
  }

  // --- Document -------------------------------------------------------------
  const number = input.invoiceNumber.trim();
  if (!/^[a-zA-Z1-9][a-zA-Z0-9/-]{0,15}$/.test(number)) {
    errors.push(`Invoice number "${number}" is not accepted. Use up to 16 letters, digits, "/" or "-", and do not start with 0, "/" or "-".`);
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(input.invoiceDate)) {
    errors.push('The invoice has no valid date.');
  } else {
    const age = daysBetween(input.invoiceDate, input.today);
    if (input.invoiceDate.slice(0, 10) < '2025-04-01') errors.push('The portal only accepts invoices dated 1 April 2025 or later.');
    else if (age < 0) errors.push('The invoice date is in the future.');
    else if (age > 30) warnings.push(`This invoice is ${age} days old. If your turnover is ₹10 crore or more, the portal rejects invoices older than 30 days.`);
  }

  // --- Parties -------------------------------------------------------------
  const checkParty = (party: EInvoiceParty, who: string, where: string, stateCode: string) => {
    const fields = partyFields(party);
    if (fields.LglNm.length < 3) errors.push(`${who} name needs at least 3 characters (${where}).`);
    if (!fields.Addr1) errors.push(`${who} address is missing (${where}).`);
    if (fields.Loc.length < 3) errors.push(`${who} city needs at least 3 characters (${where}).`);
    return { fields, pin: stateCode ? checkPin(party.pinCode, who, where, stateCode) : 0 };
  };
  const checkPin = (pinCode: string, who: string, where: string, stateCode: string) => {
    const pin = (pinCode || '').replace(/\s/g, '');
    if (!/^[1-9]\d{5}$/.test(pin)) {
      errors.push(`${who} PIN code is ${pin ? 'not a valid 6-digit PIN' : 'missing'} (${where}).`);
      return 0;
    }
    const prefix = Number(pin.slice(0, 3));
    const ranges = PIN_RANGES[stateCode];
    if (ranges && !ranges.some(([from, to]) => prefix >= from && prefix <= to)) {
      warnings.push(`${who} PIN code ${pin} does not look like it belongs to the state in their GSTIN. The portal may reject it.`);
    }
    return Number(pin);
  };
  const checkGstin = (gstin: string, who: string, where: string) => {
    if (!GSTIN_SHAPE.test(gstin)) {
      errors.push(`${who} GSTIN is ${gstin ? 'not 15 valid characters' : 'missing'} (${where}).`);
      return '';
    }
    if (!hasValidGstinChecksum(gstin)) warnings.push(`${who} GSTIN ${gstin} looks mistyped: its last character does not match the rest.`);
    return gstin.slice(0, 2);
  };

  const sellerWhere = 'Settings → Company';
  const buyerWhere = 'Customers';
  const sellerState = checkGstin(sellerGstin, 'Your', sellerWhere);
  const buyerState = isExport ? '96' : checkGstin(buyerGstin, 'Customer', buyerWhere);
  if (sellerGstin && sellerGstin === buyerGstin) errors.push('Your GSTIN and the customer GSTIN are the same.');

  const sellerParty = checkParty(seller, 'Your', sellerWhere, sellerState);
  const buyerParty = checkParty(buyer, 'Customer', buyerWhere, isExport ? '' : buyerState);

  let pos = isExport ? '96' : buyerState;
  if (!isExport && input.placeOfSupply.trim()) {
    pos = toStateCode(input.placeOfSupply);
    if (!pos) errors.push(`Place of supply "${input.placeOfSupply}" is not a state name the portal knows.`);
  }

  // --- Tax type ------------------------------------------------------------
  const interState = isExport || isSez || (Boolean(sellerState) && Boolean(pos) && sellerState !== pos);
  const savedLocalTax = input.cgst + input.sgst;
  const savedTax = savedLocalTax + input.igst;
  if (interState && savedLocalTax > 0.005) {
    errors.push(
      isExport || isSez
        ? `${isExport ? 'Export' : 'SEZ'} invoices must charge IGST, but this one was saved with CGST and SGST.`
        : 'This is an inter-state sale, but the invoice was saved with CGST and SGST. Check your state, the customer GSTIN and the place of supply, then save it again.',
    );
  }
  if (!interState && sellerState && pos && input.igst > 0.005) {
    errors.push('This is a sale within your state, but the invoice was saved with IGST. Check your state, the customer GSTIN and the place of supply, then save it again.');
  }
  if (isExport && input.reverseCharge) errors.push('Reverse charge cannot be used on an export invoice.');

  let supplyType = 'B2B';
  if (isSez) supplyType = savedTax > 0.005 ? 'SEZWP' : 'SEZWOP';
  if (isExport) supplyType = savedTax > 0.005 ? 'EXPWP' : 'EXPWOP';
  if (supplyType === 'B2B' && savedTax <= 0.005) {
    warnings.push('No GST is charged on this invoice. Fully exempt or nil-rated sales go on a bill of supply and do not need an e-invoice.');
  }

  // --- Items ---------------------------------------------------------------
  if (input.lines.length === 0) errors.push('The invoice has no items.');
  if (input.lines.length > 1000) errors.push('The portal accepts at most 1000 items on one invoice.');

  const items = input.lines.map((line, index) => {
    const label = `Item ${index + 1} (${text(line.item, 40) || 'no name'})`;
    const hsn = (line.hsn || '').replace(/\s/g, '');
    // Chapter 99 is the SAC list, so the code itself says goods or service.
    const isService = hsn.startsWith('99');
    if (!/^(?!0+$)(\d{4}|\d{6}|\d{8})$/.test(hsn)) {
      errors.push(`${label}: HSN/SAC code ${hsn ? `"${hsn}" must be 4, 6 or 8 digits` : 'is missing'}.`);
    }
    if (line.rate < 0 || line.qty < 0) errors.push(`${label}: quantity and rate cannot be negative.`);
    if (!isService && !(line.qty > 0)) errors.push(`${label}: quantity must be more than zero.`);
    if (line.discount < 0 || line.discount > 100) errors.push(`${label}: discount must be between 0% and 100%.`);

    const unit = toUqc(line.unit);
    if (!isService && !unit) {
      warnings.push(`${label}: unit "${line.unit || 'blank'}" has no official code, so it is sent as OTH (others).`);
    }

    const description = text([line.item, line.description].filter(Boolean).join(' - '), 300);
    const total = money(line.qty * line.rate);
    const discount = money((total * line.discount) / 100);
    const assessable = money(total - discount);
    const igst = interState ? money((assessable * line.gst) / 100) : 0;
    const half = interState ? 0 : money((assessable * line.gst) / 200);

    return {
      SlNo: String(index + 1),
      ...(description.length >= 3 ? { PrdDesc: description } : {}),
      IsServc: isService ? 'Y' : 'N',
      HsnCd: hsn,
      Qty: round(line.qty, 3),
      ...(unit || !isService ? { Unit: unit || 'OTH' } : {}),
      UnitPrice: round(line.rate, 3),
      TotAmt: total,
      Discount: discount,
      AssAmt: assessable,
      GstRt: line.gst,
      IgstAmt: igst,
      CgstAmt: half,
      SgstAmt: half,
      TotItemVal: money(assessable + igst + half * 2),
    };
  });

  // --- Totals --------------------------------------------------------------
  const sum = (key: 'AssAmt' | 'IgstAmt' | 'CgstAmt' | 'SgstAmt' | 'TotItemVal') =>
    money(items.reduce((total, item) => total + item[key], 0));
  const itemsTotal = sum('TotItemVal');
  const roundOff = money(input.totalAmount - itemsTotal);
  // The app rounds down by under a rupee; anything larger means the saved total
  // and the saved lines disagree, and passing it off as round-off would hide it.
  if (Math.abs(roundOff) > 2) {
    errors.push(`The saved total ₹${money(input.totalAmount)} does not match its items (₹${itemsTotal}). Open the invoice, check it and save it again.`);
  }

  if (errors.length > 0) return { payload: null, errors, warnings };

  return {
    errors,
    warnings,
    payload: {
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: supplyType, RegRev: input.reverseCharge ? 'Y' : 'N', IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: number, Dt: portalDate(input.invoiceDate) },
      SellerDtls: { Gstin: sellerGstin, ...sellerParty.fields, Pin: sellerParty.pin, Stcd: sellerState },
      BuyerDtls: {
        Gstin: buyerGstin,
        ...buyerParty.fields,
        Pos: pos,
        Pin: isExport ? 999999 : buyerParty.pin,
        Stcd: buyerState,
      },
      ItemList: items,
      ValDtls: {
        AssVal: sum('AssAmt'),
        CgstVal: sum('CgstAmt'),
        SgstVal: sum('SgstAmt'),
        IgstVal: sum('IgstAmt'),
        RndOffAmt: roundOff,
        TotInvVal: money(input.totalAmount),
      },
    },
  };
}
