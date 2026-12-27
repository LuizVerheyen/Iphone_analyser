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
