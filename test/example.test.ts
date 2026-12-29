import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeSample } from '../scripts/sample.ts';
import { isValue, review } from '../src/repo.ts';

after(() => { setTimeout(() => process.exit(), 50); });
test('the sample shop gives the four decisions shown in the README', async () => {
  const dir = makeSample();
  try {
    const r = await review(dir, 'HEAD');
    assert.deepEqual(r.cards.filter(c => !isValue(c)).map(c => c.unit), ['sessionValid', 'cancelOrder', 'shippingCost', 'OrderPage']);
    assert.ok(r.cards.some(c => isValue(c) && /deleted: false/.test(c.before) && !/deleted/.test(c.now)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
