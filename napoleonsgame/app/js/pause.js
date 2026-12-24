/**
 * The table held still while something is being read.
 *
 * Some moments are worth stopping for: something done to you, the value your
 * Spy turned over, Napoleon explaining the table. While one of those is up,
 * nobody at the table makes their next move -- the computer players wait,
 * and so does the question to you -- until it has been tapped away.
 *
 * Anything may hold the table; it goes on once nothing does. Playing alone
 * this stops the whole game. Online one phone cannot stop everybody else's,
 * so there it only stops the phone's own clock (table.js).
 */

let holds = 0;
let waiters = [];

/** Hold the table. Returns the function that lets go of it (once). */
export function hold() {
  holds++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds = Math.max(0, holds - 1);
    if (!holds) {
      const go = waiters;
      waiters = [];
      for (const fn of go) fn();
    }
  };
}

/** Whether anything is holding the table right now. */
export const held = () => holds > 0;

/** Resolves as soon as nothing is holding the table. */
export function clear() {
  if (!holds) return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}

/**
 * One thing to read at a time. Something done to you, your Spy's look and
 * Napoleon each wait for whatever is up before them to be tapped away, so
 * two "tap to continue"s are never on screen together. `show` puts its thing
 * up and returns a promise that settles once it has gone. The table is held
 * from the moment it is queued, so nothing moves on while it waits its turn.
 * Resolves when `show`'s promise has.
 */
let line = Promise.resolve();

export function turn(show) {
  const release = hold();
  const mine = line.then(() => show()).catch(() => {}).then(release);
  line = mine;
  return mine;
}

/**
 * Something on screen that goes at a tap, a click, Space or Enter -- the
 * keys anybody reaches for to say "go on". Calls `onDone` once. The first
 * moment it is up is ignored, so the tap that brought it up (or a key held
 * down) cannot also take it away. Returns a function that removes the
 * listeners without calling `onDone`.
 */
const open = [];                      // what is up, newest last: a key goes to that one

export function dismissible(node, onDone, { after = 350, ignore = null } = {}) {
  const since = Date.now();
  let over = false;
  const finish = (ev) => {
    if (over || Date.now() - since < after || ignore?.(ev)) return;
    over = true;
    ev?.preventDefault?.();
    ev?.stopPropagation?.();
    off();
    onDone();
  };
  const me = {};
  open.push(me);
  const onKey = (ev) => {
    if (open.at(-1) !== me) return;
    if (ev.key === " " || ev.key === "Enter" || ev.key === "Spacebar") finish(ev);
  };
  const off = () => {
    const i = open.indexOf(me);
    if (i >= 0) open.splice(i, 1);
    node?.removeEventListener?.("click", finish);
    globalThis.document?.removeEventListener?.("keydown", onKey, true);
  };
  node?.addEventListener?.("click", finish);
  globalThis.document?.addEventListener?.("keydown", onKey, true);
  return off;
}
