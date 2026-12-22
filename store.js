// SQL Server storage (see docker-compose.yml). The app works on the in-memory db object;
// load() fills it at start-up and save() writes what changed back in one transaction.
// On the very first start an existing data.json is imported once (the file is left as a backup).
const fs = require('fs');
const path = require('path');
const sql = require('mssql');

const NAME = process.env.DB_NAME || 'iphone_deals';
if (!/^\w+$/.test(NAME)) throw new Error(`DB_NAME "${NAME}": alleen letters, cijfers en _`);
const JSON_FILE = path.join(__dirname, 'data.json');
const cfg = database => ({
  server: process.env.DB_HOST || 'localhost', port: +(process.env.DB_PORT || 14333),
  user: process.env.DB_USER || 'sa', password: process.env.MSSQL_SA_PASSWORD, database,
  options: { encrypt: true, trustServerCertificate: true }, // local container with a self-signed certificate
});

const SCHEMA = `
IF OBJECT_ID('listings') IS NULL CREATE TABLE listings (
  id NVARCHAR(32) PRIMARY KEY, title NVARCHAR(400) NOT NULL, description NVARCHAR(MAX) NOT NULL,
  price DECIMAL(10,2) NOT NULL, price_type NVARCHAR(32), city NVARCHAR(100), lat FLOAT, lon FLOAT,
  url NVARCHAR(1000) NOT NULL, image NVARCHAR(1000), posted DATE,
  first_seen DATETIME2(3) NOT NULL, last_seen DATETIME2(3) NOT NULL);
IF OBJECT_ID('parts') IS NULL CREATE TABLE parts (
  slug NVARCHAR(64) PRIMARY KEY, fetched_at DATETIME2(3) NOT NULL,
  screen DECIMAL(8,2), battery DECIMAL(8,2), backglass DECIMAL(8,2), port DECIMAL(8,2), camera DECIMAL(8,2));
IF OBJECT_ID('alerted') IS NULL CREATE TABLE alerted (id NVARCHAR(32) PRIMARY KEY, at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME());
IF OBJECT_ID('state') IS NULL CREATE TABLE state ([key] NVARCHAR(32) PRIMARY KEY, value NVARCHAR(100));
IF OBJECT_ID('price_history') IS NULL CREATE TABLE price_history (
  listing_id NVARCHAR(32) NOT NULL, at DATETIME2(3) NOT NULL, price DECIMAL(10,2) NOT NULL, price_type NVARCHAR(32),
  PRIMARY KEY (listing_id, at));`;
// Ads from before price_history existed start at last_seen: only their current price is known, not the one at first_seen.
const SEED = `INSERT INTO price_history (listing_id, at, price, price_type)
  SELECT id, last_seen, price, price_type FROM listings l WHERE NOT EXISTS (SELECT 1 FROM price_history h WHERE h.listing_id = l.id)`;
const PARTS = ['screen', 'battery', 'backglass', 'port', 'camera'];

let pool;
let savedUpTo = '';          // every listing with a newer lastSeen still has to be written
const savedParts = {};       // slug -> fetched time already in SQL
const savedAlerted = new Set();
const prices = new Map();    // listing id -> [{ at, price, priceType }] already in SQL, oldest first

const history = id => prices.get(id) || [];
const addPrice = (id, row) => prices.has(id) ? prices.get(id).push(row) : prices.set(id, [row]);
function priceChanged(l) {
  const last = history(String(l.id)).at(-1);
  return !last || last.price !== l.price || last.priceType !== (l.priceType ?? null); // SQL gives null where the scraper has undefined
}

async function load(db) {
  if (!process.env.MSSQL_SA_PASSWORD) throw new Error('MSSQL_SA_PASSWORD ontbreekt in .env');
  const master = await new sql.ConnectionPool(cfg('master')).connect();
  try { await master.request().query(`IF DB_ID('${NAME}') IS NULL CREATE DATABASE [${NAME}]`); } finally { await master.close(); }
  pool = await new sql.ConnectionPool(cfg(NAME)).connect();
  await pool.request().batch(SCHEMA);
  await pool.request().query(SEED);

  const [listings, parts, alerted, state, priceRows] = (await pool.request().query(
    'SELECT * FROM listings; SELECT * FROM parts; SELECT id FROM alerted; SELECT * FROM state; SELECT * FROM price_history ORDER BY listing_id, at')).recordsets;
  for (const r of priceRows) addPrice(r.listing_id, { at: r.at.toISOString(), price: r.price, priceType: r.price_type });
  if (!listings.length && fs.existsSync(JSON_FILE)) {
    Object.assign(db, JSON.parse(fs.readFileSync(JSON_FILE, 'utf8')));
    await save(db);
    return console.log(`data.json geïmporteerd: ${Object.keys(db.listings).length} advertenties`);
  }
  for (const r of listings) {
    db.listings[r.id] = {
      id: r.id, title: r.title, description: r.description, price: r.price, priceType: r.price_type,
      city: r.city, lat: r.lat, lon: r.lon, url: r.url, image: r.image,
      posted: r.posted && r.posted.toISOString().slice(0, 10),
      firstSeen: r.first_seen.toISOString(), lastSeen: r.last_seen.toISOString(),
    };
    if (db.listings[r.id].lastSeen > savedUpTo) savedUpTo = db.listings[r.id].lastSeen;
  }
  for (const r of parts) {
    db.parts[r.slug] = { at: r.fetched_at.getTime(), ...Object.fromEntries(PARTS.map(p => [p, r[p]])) };
    savedParts[r.slug] = db.parts[r.slug].at;
  }
  // No rows yet means alerts were never switched on: daily.js then skips the deals already online.
  if (alerted.length) db.alerted = Object.fromEntries(alerted.map(r => [r.id, true]));
  for (const r of alerted) savedAlerted.add(r.id);
  for (const r of state) db[r.key] = r.value;
}

async function save(db) {
  const listings = Object.values(db.listings).filter(l => l.lastSeen > savedUpTo);
  const parts = Object.entries(db.parts).filter(([slug, p]) => savedParts[slug] !== p.at);
  const alerted = Object.keys(db.alerted || {}).filter(id => !savedAlerted.has(id));
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    for (const l of listings) {
      await tx.request()
        .input('id', sql.NVarChar(32), String(l.id)).input('title', sql.NVarChar(400), l.title)
        .input('description', sql.NVarChar(sql.MAX), l.description || '').input('price', sql.Decimal(10, 2), l.price)
        .input('priceType', sql.NVarChar(32), l.priceType ?? null).input('city', sql.NVarChar(100), l.city ?? null)
        .input('lat', sql.Float, l.lat ?? null).input('lon', sql.Float, l.lon ?? null)
        .input('url', sql.NVarChar(1000), l.url).input('image', sql.NVarChar(1000), l.image ?? null)
        .input('posted', sql.Date, l.posted ? new Date(l.posted) : null)
        .input('firstSeen', sql.DateTime2(3), new Date(l.firstSeen)).input('lastSeen', sql.DateTime2(3), new Date(l.lastSeen))
        .query(`MERGE listings AS t USING (SELECT @id AS id) AS s ON t.id = s.id
          WHEN MATCHED THEN UPDATE SET title=@title, description=@description, price=@price, price_type=@priceType,
            city=@city, lat=@lat, lon=@lon, url=@url, image=@image, posted=@posted, last_seen=@lastSeen
          WHEN NOT MATCHED THEN INSERT (id, title, description, price, price_type, city, lat, lon, url, image, posted, first_seen, last_seen)
            VALUES (@id, @title, @description, @price, @priceType, @city, @lat, @lon, @url, @image, @posted, @firstSeen, @lastSeen);`
          // Two saves can overlap (alerts + manual scrape), so the row may just have been written.
          + (priceChanged(l) ? `
          IF NOT EXISTS (SELECT 1 FROM price_history WHERE listing_id = @id AND at = @lastSeen)
            INSERT INTO price_history (listing_id, at, price, price_type) VALUES (@id, @lastSeen, @price, @priceType);` : ''));
    }
    for (const [slug, p] of parts) {
      const req = tx.request().input('slug', sql.NVarChar(64), slug).input('at', sql.DateTime2(3), new Date(p.at));
      for (const k of PARTS) req.input(k, sql.Decimal(8, 2), p[k] ?? null);
      await req.query(`MERGE parts AS t USING (SELECT @slug AS slug) AS s ON t.slug = s.slug
        WHEN MATCHED THEN UPDATE SET fetched_at=@at, ${PARTS.map(k => `${k}=@${k}`).join(', ')}
        WHEN NOT MATCHED THEN INSERT (slug, fetched_at, ${PARTS.join(', ')}) VALUES (@slug, @at, ${PARTS.map(k => '@' + k).join(', ')});`);
    }
    for (const id of alerted) await tx.request().input('id', sql.NVarChar(32), id).query('INSERT INTO alerted (id) VALUES (@id)');
    for (const key of ['lastScrape', 'lastSent']) {
      await tx.request().input('key', sql.NVarChar(32), key).input('value', sql.NVarChar(100), db[key] ?? null)
        .query(`MERGE state AS t USING (SELECT @key AS [key]) AS s ON t.[key] = s.[key]
          WHEN MATCHED THEN UPDATE SET value=@value WHEN NOT MATCHED THEN INSERT ([key], value) VALUES (@key, @value);`);
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback().catch(() => {});
    throw e;
  }
  // Only after the commit, so a failed save is retried in full next time.
  for (const l of listings) {
    if (l.lastSeen > savedUpTo) savedUpTo = l.lastSeen;
    if (priceChanged(l)) addPrice(String(l.id), { at: l.lastSeen, price: l.price, priceType: l.priceType ?? null });
  }
  for (const [slug, p] of parts) savedParts[slug] = p.at;
  for (const id of alerted) savedAlerted.add(id);
}

const close = async () => pool?.close(); // for scripts that have to end by themselves

module.exports = { load, save, close, history };
