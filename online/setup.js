// Brings PocketBase to the state PhoneDeals needs. Runs at every start and writes only what differs.
// A new `users` collection is open to everyone (sign up, change, delete), so nothing may be served before this has finished.
const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');

const CLOSED = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }; // null = superuser only

// Lifetimes only: a new secret would log everyone out.
const users = publicUrl => ({
  ...CLOSED, viewRule: 'id = @request.auth.id', manageRule: null, authRule: '',
  passwordAuth: { enabled: true, identityFields: ['email'] },
  oauth2: { enabled: false }, otp: { enabled: false }, mfa: { enabled: false }, authAlert: { enabled: false },
  authToken: { duration: 30 * 86400 }, passwordResetToken: { duration: 3600 },
  resetPasswordTemplate: {
    subject: 'Nieuw wachtwoord voor PhoneDeals',
    body: `<p>Hallo,</p>
<p>Via deze link kies je een nieuw wachtwoord voor PhoneDeals. De link werkt 1 uur.</p>
<p><a class="btn" href="${publicUrl}/#/nieuw-wachtwoord?token={TOKEN}" target="_blank" rel="noopener">Nieuw wachtwoord kiezen</a></p>
<p>Heb je dit niet gevraagd? Dan hoef je niets te doen: je wachtwoord blijft hetzelfde.</p>`,
  },
  // PocketBase has no switch for these two. Without {TOKEN} in the mail nobody can finish them.
  confirmEmailChangeTemplate: { subject: 'E-mailadres wijzigen kan niet', body: '<p>Het e-mailadres van een PhoneDeals-account kan niet gewijzigd worden.</p>' },
  verificationTemplate: { subject: 'Bevestigen is niet nodig', body: '<p>Je hoeft je e-mailadres voor PhoneDeals niet te bevestigen.</p>' },
});

// Our server logs users in as superuser, which has no limits, so the rules for logging in only slow down outsiders.
// Only the session check uses the user's own token: signed-in callers get room and a count apart from visitors.
const limit = (label, maxRequests, duration, audience = '') => ({ label, audience, duration, maxRequests });
const settings = publicUrl => ({
  meta: { appName: 'PhoneDeals', appURL: publicUrl },
  rateLimits: { enabled: true, rules: [
    limit('users:auth', 10, 300),
    limit('*:auth', 10, 60), // the superuser: our own login and the dashboard
    limit('*:requestPasswordReset', 5, 300), limit('*:confirmPasswordReset', 10, 300),
    limit('*:requestVerification', 5, 300), limit('*:requestEmailChange', 5, 300),
    limit('users:authRefresh', 600, 10, '@auth'), limit('users:authRefresh', 100, 10, '@guest'),
    limit('*:create', 20, 5),
    limit('/api/', 300, 10, '@auth'), limit('/api/', 300, 10, '@guest'),
  ] },
});

const USER_FIELDS = [
  { name: 'password', min: 10, max: 71 },
  { name: 'settings', type: 'json', maxSize: 10000 },
  { name: 'key', type: 'text', hidden: true, autogeneratePattern: '[a-z0-9]{20}' }, // names a user in an export; PocketBase makes it, as it does its token keys
];
// Users from before the key have none at first, so only real keys have to be unique.
const USER_INDEXES = ["CREATE UNIQUE INDEX `idx_users_key` ON `users` (`key`) WHERE `key` != ''"];
const SNAPSHOT_FIELDS = [{ name: 'kind', type: 'text' }, { name: 'data', type: 'file', maxSelect: 1, maxSize: 20 * 1024 * 1024, protected: true }];
const telegramFields = usersId => [
  { name: 'user', type: 'relation', collectionId: usersId, required: true, maxSelect: 1, cascadeDelete: true },
  { name: 'token', type: 'text', hidden: true, max: 100 }, { name: 'bot', type: 'text', max: 64 },
  { name: 'chat', type: 'text', max: 32 }, { name: 'code', type: 'text', max: 64 },
  { name: 'alerted', type: 'json', maxSize: 1e6 }, // null until the first run after connecting
];
const TELEGRAM_INDEXES = ['CREATE UNIQUE INDEX `idx_telegram_user` ON `telegram` (`user`)'];

// Does `have` lack something of `want`? Everything PocketBase has on top of it is left alone.
const differs = (have, want) => Object.entries(want).some(([k, v]) =>
  v && typeof v === 'object' && !Array.isArray(v) ? differs(have[k] ?? {}, v) : !isDeepStrictEqual(have[k], v));

// PocketBase replaces the whole list and deletes what is missing from it, data included: always send every field back.
function merge(have, want) {
  const fields = have.map(f => ({ ...f, ...want.find(w => w.name === f.name) }));
  return [...fields, ...want.filter(w => !have.some(f => f.name === w.name))];
}

async function setup(superuser, { publicUrl }) {
  async function request(method, path, json) {
    const res = await superuser(path, { method, json });
    if (method === 'GET' && res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`PocketBase weigert ${method} ${path} (${res.status}): ${text.slice(0, 500)}`);
    return JSON.parse(text);
  }
  async function collection(name, want, fields, indexes = []) {
    const path = '/api/collections/' + name, have = await request('GET', path);
    if (!have) return request('POST', '/api/collections', { name, type: 'base', ...want, fields, indexes });
    want = { ...want, fields: merge(have.fields, fields), indexes: [...new Set([...have.indexes, ...indexes])] };
    return differs(have, want) ? request('PATCH', path, want) : have;
  }

  const { id } = await collection('users', users(publicUrl), USER_FIELDS, USER_INDEXES); // first: until then anyone can sign up
  await collection('snapshots', CLOSED, SNAPSHOT_FIELDS);
  await collection('telegram', CLOSED, telegramFields(id), TELEGRAM_INDEXES);
  const RECORDS = '/api/collections/users/records';
  for (;;) { // users from before the key
    const { items } = await request('GET', `${RECORDS}?perPage=200&fields=id&filter=${encodeURIComponent("key = ''")}`);
    if (!items.length) break;
    for (const user of items) await request('PATCH', `${RECORDS}/${user.id}`, { key: crypto.randomBytes(10).toString('hex') });
  }
  const want = settings(publicUrl);
  if (differs(await request('GET', '/api/settings'), want)) await request('PATCH', '/api/settings', want);
}

module.exports = { setup };
