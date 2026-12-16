// Unit quantity codes (UQC) for the GST returns. The portal takes these 45
// codes only, so whatever was typed as a unit has to be matched to one.

const UQC_CODES = new Set([
  'BAG', 'BAL', 'BDL', 'BKL', 'BOU', 'BOX', 'BTL', 'BUN', 'CAN', 'CBM', 'CCM', 'CMS', 'CTN', 'DOZ', 'DRM',
  'GGK', 'GMS', 'GRS', 'GYD', 'KGS', 'KLR', 'KME', 'LTR', 'MLT', 'MTR', 'MTS', 'NOS', 'OTH', 'PAC', 'PCS',
  'PRS', 'QTL', 'ROL', 'SET', 'SQF', 'SQM', 'SQY', 'TBS', 'TGM', 'THD', 'TON', 'TUB', 'UGS', 'UNT', 'YDS',
]);

/** Keys are lower case, letters only. */
const ALIASES: Record<string, string> = {
  bags: 'BAG', bale: 'BAL', bales: 'BAL', bundle: 'BDL', bundles: 'BDL', boxes: 'BOX',
  bottle: 'BTL', bottles: 'BTL', bunch: 'BUN', bunches: 'BUN', cans: 'CAN',
  cum: 'CBM', cubicmeter: 'CBM', cubicmetre: 'CBM', cm: 'CMS', carton: 'CTN', cartons: 'CTN',
  dozen: 'DOZ', dozens: 'DOZ', dz: 'DOZ', drum: 'DRM', drums: 'DRM',
  g: 'GMS', gm: 'GMS', gram: 'GMS', grams: 'GMS', gross: 'GRS',
  kg: 'KGS', kilo: 'KGS', kilos: 'KGS', kilogram: 'KGS', kilograms: 'KGS',
  kl: 'KLR', kilolitre: 'KLR', km: 'KME', kms: 'KME', kilometre: 'KME', kilometer: 'KME',
  l: 'LTR', lt: 'LTR', ltrs: 'LTR', litre: 'LTR', litres: 'LTR', liter: 'LTR', liters: 'LTR',
  ml: 'MLT', m: 'MTR', mtrs: 'MTR', meter: 'MTR', meters: 'MTR', metre: 'MTR', metres: 'MTR',
  mt: 'MTS', metricton: 'MTS', metrictons: 'MTS', no: 'NOS', number: 'NOS', numbers: 'NOS',
  pack: 'PAC', packs: 'PAC', packet: 'PAC', packets: 'PAC', pkt: 'PAC', pkts: 'PAC',
  pc: 'PCS', piece: 'PCS', pieces: 'PCS', pair: 'PRS', pairs: 'PRS', quintal: 'QTL', quintals: 'QTL',
  roll: 'ROL', rolls: 'ROL', sets: 'SET', sqft: 'SQF', sft: 'SQF', squarefeet: 'SQF', squarefoot: 'SQF',
  sqmt: 'SQM', sqmtr: 'SQM', sqmtrs: 'SQM', squaremeter: 'SQM', squaremetre: 'SQM',
  sqyd: 'SQY', sqyds: 'SQY', squareyard: 'SQY', squareyards: 'SQY',
  tablet: 'TBS', tablets: 'TBS', tonne: 'TON', tonnes: 'TON', tons: 'TON', tube: 'TUB', tubes: 'TUB',
  unit: 'UNT', units: 'UNT', yard: 'YDS', yards: 'YDS', yd: 'YDS',
};

/** The portal's code for a typed unit; OTH (others) when there is no match. */
export function unitToUqc(unit?: string | null): string {
  const key = (unit || '').toLowerCase().replace(/[^a-z]/g, '');
  if (UQC_CODES.has(key.toUpperCase())) return key.toUpperCase();
  return ALIASES[key] || 'OTH';
}
