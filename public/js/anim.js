// The only file that touches Motion. An animation decorates a state that is already right: when it cannot run
// (reduced motion, hidden tab, Motion missing) or stalls halfway, the element jumps to its end state.
const springOptions = () => ({ type: globalThis.Motion?.spring, stiffness: 420, damping: 32 });
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const still = () => reduced() || document.hidden || !globalThis.Motion;

const active = new WeakMap(); // element -> ends its running animation
const last = v => Array.isArray(v) ? v.at(-1) : v;
// Freezes a running animation where it is now, e.g. when a finger grabs the element.
export function stop(el) { active.get(el)?.(true); }

function run(el, to, options, clear) {
  const finish = () => { for (const k in to) el.style[k] = clear ? '' : last(to[k]); };
  stop(el);
  if (still()) { finish(); return Promise.resolve(); }
  return new Promise(resolve => {
    const animation = globalThis.Motion.animateMini(el, to, options);
    const end = frozen => {
      if (active.get(el) !== end) return;
      active.delete(el);
      clearTimeout(net);
      const now = getComputedStyle(el), at = Object.fromEntries(Object.keys(to).map(k => [k, now[k]]));
      animation.cancel();
      if (frozen === true) Object.assign(el.style, at); else finish();
      resolve();
    };
    const net = setTimeout(end, ((options.duration ?? 0.6) + (options.delay ?? 0)) * 1000 + 200); // rendering can stall without the tab being "hidden"
    active.set(el, end);
    animation.finished.then(end, end);
  });
}

// to: real CSS properties, e.g. { transform: ['translateY(100%)', 'none'], opacity: [0, 1] }. Resolves when it is there.
export const spring = (el, to, { clear = false, ...options } = {}) => run(el, to, { ...springOptions(), ...options }, clear);
// Something that just became visible: tooltip, legend, opened text. Readable from the first frames.
export const appear = (el, y = -4) => spring(el, { opacity: [0, 1], transform: [`translateY(${y}px)`, 'translateY(0px)'] }, { clear: true });
// One-time entrance. Leaves no inline styles behind, so hover styles keep working. From the 12th on they come in together.
export const stagger = (els, { step = 0.03 } = {}) => Promise.all([...els].map((el, i) =>
  run(el, { opacity: [0, 1], transform: ['translateY(12px)', 'translateY(0px)'] }, { ...springOptions(), delay: Math.min(i, 12) * step }, true)));

const counters = new WeakMap(); // element -> { to, stop }
export function countUp(el, to, format = v => String(Math.round(v))) {
  const before = counters.get(el);
  if (before?.to === to && el.textContent) return;
  before?.stop();
  const finish = () => { el.textContent = format(to); };
  if (to == null || still()) { finish(); counters.set(el, { to, stop() {} }); return; }
  const from = before?.to ?? 0;
  const animation = globalThis.Motion.animate(from, to, { duration: 0.6, ease: [.2, .8, .2, 1], onUpdate: v => { el.textContent = format(v); }, onComplete: finish });
  const net = setTimeout(() => { animation.stop(); finish(); }, 800);
  counters.set(el, { to, stop() { clearTimeout(net); animation.stop(); } });
}

// Runs fn exactly once and fades the content around it where the browser can.
export async function viewTransition(fn) {
  if (still() || !document.startViewTransition) return fn();
  const root = document.documentElement;
  let result;
  const change = () => result ??= Promise.resolve(fn());
  root.classList.add('vt');
  const t = document.startViewTransition(change);
  t.ready.catch(() => {}); // rejects when a newer transition replaces this one: not an error
  t.finished.catch(() => {}).then(() => root.classList.remove('vt'));
  await Promise.race([t.updateCallbackDone, new Promise(r => setTimeout(r, 300))]);
  return change(); // still not called after 300 ms: rendering stalled, change anyway
}
