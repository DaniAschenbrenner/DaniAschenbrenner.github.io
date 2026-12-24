/**
 * Keeps the screen on while a game is being played. A phone that goes to sleep
 * between goes misses what happens, and the host's phone is running the game
 * for everybody. Where a browser can't, or won't on a low battery, the screen
 * simply sleeps as it always did.
 */

let wanted = false;
let lock = null;
let asking = false;

async function hold() {
  if (!wanted || lock || asking || document.visibilityState !== "visible") return;
  asking = true;
  try {
    const got = await navigator.wakeLock.request("screen");
    if (!wanted) { got.release().catch(() => {}); return; }
    lock = got;
    // The browser takes it back whenever the page is put away.
    got.addEventListener("release", () => { if (lock === got) lock = null; });
  } catch { /* not now; the next touch, or coming back to the page, asks again */ }
  finally { asking = false; }
}

export function keepAwake() {
  if (wanted || !globalThis.navigator?.wakeLock || !globalThis.document?.addEventListener) return;
  wanted = true;
  document.addEventListener("visibilitychange", hold);
  document.addEventListener("pointerdown", hold);
  hold();
}

export function letSleep() {
  wanted = false;
  const had = lock;
  lock = null;
  had?.release().catch(() => {});
}
