import test from 'node:test';
import assert from 'node:assert/strict';
import { isAlwaysInterState, noteInterState, savedInterState } from '../src/lib/taxSplit.ts';

test('SEZ and export supplies are always inter-state', () => {
  assert.equal(isAlwaysInterState('SEZ'), true);
  assert.equal(isAlwaysInterState('Export'), true);
  for (const type of ['B2B', 'B2C', '', null, undefined]) assert.equal(isAlwaysInterState(type), false);
});

test('a saved document keeps the split it was issued with', () => {
  assert.equal(savedInterState({ cgst: 0, sgst: 0, igst: 180 }), true);
  assert.equal(savedInterState({ cgst: '90.00', sgst: '90.00', igst: '0.00' }), false);
  assert.equal(savedInterState({ cgst: 0, sgst: 0, igst: 0 }), undefined);
  assert.equal(savedInterState({}), undefined);
});

test('a note repeats the split of its SEZ or export invoice only', () => {
  assert.equal(noteInterState({ customer_type: 'SEZ', cgst: 0, sgst: 0, igst: 180 }), true);
  assert.equal(noteInterState({ customer_type: 'SEZ', cgst: 90, sgst: 90, igst: 0 }), false);
  assert.equal(noteInterState({ customer_type: 'B2B', cgst: 90, sgst: 90, igst: 0 }), undefined);
  assert.equal(noteInterState(null), undefined);
});
