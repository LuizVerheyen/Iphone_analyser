// Who is using the app, and every request to our own server. No DOM.
// mode: null = not asked yet, 'local' = the app on the own PC (no login), 'online' = logged in, 'out' = has to log in.
export let mode = null;
export let me = null; // { user: { email, settings, telegram, messages? } } as in docs/ONLINE.md and docs/BERICHTEN.md, online only

let leave = () => {};
export const onSignedOut = fn => { leave = fn; };
export function signIn(answer) { me = answer; mode = 'online'; }
export function signOut() { me = null; mode = 'out'; leave(); }

// fetch with a time limit. A 401 while logged in means that the session is over, whoever asked.
export async function api(path, { method = 'GET', body, timeout = 30e3 } = {}) {
  const res = await fetch(path, { method, signal: AbortSignal.timeout(timeout), ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (res.status === 401 && mode === 'online') signOut();
  return res;
}
export async function whoami() {
  const res = await api('/app/me');
  if (res.status === 401) return signOut();
  const answer = res.ok ? await res.json() : null;
  if (answer?.mode === 'local') mode = 'local';
  else if (answer?.mode === 'online' && answer.user) signIn(answer);
  else throw new Error(`/app/me: ${res.status}`);
}

// For forms: { error, home }. error = '' when it worked, else the code of the server. A new `me` is taken over.
export async function send(path, { method = 'POST', body = {}, timeout } = {}) {
  try {
    const res = await api(path, { method, body, timeout });
    const answer = res.status === 204 ? null : await res.json().catch(() => null);
    if (res.ok) {
      if (answer?.user) signIn(answer);
      return { error: '' };
    }
    return { error: res.status === 429 ? 'busy' : answer?.error || (res.status > 500 ? 'unavailable' : 'other'), home: answer?.home };
  } catch { return { error: 'unavailable' }; }
}
// For answers with a body: { code, answer }. code = '' when it worked, else the code of the server, 'unavailable' without one.
export async function call(path, options) {
  try {
    const res = await api(path, options);
    if (res.ok) return { code: '', answer: res.status === 204 ? null : await res.json() };
    return { code: (await res.json().catch(() => null))?.error || (res.status >= 500 ? 'unavailable' : 'other'), answer: null };
  } catch { return { code: 'unavailable', answer: null }; }
}
export const saveSettings = patch => {
  const { name, onboarded, homes, minProfit, alertMinProfit, templates } = { ...me.user.settings, ...patch };
  const body = { name, onboarded, homes: homes.map(({ name, street, postcode, country }) => ({ name, street, postcode, country })), minProfit, alertMinProfit, templates };
  return send('/app/settings', { method: 'PUT', body, timeout: 90e3 }); // up to 5 addresses are looked up, one per second
};
