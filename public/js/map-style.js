// How the map looks: bands, marker sizes, base map and listing layers. No DOM events and no app state in here.
// Both themes have the same sources, layers and order, so switching only changes paint (see themePaint).
export const TILES = 'https://tiles.openfreemap.org/planet';
export const MAX_ZOOM = 15; // town centres are the finest position we have

// Profit bands. The index is the rank: it colours a marker, and a cluster takes the highest rank inside.
export const BANDS = ['unknown', 'loss', 'zero', 'low', 'good', 'top'];
export const rankOf = (profit, { minProfit, alertMinProfit }) =>
  profit == null ? 0 : profit < 0 ? 1 : profit === 0 ? 2 : profit < minProfit ? 3 : profit < alertMinProfit ? 4 : 5;

const R_MIN = 6, R_MAX = 22, R_UNKNOWN = 5, R_RISK = 9; // px; a dashed ring is unreadable below 9
export const radiusOf = (profit, max) => profit == null ? R_UNKNOWN : R_MIN + (R_MAX - R_MIN) * Math.sqrt(Math.min(Math.max(profit, 0), max) / max);
// The profit that gets the largest circle: at least 150, so one lucky ad does not shrink the rest.
export function maxProfit(list) {
  const won = list.map(l => l.profit).filter(p => p > 0).sort((a, b) => a - b);
  return Math.max(150, won[Math.floor(won.length * 0.95)] ?? 0);
}
export const isRisk = l => l.suspicious || l.damage.faceId || l.damage.locked;
// Only what the layers need. Everything else is looked up by id.
export function feature(l, config, max) {
  const risk = isRisk(l), rank = rankOf(l.profit, config), r = radiusOf(l.profit, max);
  return {
    type: 'Feature', geometry: { type: 'Point', coordinates: [l.lon, l.lat] },
    // best: a risky ad never colours the cluster it is in
    properties: { id: l.id, rank, best: risk ? 0 : rank, r: Math.round((risk ? Math.max(R_RISK, r) : r) * 10) / 10, deal: l.deal && !risk, risk, lon: l.lon, lat: l.lat },
  };
}

const PALETTE = {
  light: {
    land: '#f1f2ee', green: '#e5ebe0', water: '#cfdce1', building: '#e6e7e2', minor: '#e2e3de', major: '#d5d8d2',
    border: '#a9b0ab', region: '#c6cbc6', label: '#6a726d', label2: '#868d88',
  },
  dark: {
    land: '#15191a', green: '#18201c', water: '#0a1013', building: '#1b2022', minor: '#20262a', major: '#2b3337',
    border: '#545e60', region: '#333b3d', label: '#98a29d', label2: '#737d79',
  },
};
// Listing colours come from tokens.css, so the map, legend and cards cannot drift apart.
const token = name => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

const zoom = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const has = (field, ...values) => ['match', ['get', field], values, true, false];
const single = ['!', ['has', 'point_count']];
const FONT = ['Geist'], BOLD = ['Geist SemiBold', 'Geist']; // no glyph server: MapLibre draws them from the page font

function layers(theme) {
  const p = PALETTE[theme];
  const band = by => ['match', ['get', by], ...BANDS.flatMap((b, i) => i ? [i, token(`band-${b}`)] : []), token('band-zero')];
  const base = (id, type, source, extra) => ({ id, type, source: 'base', 'source-layer': source, ...extra });
  const road = (id, classes, color, width, minzoom) => base(id, 'line', 'transportation', {
    minzoom, filter: ['all', has('class', ...classes), ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width },
  });
  // Markers sit on the town centre, so the name goes below it.
  const place = (id, kind, size, color, extra) => base(id, 'symbol', 'place', {
    filter: ['==', ['get', 'class'], kind], ...extra,
    layout: { 'text-field': ['coalesce', ['get', 'name:nl'], ['get', 'name']], 'text-font': FONT, 'text-size': size, 'text-max-width': 8, 'text-padding': 6, 'text-anchor': 'top', 'text-offset': [0, 1.7], 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] },
    paint: { 'text-color': color, 'text-halo-color': p.land, 'text-halo-width': 1.25 },
  });
  // One listing as it stands on its own. Used for the ads and again for the hovered and the selected one.
  const marker = (prefix, source, filter) => [
    {
      id: `${prefix}-dot`, type: 'circle', source, filter: ['all', filter, ['!', ['get', 'risk']]],
      layout: { 'circle-sort-key': ['get', 'rank'] },
      paint: {
        'circle-radius': ['get', 'r'], 'circle-color': ['match', ['get', 'rank'], 0, p.land, band('rank')],
        'circle-opacity': ['match', ['get', 'rank'], 0, .7, 1, .8, 2, .8, 1],
        'circle-stroke-width': ['match', ['get', 'rank'], 0, 1.75, 1.5],
        'circle-stroke-color': ['match', ['get', 'rank'], 0, token('band-zero'), 2, token('edge-zero') || token('surface'), 3, token('edge-low') || token('surface'), 5, token('edge-top') || token('surface'), token('surface')],
      },
    },
    {
      id: `${prefix}-risk`, type: 'symbol', source, filter: ['all', filter, ['get', 'risk']],
      layout: { 'icon-image': 'risk', 'icon-size': ['/', ['get', 'r'], R_MAX], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    },
  ];

  return [
    { id: 'land', type: 'background', paint: { 'background-color': p.land } },
    base('green', 'fill', 'landcover', { filter: has('class', 'wood', 'grass'), paint: { 'fill-color': p.green, 'fill-opacity': zoom(6, .5, 10, .9) } }),
    base('park', 'fill', 'park', { minzoom: 9, paint: { 'fill-color': p.green, 'fill-opacity': .6 } }),
    base('water', 'fill', 'water', { filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': p.water } }),
    base('river', 'line', 'waterway', { minzoom: 8, filter: has('class', 'river', 'canal'), paint: { 'line-color': p.water, 'line-width': zoom(8, .75, 14, 3) } }),
    base('building', 'fill', 'building', { minzoom: 13, paint: { 'fill-color': p.building, 'fill-opacity': zoom(13, 0, 14, 1) } }),
    road('road-minor', ['minor', 'service', 'tertiary'], p.minor, zoom(11, .4, 15, 3), 11),
    road('road-middle', ['secondary', 'primary'], p.minor, zoom(8, .5, 15, 4.5), 8),
    road('road-major', ['motorway', 'trunk'], p.major, zoom(5, .5, 9, 1.25, 15, 6), 5),
    base('region', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': p.region, 'line-width': 1, 'line-dasharray': [3, 3] } }),
    base('border', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': p.border, 'line-width': zoom(5, .75, 12, 1.5) } }),
    place('village', 'village', 11, p.label2, { minzoom: 11 }),
    place('town', 'town', zoom(9, 11, 14, 14), p.label2, { minzoom: 9 }),
    place('city', 'city', zoom(6, 12, 12, 16), p.label, { minzoom: 5 }),
    place('country', 'country', 13, p.label2, { maxzoom: 6 }),

    { // soft light under real profit; strong for deals only, never for a risky ad
      id: 'glow', type: 'circle', source: 'ads', filter: ['all', single, ['!', ['get', 'risk']], ['>=', ['get', 'rank'], 3]],
      paint: { 'circle-radius': ['+', 10, ['*', 1.6, ['get', 'r']]], 'circle-color': band('rank'), 'circle-blur': 1, 'circle-opacity': ['case', ['get', 'deal'], ['match', ['get', 'rank'], 5, .65, .42], .12] },
    },
    { // one beat at a time, started by map.js. Constant values: a data-driven one would re-tile the source on every change
      id: 'pulse', type: 'circle', source: 'ads', filter: ['all', single, ['get', 'deal']],
      paint: { 'circle-radius': 12, 'circle-color': 'rgba(0, 0, 0, 0)', 'circle-stroke-width': 2, 'circle-stroke-color': band('rank'), 'circle-stroke-opacity': 0 },
    },
    {
      id: 'cluster', type: 'circle', source: 'ads', filter: ['has', 'point_count'],
      layout: { 'circle-sort-key': ['get', 'best'] },
      paint: {
        'circle-radius': ['step', ['get', 'point_count'], 14, 10, 17, 50, 21, 200, 26],
        'circle-color': token('surface'), 'circle-opacity': .86,
        'circle-stroke-color': band('best'), 'circle-stroke-width': ['match', ['get', 'best'], [4, 5], 4, 1.75],
        'circle-stroke-opacity': ['match', ['get', 'best'], [4, 5], 1, 3, .8, .5],
      },
    },
    {
      id: 'cluster-count', type: 'symbol', source: 'ads', filter: ['has', 'point_count'],
      layout: { 'text-field': ['to-string', ['get', 'point_count']], 'text-font': BOLD, 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': token('text') },
    },
    ...marker('ads', 'ads', single),
    { // hovered and selected: from their own source, so they also show inside a cluster or behind a filter
      id: 'focus-ring', type: 'circle', source: 'focus',
      paint: {
        'circle-radius': ['+', ['get', 'r'], 5], 'circle-color': token('surface'), 'circle-opacity': .75,
        'circle-stroke-color': token('ink'), 'circle-stroke-width': ['case', ['get', 'selected'], 2.5, 1.5],
      },
    },
    ...marker('focus', 'focus', true),
  ];
}

export const mapStyle = (theme, ads, focus) => ({
  version: 8,
  transition: { duration: 0, delay: 0 }, // a theme switch is instant, like the rest of the page. The pulse sets its own
  sources: {
    base: { type: 'vector', url: TILES },
    ads: {
      type: 'geojson', data: ads, promoteId: 'id', cluster: true, clusterRadius: 44, clusterMaxZoom: MAX_ZOOM + 1, maxzoom: MAX_ZOOM + 2,
      // The box around the members: one point = all on the same coordinate.
      clusterProperties: { best: ['max', ['get', 'best']], w: ['min', ['get', 'lon']], e: ['max', ['get', 'lon']], s: ['min', ['get', 'lat']], n: ['max', ['get', 'lat']] },
    },
    focus: { type: 'geojson', data: focus },
  },
  layers: layers(theme),
});

// Recolours a running map. Sources, camera, data and selection are not touched, so nothing flashes.
export function themePaint(map, theme) {
  for (const { id, paint } of layers(theme)) {
    for (const [key, value] of Object.entries(paint ?? {})) if (key.endsWith('color')) map.setPaintProperty(id, key, value);
  }
  map.updateImage('risk', riskImage());
}

// Circles cannot have a dashed edge, so the warning ring is a picture: 2x, scaled down by icon-size.
export function riskImage() {
  const size = 2 * (R_MAX + 2), c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = size * 2;
  g.scale(2, 2);
  g.translate(size / 2, size / 2);
  g.strokeStyle = g.fillStyle = token('band-low');
  g.arc(0, 0, R_MAX - 1, 0, 2 * Math.PI);
  g.globalAlpha = .16;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = 3.5;
  const dash = 2 * Math.PI * (R_MAX - 1) / 9;
  g.setLineDash([dash * .62, dash * .38]);
  g.stroke();
  return g.getImageData(0, 0, c.width, c.height);
}
