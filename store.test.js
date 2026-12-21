// Round trip through SQL Server: whatever save() writes, load() must give back unchanged.
// Uses a separate database (iphone_deals_test) and is skipped when no database is reachable.
const test = require('node:test');
const assert = require('node:assert');
const sql = require('mssql');
require('./lib'); // loads .env
process.env.DB_NAME = 'iphone_deals_test';

const fresh = () => { delete require.cache[require.resolve('./store')]; return require('./store'); };
const pick = db => ({ listings: db.listings, parts: db.parts, alerted: db.alerted, lastScrape: db.lastScrape, lastSent: db.lastSent });

test('save + load keeps every field', async t => {
  const cfg = { server: 'localhost', port: +(process.env.DB_PORT || 14333), user: 'sa', password: process.env.MSSQL_SA_PASSWORD,
    database: 'master', options: { trustServerCertificate: true } };
  let master;
  try { master = await new sql.ConnectionPool(cfg).connect(); } catch { return t.skip('geen database bereikbaar'); }
  await master.request().query(`IF DB_ID('iphone_deals_test') IS NOT NULL BEGIN
    ALTER DATABASE iphone_deals_test SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE iphone_deals_test; END`);

  const a = { listings: {}, parts: {}, lastScrape: null };
  const store = fresh();
  await store.load(a); // empty database: imports data.json when there is one
  a.listings.t1 = { id: 't1', title: 'iPhone 13 – barst', description: 'écran cassé', price: 149.99, priceType: 'FIXED',
    city: 'Gent', lat: 51.05, lon: 3.72, url: 'https://www.2dehands.be/v/t1', image: null, posted: '2026-12-06',
    firstSeen: '2026-12-16T10:00:00.000Z', lastSeen: new Date().toISOString() };
  a.parts['iphone-13'] = { at: Date.now(), screen: 30.25, battery: null, backglass: 12.1, port: 9, camera: null };
  a.alerted = { ...a.alerted, t1: true };
  a.lastScrape = new Date().toISOString();
  a.lastSent = '2026-12-17';
  await store.save(a);

  const b = { listings: {}, parts: {}, lastScrape: null };
  await fresh().load(b);
  // Fields the scraper never filled come back as null instead of missing.
  for (const l of Object.values(a.listings)) for (const k of ['priceType', 'city', 'lat', 'lon', 'image', 'posted']) l[k] ??= null;
  assert.deepStrictEqual(pick(b), pick(a));

  // Price history: one row at the first save, then only when the price or its type changes.
  const row = (at, price, priceType) => ({ at, price, priceType });
  const t0 = a.listings.t1.lastSeen, time = s => new Date(Date.parse(t0) + s * 1000).toISOString();
  const seen = (s, change) => { a.listings.t1 = { ...a.listings.t1, ...change, lastSeen: time(s) }; return store.save(a); };
  const rows = [row(t0, 149.99, 'FIXED')];
  assert.deepStrictEqual(store.history('t1'), rows);
  assert.deepStrictEqual(store.history('onbekend'), []);
  await seen(1);
  assert.deepStrictEqual(store.history('t1'), rows, 'same price: no row');
  await seen(2, { price: 129.5 });
  await seen(3, { priceType: undefined }); // the scraper has undefined where SQL has null
  await seen(4);
  rows.push(row(time(2), 129.5, 'FIXED'), row(time(3), 129.5, null));
  assert.deepStrictEqual(store.history('t1'), rows);

  // A failed save records nothing; the next one does.
  a.listings.t2 = { ...a.listings.t1, id: 't2', url: null, lastSeen: time(5) };
  await assert.rejects(seen(5, { price: 99 }));
  assert.deepStrictEqual(store.history('t1'), rows);
  a.listings.t2.url = 'https://www.2dehands.be/v/t2';
  await store.save(a);
  rows.push(row(time(5), 99, null));
  assert.deepStrictEqual(store.history('t1'), rows);

  const reload = async () => { const s = fresh(); await s.load({ listings: {}, parts: {}, lastScrape: null }); return s; };
  assert.deepStrictEqual((await reload()).history('t1'), rows, 'the same after a restart');

  // Upgrade: existing ads get one row at last_seen, once, and ads that have history keep it.
  await master.request().query("DELETE FROM iphone_deals_test.dbo.price_history WHERE listing_id = 't2'");
  for (let i = 0; i < 2; i++) {
    const s = await reload();
    assert.deepStrictEqual(s.history('t2'), [row(time(5), 129.5, null)]);
    assert.deepStrictEqual(s.history('t1'), rows);
  }
  await master.close();
});
