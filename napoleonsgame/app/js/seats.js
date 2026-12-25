/**
 * The host's watch over the seats at a friends' game: who has paused it, who
 * has left, and who has been gone too long.
 *
 * A guest pauses by unticking their own seat's `ready` and starts the game
 * again by ticking it: their own row, so it can never land on top of an
 * answer to a question (which all share one place). Whoever leaves takes
 * their row away. And a phone that goes quiet drops out of `present`, which
 * the live connection keeps by itself; it matters only once the table has been
 * waiting on that player for `patience`.
 */
export function seatWatch({ seats, list, tick, waitingOn, ask, back, changed, patience = 45_000, now = Date.now }) {
  const at = new Map(seats.map((x) => [x.id, { ...x, here: null, gone: 0, asked: false, left: false, how: null }]));
  let paused = null;                       // { id, name }: whose pause it is
  const lifting = new Set();               // unpaused by the host: their row is on its way to saying so
  let choosing = null;                     // the seat being chosen about
  const queue = [];
  let looking = false;
  let again = false;

  const ready = (id) => { lifting.add(id); Promise.resolve(tick(id)).catch(() => lifting.delete(id)); };

  function pause(id) {
    const x = at.get(id);
    if (paused || !x) return;
    paused = { id, name: x.name };
    changed();
  }

  /** The host presses play, whoever paused it. */
  function play() {
    if (!paused) return;
    const { id } = paused;
    paused = null;
    if (!at.get(id)?.host) ready(id);
    changed();
  }

  function question(x, lost) {
    if (x.how === "out" || x.asked || (x.how && !lost)) return;
    x.asked = true;
    queue.push({ x, lost });
    nextQuestion();
  }

  function nextQuestion() {
    if (choosing || !queue.length) return;
    choosing = queue.shift();
    changed();
  }

  /** The host has chosen: "out", "bot", "skip", or "wait" a while longer. */
  function pick(how) {
    if (!choosing) return;
    const { x } = choosing;
    choosing = null;
    x.asked = false;
    x.gone = now();
    if (how !== "wait") { x.how = how; ask(x, how); }
    changed();
    nextQuestion();
  }

  /** Back in time, or back while only skipped or stood in for: their seat is theirs again. */
  function returned(x) {
    const q = queue.findIndex((y) => y.x === x);
    if (q >= 0) queue.splice(q, 1);
    x.asked = false;
    if (choosing?.x === x) { choosing = null; changed(); nextQuestion(); }
    if (x.how && x.how !== "out") { x.how = null; back(x); changed(); }
  }

  /** Who is connected right now, by seat. */
  function present(ids) {
    for (const x of at.values()) {
      if (x.host || x.left) continue;
      if (ids.has(x.id)) { const was = x.here; x.here = true; if (was === false) returned(x); }
      else if (x.here) { x.here = false; x.gone = now(); }        // never seen at all is not gone
    }
  }

  /** Every second or so: has the table been waiting on somebody who isn't there? */
  function check() {
    const x = at.get(waitingOn());
    if (x && x.here === false && !x.left && !x.how && now() - x.gone > patience) question(x, true);
  }

  async function look() {
    if (looking) { again = true; return; }
    looking = true;
    try {
      const rows = await list();
      // Our own row not among them: that is no answer at all.
      if (rows.some((r) => at.get(r.id)?.host)) {
        const by = new Map(rows.map((r) => [r.id, r]));
        for (const x of at.values()) {
          if (x.host || x.left) continue;
          const r = by.get(x.id);
          if (!r) {
            x.left = true;
            // Already being asked about as lost: they have gone for good now.
            const asked = [choosing, ...queue].find((q) => q?.x === x);
            if (asked) { asked.lost = false; changed(); } else question(x, false);
          } else if (r.ready) {
            lifting.delete(x.id);
            if (paused?.id === x.id) { paused = null; changed(); }
          } else if (!lifting.has(x.id)) {
            if (!paused) pause(x.id);
            else if (paused.id !== x.id) ready(x.id);           // two at once: one pause is enough
          }
        }
      }
    } catch { /* offline; the next look will do */ }
    looking = false;
    if (again) { again = false; look(); }
  }

  return {
    pause, play, pick, present, check, look,
    /** What every screen should be showing over the table, or null. */
    stop: () => (choosing ? { kind: "choosing", name: choosing.x.name, lost: choosing.lost }
      : paused ? { kind: "paused", name: paused.name, by: paused.id } : null),
  };
}
