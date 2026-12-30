const test = require('node:test');
const assert = require('node:assert');

test('wholeDays: a typed number of days, more than 0', async () => {
  const { wholeDays } = await import('./public/js/format.js');
  for (const [typed, days] of [['', ''], ['0', ''], ['007', '7'], ['7', '7'], ['7,5', '7'], ['abc', ''], ['1234', '123']]) assert.equal(wholeDays(typed), days, typed);
});

test('periodStart: the first of the last n days, today included', async () => {
  const { periodStart } = await import('./public/js/format.js');
  const now = new Date(2026, 11, 27, 23, 59);
  assert.equal(periodStart(1, now), '2026-12-27');
  assert.equal(periodStart(7, now), '2026-12-21');
  assert.equal(periodStart(30, now), '2026-11-28');
  assert.equal(periodStart(2, new Date(2027, 0, 1, 0, 0)), '2026-12-31');
});

test('fillTemplate: model and asking price; what the ad does not say stays a placeholder', async () => {
  const { eur, fillTemplate, leftovers } = await import('./public/js/format.js');
  const l = { model: '13', modelLabel: 'iPhone 13', storage: 128, price: 250, priceType: 'FIXED' }, text = 'Dag, is de {model} er nog?\n{prijs} is goed, {prijs}.';
  assert.equal(fillTemplate(text, l), `Dag, is de iPhone 13 128 GB er nog?\n${eur(250)} is goed, ${eur(250)}.`);
  assert.equal(fillTemplate('{model}', { ...l, storage: null }), 'iPhone 13');
  for (const more of [{ price: 0 }, { price: null }, { priceType: 'MIN_BID' }, { priceType: 'FAST_BID' }]) assert.equal(fillTemplate('{prijs}', { ...l, ...more }), '{prijs}', JSON.stringify(more));
  assert.equal(fillTemplate('{model}', { ...l, model: null, modelLabel: '?' }), '{model}');
  assert.equal(fillTemplate('{model}', { ...l, modelLabel: '$& {prijs}' }), '$& {prijs} 128 GB', 'values are not read again');
  assert.deepEqual(leftovers('{Prijs} {model} {prijs} {naam}'), ['{prijs}', '{model}']);
  assert.deepEqual(leftovers('€ 250'), []);
});

test('idList: stored ids, damaged storage is an empty list', async () => {
  const { idList } = await import('./public/js/format.js');
  assert.deepEqual(idList('["m1",2]'), ['m1', '2']);
  for (const json of [null, '', '{', 'null', '5', '"m1"', '{"a":1}']) assert.deepEqual(idList(json), [], String(json));
});
