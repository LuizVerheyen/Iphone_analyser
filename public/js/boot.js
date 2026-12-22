// Ends the loading screen, which index.html draws and animates without any script.
import { reduced } from './anim.js';

const CYCLE = 1850, FULL = 1300; // ms, as the keyframes in index.html: one round, and the moment the icon is complete
const boot = document.getElementById('boot');
export const logo = boot.querySelector('svg').cloneNode(true); // the login screens show the same icon
const wait = ms => new Promise(r => setTimeout(r, ms));

// The scripts run: the "laadt niet" message is no longer needed.
export function started() {
  clearTimeout(globalThis.bootTimer);
  boot.querySelector('[role="alert"]').hidden = true;
  delete boot.dataset.late;
}

let gone = null;
export const booted = () => gone ??= finish().catch(console.error).then(() => boot.remove());
// Timers next to every animation: rendering can stall, and the screen has to go anyway.
async function finish() {
  if (reduced() || document.hidden) return;
  const arrow = boot.querySelector('.logo-arrow'), opacity = +getComputedStyle(arrow).opacity;
  let left = 0;
  const ends = boot.getAnimations({ subtree: true }).map(a => {
    const now = a.currentTime ?? 0, round = Math.floor(now / CYCLE);
    left = Math.max(left, FULL - (now - round * CYCLE));
    a.effect.updateTiming({ iterations: round + FULL / CYCLE, fill: 'forwards' }); // stops at the complete icon
    return a.finished;
  });
  if (opacity < 1) arrow.animate({ opacity: [opacity, 1] }, 150); // it was fading out already: bring it back
  await Promise.race([Promise.all(ends), wait(left + 300)]);
  await wait(250);
  boot.classList.add('is-leaving');
  await Promise.race([boot.animate({ opacity: [1, 0] }, { duration: 250, fill: 'forwards' }).finished, wait(500)]);
}
