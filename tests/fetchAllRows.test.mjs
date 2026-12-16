// Run: node --test tests/fetchAllRows.test.mjs   (Node 22.18+ or 24)
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllRows } from '../src/lib/fetchAllRows.ts';

const table = (count) => Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(6, '0') }));
/** Replies like Supabase: in id order, never more than `cap` rows. */
const server = (rows, cap) => async (afterId) =>
  ({ data: rows.filter((row) => afterId === null || row.id > afterId).slice(0, cap), error: null });

test('every row arrives once, whatever the server limit', async () => {
  for (const [count, cap] of [[0, 1000], [999, 1000], [1000, 1000], [1001, 1000], [2500, 1000], [2500, 300]]) {
    const { data, error } = await fetchAllRows(server(table(count), cap));
    assert.equal(error, null);
    assert.deepEqual(data, table(count));
  }
});

test('a row saved while loading does not repeat or hide another', async () => {
  const rows = table(2500);
  const read = server(rows, 1000);
  const { data } = await fetchAllRows(async (afterId) => {
    const page = await read(afterId);
    if (afterId === null) rows.unshift({ id: '000000-new' });
    return page;
  });
  assert.deepEqual(data, table(2500));
});

test('a failed page gives an error, never part of the rows', async () => {
  const read = server(table(2500), 1000);
  const { data, error } = await fetchAllRows(async (afterId) =>
    (afterId ? { data: null, error: { message: 'offline' } } : read(afterId)));
  assert.equal(data, null);
  assert.equal(error.message, 'offline');
});
