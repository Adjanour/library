 /**
  * Shared motion helpers so every surface transitions the same way.
  * Micro-transitions: short exits, slightly longer entrances.
  */

/** True the first time the app shell paints in this browser session. */
let firstPaint = true;
export function firstAppPaint(): boolean {
  const first = firstPaint;
  firstPaint = false;
  return first;
}

/** The user asked the system for reduced motion, or set an in-app override. */
export function reducedMotion(): boolean {
  try {
    const override = localStorage.getItem('library-motion');
    if (override === 'reduced') return true;
    if (override === 'full') return false;
  } catch { /* storage unavailable: fall through to the OS preference */ }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
