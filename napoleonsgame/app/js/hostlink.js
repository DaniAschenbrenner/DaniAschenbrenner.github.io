/**
 * The host's end of a table with friends: getting the board out, and getting
 * the answers in, over a network that drops things.
 *
 * The game runs on the host's phone and waits, for as long as it takes, on
 * one answer at a time. So neither half may ever lose anything for good:
 *
 * - The board goes out one copy at a time, always the latest. Two at once
 *   could land the wrong way round, and the older one would take back the
 *   question the newer one was asking. One that fails is sent again.
 * - An answer is heard live, but a phone that was asleep, or off the network
 *   for a moment, hears nothing. So while one is awaited the host also looks
 *   for it, every few seconds and whenever the phone wakes.
 */

/**
 * `send(snapshot())` whenever asked, never two at a time. `now()` sends as
 * soon as the line is free; `soon()` waits a moment first, so a burst of
 * changes goes out as one.
 */
export function publisher({ send, snapshot, delay = 120, retry = 2000 }) {
  let timer = null;
  let busy = false;
  let again = false;

  const later = (ms) => { timer ??= setTimeout(now, ms); };

  async function now() {
    clearTimeout(timer);
    timer = null;
    if (busy) { again = true; return; }
    busy = true;
    again = false;
    let failed = false;
    try { await send(snapshot()); } catch (e) { failed = true; console.error(e); }
    busy = false;
    if (failed) later(retry);
    else if (again) now();
  }

  return { now, soon: () => later(delay) };
}

/**
 * One question at a time. `ask(nonce)` promises the answer to it; `hear` takes
 * whatever turned up in the answer's place, from anywhere, and ignores
 * anything that isn't the answer awaited; `look` goes and reads it.
 */
export function answers({ read, every = 4000 }) {
  let waiting = null;
  let looking = false;

  function hear(answer) {
    if (!waiting || !answer || answer.nonce !== waiting.nonce) return false;
    const { resolve, timer } = waiting;
    clearInterval(timer);
    waiting = null;
    resolve(answer.value);
    return true;
  }

  async function look() {
    if (!waiting || looking) return;
    looking = true;
    try { hear(await read()); } catch { /* offline; the next look will do */ }
    finally { looking = false; }
  }

  const ask = (nonce) => new Promise((resolve) => {
    waiting = { nonce, resolve, timer: setInterval(look, every) };
  });

  /** The one awaited is not coming: they have left. */
  const drop = () => { clearInterval(waiting?.timer); waiting = null; };

  return { ask, hear, look, drop };
}
