// places() with an injected fetch. The answers have the shape Photon really gives, cut down to what is used.
const test = require('node:test');
const assert = require('node:assert');
const { places } = require('./places');

const street = (name, postcode, countrycode, lon, lat) => ({ properties: { osm_key: 'highway', osm_value: 'residential', type: 'street', name, postcode, countrycode }, geometry: { type: 'Point', coordinates: [lon, lat] } });
const area = (name, countrycode, lon, lat) => ({ properties: { osm_key: 'place', osm_value: 'postcode', type: 'other', name, countrycode }, geometry: { type: 'Point', coordinates: [lon, lat] } });
const GENT = area('9000', 'BE', 3.725, 51.066);
const VELD = { street: 'Veldstraat', postcode: '9000', country: 'BE' };
const geocoder = e => e.status === 503 && e.code === 'geocoder' && !/veld|9000/i.test(e.message + e.stack.split('\n')[0]);

// answers: one per request, in order: an array of features, a Response or a function.
function fake(...answers) {
  const asked = [];
  const fetch = async (url, options) => {
    asked.push({ url: new URL(url), options, at: Date.now() });
    const a = answers.shift();
    if (typeof a === 'function') return a(url, options);
    return a instanceof Response ? a : Response.json({ type: 'FeatureCollection', features: a });
  };
  return { asked, left: answers, find: places({ fetch, pause: 0 }).find };
}

test('finds a street and sends only street, postcode and country', async () => {
  const { find, asked } = fake([street('Veldstraat', '9000', 'BE', 3.7222, 51.0537)]);
  assert.deepStrictEqual(await find({ ...VELD, name: 'GEHEIM', email: 'GEHEIM' }), { lat: 51.0537, lon: 3.7222, exact: true });
  const { url, options } = asked[0];
  assert.strictEqual(url.origin + url.pathname, 'https://photon.komoot.io/structured');
  assert.deepStrictEqual(Object.fromEntries(url.searchParams), { street: 'Veldstraat', postcode: '9000', countrycode: 'BE', limit: '10' });
  assert.deepStrictEqual(options.headers, { 'User-Agent': 'PhoneDeals/1.0' });
});

test('a street elsewhere, or another street, never counts', async () => {
  const wrong = [street('Veldstraat', '9050', 'BE', 1, 1), street('Veldstraat', '9000', 'NL', 2, 2), street('Veldstraat', undefined, 'BE', 3, 3), street('Willem Tellstraat', '9000', 'BE', 4, 4),
    { properties: null }, null, { ...street('Veldstraat', '9000', 'BE', 5, 5), geometry: null }, street('Veldstraat', '9000', 'BE', 'x', null)];
  const { find, asked } = fake(wrong, [GENT]);
  assert.deepStrictEqual(await find(VELD), { lat: 51.066, lon: 3.725, exact: false });
  assert.deepStrictEqual(asked.map(a => a.url.searchParams.get('street')), ['Veldstraat', null]);
});

test('the postcode area in the first answer saves a request; the first of two equal streets wins', async () => {
  const a = fake([GENT]);
  assert.strictEqual((await a.find(VELD)).exact, false);
  assert.strictEqual(a.asked.length, 1);
  const b = fake([GENT, street('Veldstraat', '9000', 'BE', 1, 11), street('Veldstraat', '9000', 'BE', 2, 22)]);
  assert.deepStrictEqual(await b.find(VELD), { lat: 11, lon: 1, exact: true });
});

test('ways to write a postcode', async () => {
  for (const [country, typed, sent, theirs] of [['NL', '1012 JS', '1012 JS', '1012 LG'], ['NL', '1012js', '1012 JS', '1012LG'], ['NL', '1012 JS', '1012 JS', '1012'],
    ['LU', 'L-1648', '1648', '1648'], ['LU', '1648', '1648', 'L-1648'], ['FR', '01000', '01000', '01000']]) {
    const { find, asked } = fake([street('Damrak', theirs, country, 4, 52)]);
    assert.strictEqual((await find({ street: 'Damrak', postcode: typed, country }))?.exact, true, `${typed} - ${theirs}`);
    assert.strictEqual(asked[0].url.searchParams.get('postcode'), sent);
  }
});

test('ways to write a street', async () => {
  const hit = async (typed, theirs) => (await fake([street(theirs, '9000', 'BE', 4, 52)], []).find({ ...VELD, street: typed }))?.exact ?? null;
  for (const [typed, theirs] of [['nieuwstraat', 'Rue Neuve - Nieuwstraat'], ['Rue Neuve', 'Rue Neuve - Nieuwstraat'], ["rue de l'eglise", 'Rue de l’Église'], ['Hauptstr.', 'Hauptstraße'], ['Hauptstrasse', 'Hauptstraße'], ['Jean Jaurès - Laan', 'Jean Jaurès-laan']])
    assert.strictEqual(await hit(typed, theirs), true, typed);
  for (const [typed, theirs] of [['Nieuwstraat', 'Rue du Lion - Leeuwstraat'], ['Veld', 'Veldstraat'], ['Veldstraat', undefined]]) assert.notStrictEqual(await hit(typed, theirs), true, typed);
});

test('a street that is not found: names there that look like it', async () => {
  const ask = async (typed, ...theirs) => fake([GENT, ...theirs.map(n => street(n, '9000', 'BE', 4, 52))]).find({ ...VELD, street: typed });
  assert.deepStrictEqual(await ask('Veltstaat', 'Geitstraat', 'Veldstraat', 'Veldstraat', 'Willem Tellstraat'), { lat: 51.066, lon: 3.725, exact: false, suggestions: ['Veldstraat'] });
  assert.deepStrictEqual((await ask('Niewstraat', 'Rue Neuve - Nieuwstraat')).suggestions, ['Nieuwstraat']);
  assert.deepStrictEqual((await ask('Veld', 'Veldstraat', 'Veldwijk')).suggestions, ['Veldwijk', 'Veldstraat']);
  assert.strictEqual((await ask('Veldstraat', 'Veldstraat', 'Weldstraat')).suggestions, undefined, 'nothing to ask when it is right');
  assert.ok(!('suggestions' in await ask('Kerkplein', 'Veldstraat', undefined)));
  const elsewhere = await fake([street('Veldstraat', '9050', 'BE', 4, 52)], [GENT]).find({ ...VELD, street: 'Veltstraat' });
  assert.ok(!('suggestions' in elsewhere), 'only streets in this postcode');
  assert.deepStrictEqual(await fake([street('Veldstraat', '9000', 'BE', 4, 52)], []).find({ ...VELD, street: 'Veltstraat' }), { lat: 52, lon: 4, exact: false, suggestions: ['Veldstraat'] });
});

test('unknown is null and is remembered, no answer is an error and is not', async t => {
  const lines = [];
  for (const m of ['log', 'warn', 'error']) t.mock.method(console, m, (...a) => lines.push(a.join(' ')));
  const { find, asked } = fake([], []);
  assert.strictEqual(await find(VELD), null);
  assert.strictEqual(await find({ ...VELD, street: ' veldstraat' }), null);
  assert.strictEqual(asked.length, 2, 'the second time from the cache');

  const bad = [() => { throw new TypeError('fetch failed Veldstraat 9000'); }, () => { throw new DOMException('Veldstraat', 'TimeoutError'); }, new Response('<html>Veldstraat', { status: 200 }),
    new Response('{"message":"Veldstraat"}', { status: 429 }), Response.json({ features: [GENT] }, { status: 500 }), Response.json({}), Response.json(null)];
  const down = fake(...bad, [street('Veldstraat', '9000', 'BE', 3, 51)]);
  for (const _ of bad) await assert.rejects(down.find(VELD), geocoder);
  assert.strictEqual((await down.find(VELD)).exact, true, 'works again as soon as Photon does');
  await assert.rejects(fake([], new Response('', { status: 502 })).find(VELD), geocoder, 'a street not found and then no answer is not "unknown"');
  assert.deepStrictEqual(lines, []);
});

test('one request at a time, with a pause, and no endless queue', async () => {
  let busy = 0, most = 0;
  const starts = [];
  const { find } = places({ pause: 60, fetch: async () => {
    starts.push(performance.now());
    most = Math.max(most, ++busy);
    await new Promise(r => setTimeout(r, 5));
    busy--;
    if (starts.length === 1) throw new Error('down');
    return Response.json({ features: [GENT] });
  } });
  const all = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => find({ postcode: '9000', country: 'BE', street: 'Straat ' + 'x'.repeat(i) })));
  assert.deepStrictEqual(all.map(r => r.status), ['rejected', ...Array(9).fill('fulfilled'), 'rejected', 'rejected']);
  assert.strictEqual(most, 1);
  assert.strictEqual(starts.length, 10);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 55, `${starts[i] - starts[i - 1]} ms`);
});
