// Theme choice. The inline script in index.html sets data-theme before first paint; this keeps it up to date.
import { segmented } from './ui.js';

const KEY = 'phonedeals-theme';
const osDark = matchMedia('(prefers-color-scheme: dark)');
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let choice = ['light', 'dark'].includes(read()) ? read() : 'system';
const controls = [];

export const theme = () => document.documentElement.dataset.theme;
function apply() {
  const next = choice === 'system' ? (osDark.matches ? 'dark' : 'light') : choice;
  const changed = next !== theme();
  document.documentElement.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  controls.forEach(c => c.set(choice));
  if (changed) document.dispatchEvent(new CustomEvent('themechange', { detail: { theme: next } }));
}
export function setTheme(value) {
  choice = value;
  try { localStorage.setItem(KEY, value); } catch { /* storage blocked: the choice lasts this visit */ }
  apply();
}
osDark.addEventListener('change', apply);

// A new three-way control. Every control on the page stays in sync.
export function themeControl() {
  const c = segmented({
    label: 'Thema', iconsOnly: true, value: choice, onChange: setTheme,
    options: [{ value: 'system', label: 'Systeem', icon: 'monitor' }, { value: 'light', label: 'Licht', icon: 'sun' }, { value: 'dark', label: 'Donker', icon: 'moon' }],
  });
  controls.push(c);
  return c.el;
}
apply();
