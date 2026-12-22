// Street and postcode -> coordinates, asked to Photon (OpenStreetMap). An address never enters a log or an error message.
const DEFAULT = 'https://photon.komoot.io';
const TIMEOUT = 10e3;
const CACHE_MAX = 500;
const QUEUE_MAX = 10; // times the timeout: longer than this and the host has cut off the request anyway

const down = why => Object.assign(new Error(`Photon: ${why}`), { status: 503, code: 'geocoder' });
// "1012 JS", "1012" and "L-1648" are compared on their digits: a Dutch street has one postcode in Photon, but several letters in reality.
const digits = v => String(v ?? '').replace(/\D/g, '');
const plain = s => String(s ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
// Photon also returns streets that only look alike. In Brussels both names are in one: "Rue Neuve - Nieuwstraat".
const sameStreet = (want, name) => [name, ...String(name ?? '').split(' - ')].map(plain)
  .some(n => n === want || (want.endsWith('str') && n.startsWith(want))); // "Hauptstr."

// pause: ms between the start of two requests, for everyone together. Only the tests change it.
function places({ url, fetch = globalThis.fetch, pause = 1000 }) {
  const base = (url || DEFAULT).replace(/\/+$/, '');
  const cache = new Map(); // address -> answer, oldest first
  let last = Promise.resolve(), next = 0, waiting = 0;

  // One request at a time. Resolves to the features, or throws 503 `geocoder`.
  function ask(params) {
    if (waiting >= QUEUE_MAX) throw down('te druk');
    waiting++;
    const mine = last.then(async () => {
      await new Promise(r => setTimeout(r, Math.max(0, next - Date.now())));
      next = Date.now() + pause;
      let res, body;
      try {
        res = await fetch(`${base}/structured?${new URLSearchParams({ ...params, limit: 10 })}`, {
          headers: { 'User-Agent': 'PhoneDeals/1.0' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
        });
        body = JSON.parse(await res.text());
      } catch (e) { throw down(e.name === 'TimeoutError' ? 'geen antwoord op tijd' : res ? `geen JSON (${res.status})` : 'niet bereikbaar'); }
      if (!res.ok || !Array.isArray(body?.features)) throw down(`status ${res.status}`);
      return body.features;
    }).finally(() => waiting--);
    last = mine.catch(() => {}); // a failure is for its own caller, not for the next in line
    return mine;
  }

  // -> { lat, lon, exact }, or null when the address is unknown. exact: false is the middle of the postcode.
  // Throws status 503, code `geocoder` when Photon does not answer.
  async function find({ street, postcode, country }) {
    const want = plain(street), code = digits(postcode);
    const key = [country, String(postcode).replace(/[^a-z\d]/gi, '').toUpperCase(), want].join('|');
    if (cache.has(key)) return cache.get(key);
    // Photon knows Dutch postcodes as "1012 JS" and those of Luxembourg without the "L-".
    const letters = country === 'NL' ? String(postcode).replace(/[^a-z]/gi, '').toUpperCase() : '';
    const where = { postcode: letters ? `${code} ${letters}` : code, countrycode: country };

    const hits = (await ask(want ? { street, ...where } : where)).filter(f => {
      const p = f?.properties, at = f?.geometry?.coordinates;
      // A postcode area has its code as name.
      return p?.countrycode === country && code && digits(p.postcode ?? (p.osm_value === 'postcode' ? p.name : '')) === code
        && Number.isFinite(at?.[0]) && Number.isFinite(at?.[1]);
    });
    const place = (f, exact) => ({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], exact });
    const found = want && hits.find(f => sameStreet(want, f.properties.name));
    const area = hits.find(f => f.properties.osm_value === 'postcode') ?? (want ? null : hits[0]);
    const answer = found ? place(found, true) : area ? place(area, false) : want ? await find({ postcode, country }) : null;

    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, answer);
    return answer;
  }

  return { find };
}

module.exports = { places };
