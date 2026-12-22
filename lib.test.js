const test = require('node:test');
const assert = require('node:assert');
const L = require('./lib');

test('parseModel', () => {
  assert.deepStrictEqual(L.parseModel('Iphone 17promax 512 gb encore sous garantie'), { model: '17 pro max', storage: 512 });
  assert.deepStrictEqual(L.parseModel('iPhone 14 PRO MAX 1 TB'), { model: '14 pro max', storage: 1024 });
  assert.strictEqual(L.parseModel('iPhone XS Max 64GB').model, 'xs max');
  assert.strictEqual(L.parseModel('iPhone 16e 128GB').model, '16e');
  assert.strictEqual(L.parseModel('iPhone SE 2022').model, 'se 2022');
  assert.strictEqual(L.parseModel('Iphone 12 pro').model, '12 pro');
  assert.strictEqual(L.parseModel('Samsung S24').model, null);
  assert.strictEqual(L.partsSlug('13 pro max'), 'iphone-13-pro-max');
  assert.strictEqual(L.partsSlug('16e'), 'iphone-16-e');
});

test('detectDamage', () => {
  assert.deepStrictEqual(L.detectDamage('iPhone 13 scherm kapot', 'werkt verder perfect').parts, ['screen']);
  assert.strictEqual(L.detectDamage('iPhone 13 128GB', 'Geen krassen of barsten, batterij 92%').broken, false);
  assert.deepStrictEqual(L.detectDamage('iPhone 12', 'batterij 78%, verder top').parts, ['battery']);
  assert.deepStrictEqual(L.detectDamage('iPhone 11 défectueux', '').parts, ['screen']); // guessed
  assert.ok(L.detectDamage('iPhone 11 défectueux', '').guessed);
  assert.ok(L.detectDamage('iPhone 14', 'face id werkt niet').faceId);
  assert.strictEqual(L.detectDamage('iPhone 15 unlocked', 'alle originele onderdelen').broken, false);
});

test('pickParts prefers OLED and skips genuine/used', () => {
  const p = L.pickParts([
    { title: 'LCD Assembly For iPhone 13 (Aftermarket / Incell)', price: 11.42 },
    { title: 'OLED Assembly For iPhone 13 (Aftermarket Plus: Hard)', price: 20.44 },
    { title: 'OLED Assembly For iPhone 13 (Genuine OEM)', price: 218 },
    { title: 'Replacement Battery Core For iPhone 13 (Spot Welding Required)', price: 7.55 },
    { title: 'Replacement Battery For iPhone 13 (AmpSentrix Basic)', price: 10.44 },
  ]);
  assert.strictEqual(p.screen, 24.73); // 20.44 * 1.21
  assert.strictEqual(p.battery, 12.63);
  assert.strictEqual(p.camera, null);
});

test('parsePostDate', () => {
  const now = new Date(2026, 11, 16);
  assert.strictEqual(L.parsePostDate('Vandaag', now), '2026-12-16');
  assert.strictEqual(L.parsePostDate('Gisteren', now), '2026-12-15');
  assert.strictEqual(L.parsePostDate('Eergisteren', now), '2026-12-14');
  assert.strictEqual(L.parsePostDate('6 dec 26', now), '2026-12-06');
});

test('ride Brussels -> Bruges is about 115 km', () => {
  const r = L.ride(L.parseHomes('A:50.8467,4.3525').A, 51.209, 3.224);
  assert.ok(r.km > 100 && r.km < 130, r.km);
});

test('evaluate: profit and deal', () => {
  const working = [400, 420, 440].map((price, i) => ({ id: 'w' + i, title: 'iPhone 13 128GB', description: '', price }));
  const broken = { id: 'b', title: 'iPhone 13 128GB scherm kapot', description: '', price: 200 };
  const out = L.evaluate([...working, broken], { 'iphone-13': { screen: 25 } });
  const b = out.find(x => x.id === 'b');
  const sell = Math.round(420 * L.CONFIG.sellFactor); // median of the working ones
  assert.strictEqual(b.sellPrice, sell);
  assert.strictEqual(b.repairCost, 25);
  assert.strictEqual(b.profit, sell - 25 - 200);
  assert.strictEqual(b.goodBuy, sell - 25 - L.CONFIG.minProfit);
  assert.ok(b.deal);
});

test('evaluate: every number, with the settings of one user', () => {
  const ad = (id, price, more) => ({ id, title: 'iPhone 13 128GB', description: '', price, priceType: 'FIXED', lat: 51.209, lon: 3.224, ...more });
  const listings = [ad('a', 400), ad('b', 421), ad('c', 440), ad('d', 460), ad('e', 100, { title: 'iPhone 13 256GB scherm en camera kapot' }), ad('f', 150), ad('g', 300, { title: 'Hoesje iPhone 13' }), ad('h', 0, { lat: 0, lon: 0 })];
  const parts = { 'iphone-13': { screen: 25.4, battery: 12, backglass: null, port: 9, camera: 30.2 } };
  const brief = cfg => L.evaluate(listings, parts, cfg).map(l => [l.id, l.sellPrice, l.sellBasis, l.repairCost, l.goodBuy, l.profit, l.suspicious, l.deal, l.rides]);
  const ride = { Thuis: { km: 115, min: 104 } }, cfg = { homes: { Thuis: { lat: 50.8467, lon: 4.3525 } }, minProfit: 200, sellFactor: 0.9 };
  assert.deepStrictEqual(brief(cfg), [ // median of 150, 400, 421, 440 and 460 = 421, x 0.9 = 379
    ['a', 379, 5, 0, 179, -21, false, false, ride], ['b', 379, 5, 0, 179, -42, false, false, ride], ['c', 379, 5, 0, 179, -61, false, false, ride], ['d', 379, 5, 0, 179, -81, false, false, ride],
    ['e', 379, 5, 56, 123, 223, false, true, ride], ['f', 379, 5, 0, null, 229, true, false, ride], ['h', 379, 5, 0, 179, null, false, false, { Thuis: null }],
  ]);
  const { homes, minProfit, sellFactor } = L.CONFIG;
  assert.deepStrictEqual(brief(undefined), brief({ homes, minProfit, sellFactor })); // without settings: those of this PC
  assert.deepStrictEqual(brief({ ...cfg, homes: {} })[0].at(-1), {});
});

test('evaluate: a starting bid is a chance, never a deal or a profit', () => {
  const working = [400, 420, 440].map((price, i) => ({ id: 'w' + i, title: 'iPhone 13 128GB', description: '', price, priceType: 'FIXED' }));
  const bid = (id, price) => ({ id, title: 'iPhone 13 128GB', description: '', price, priceType: 'MIN_BID' });
  const out = L.evaluate([...working, bid('low', 5), bid('high', 900)], {});
  const [low, high] = ['low', 'high'].map(id => out.find(x => x.id === id));
  assert.deepStrictEqual([low.deal, low.profit, low.bidChance, low.suspicious], [false, null, true, false]);
  assert.strictEqual(low.goodBuy, low.sellPrice - L.CONFIG.minProfit);
  assert.deepStrictEqual([high.deal, high.bidChance], [false, false]);
  assert.strictEqual(out.find(x => x.id === 'w0').bidChance, false);
});

test('screen protectors are not phones, lost logins mean locked', () => {
  assert.deepStrictEqual(L.evaluate([{ id: 1, title: 'Tempered Glass Privacy Iphone 17', description: '', price: 4 }], {}), []);
  assert.ok(L.detectDamage('Iphone 12, inloggegevens kwijt.', '').locked);
});

test('filters non-phones and loose spellings', () => {
  assert.strictEqual(L.parseModel('I phone 17 pro blauw 512 GB').model, '17 pro');
  assert.strictEqual(L.parseModel('iphon 12 promax').model, '12 pro max');
  const out = L.evaluate([
    { id: 1, title: 'Decoded voor iphone 17/18pro', description: '', price: 25 },
    { id: 2, title: 'Ecran d’origine Iphone 17 Pro Max', description: '', price: 320 },
    { id: 3, title: 'Iphone 18 pro max chinois', description: '', price: 300 },
    { id: 4, title: 'Iphone 15 pro max onderdelen (opzoek)', description: '', price: 100 },
    { id: 5, title: 'iPhone 13', description: 'werkt perfect', price: 300 },
  ], {});
  assert.deepStrictEqual(out.map(x => x.id), [5]);
  assert.deepStrictEqual(L.detectDamage('Iphone 16 bleu batterie 95%', 'petite fissure sur l’arrière').parts, ['backglass']);
});
test('17 e', () => assert.strictEqual(L.parseModel('Iphone 17 e niet gebruikt').model, '17e'));

test('parseHomes rejects bad input', () => {
  assert.deepStrictEqual(L.parseHomes('A:1,2;B:3.5,4'), { A: { lat: 1, lon: 2 }, B: { lat: 3.5, lon: 4 } });
  assert.throws(() => L.parseHomes('Thuis:abc'));
});

test('pickAlerts: only new deals above the profit floor', () => {
  const items = [{ id: 'a', deal: true, profit: 90 }, { id: 'b', deal: true, profit: 150 }, { id: 'c', deal: true, profit: 200 }, { id: 'd', deal: false, profit: 500 }];
  assert.deepStrictEqual(L.pickAlerts(items, { c: true }, 100).map(l => l.id), ['b']);
});
