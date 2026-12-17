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
  await master.close();
});
