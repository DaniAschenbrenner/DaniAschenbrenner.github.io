/**
 * The room: what is going on around the table while the game is played.
 *
 * The table is in a back room off a club. Through the wall there is a room
 * full of men talking low, with dice and chips in it somewhere, never quite
 * words. Now and then something happens at the next chair -- ice turned in a
 * glass, a drink poured and put down, a slow breath of cigar smoke, a cough,
 * a chair creaking -- and now and then something out at the bar comes through
 * the wall: a laugh, a cocktail shaker, two glasses touched.
 *
 * And when a piece comes up for auction the room hushes, as a room does when
 * a lot is called: the murmur sinks and darkens and nothing else stirs, until
 * a beat after the gavel, when it comes back. (The music does its own thing
 * at the same moment: see music.tension.)
 *
 * Every one of these is a real recording, like every noise in the game (see
 * sound.js and assets/sound/CREDITS.md). "Through the wall" is nothing more
 * than filters on them: the top taken off, as a wall takes it off.
 *
 * It is part of the noises, so it follows their switch. Every phone at a table
 * plays its own -- a crowd is a crowd, and four of them out of step only make a
 * bigger one -- but in a room each phone has things happen less often, so the
 * table between them is no busier than one phone on its own.
 *
 * Like everything else it fails quietly: no Web Audio, no files, and the room
 * is simply silent.
 */
import { shared, onRunning, soundOn, onSoundChange, makeRoom, placeAt } from "./sound.js?v=a8bbc89";

/** The murmur behind the wall, a seamless loop (assets/sound/source/loops.txt). */
const MURMUR = "murmur";

/**
 * What happens, and how often (`weight`). `near` is in the room with you,
 * placed beside you and heard in the room's own echo; otherwise it is out at
 * the bar, and heard through the wall. A thing is one or more recordings, each
 * of [noise, level, seconds after the first]. A noise is one of TAKES.
 */
const TAKES = {
  ice: ["ice-1", "ice-2", "ice-3"],
  pour: ["pour"],
  glass: ["glass-down-1", "glass-down-2"],
  smoke: ["smoke-1", "smoke-2", "smoke-3"],
  cough: ["cough-1", "cough-2", "cough-3"],
  chair: ["chair-creak-1", "chair-creak-2"],
  laugh: ["laugh-1", "laugh-2", "laugh-3"],
  shaker: ["shaker"],
  clink: ["clink-1", "clink-2"],
};

const THINGS = {
  // A drink: poured, and the glass set down.
  pour: { near: true, weight: 2, play: [["pour", 0.33, 0], ["glass", 0.22, 4.0]] },
  // A sip: the ice turned over, and sometimes the glass put back down.
  sip: { near: true, weight: 3, play: [["ice", 0.4, 0]], then: [0.5, ["glass", 0.2, 1.3]] },
  smoke: { near: true, weight: 2, play: [["smoke", 0.08, 0]] },
  cough: { near: true, weight: 1, play: [["cough", 0.1, 0]] },
  chair: { near: true, weight: 1, play: [["chair", 0.38, 0]] },
  // A table at the bar laughing: one man, then sometimes another.
  laugh: { near: false, weight: 2, play: [["laugh", 0.1, 0]], then: [0.4, ["laugh", 0.07, 0.7]] },
  shaker: { near: false, weight: 1, play: [["shaker", 0.35, 0]] },
  toast: { near: false, weight: 1, play: [["clink", 0.2, 0], ["clink", 0.15, 0.06]] },
};

/** Every file the room plays, for the test page to check. */
export const FILES = [MURMUR, ...Object.values(TAKES).flat()];

// Levels, measured rather than chosen: the murmur averages 8 dB under the
// band; a thing in the room peaks about 5 dB under a knock for somebody's
// go, once placed (placeAt takes it down by about half again); a thing at
// the bar averages about where the murmur does. None comes near a bid. Each
// level in THINGS is set from its recording's own loudness, so they differ.
const MURMUR_LEVEL = 0.12;
// The whole room, brought down as far as the table's own noises were (Dani, Dec 2026).
const ROOM_LEVEL = 0.72;
const HUSHED = 0.35;                       // of the murmur, while a piece is up
const WALL = 1400;                         // Hz: what gets through the wall
const WALL_HUSHED = 800;

let wanted = false;                        // this page has a room (the table)
let ended = false;                         // the evening is over
let hushed = false;
let solo = true;
let ac = null;
let master = null;                         // all of it: on, off, faded at the end
let murmurGain = null;
let walls = [];                            // the murmur's two low-passes
let bar = null;                            // the way in for things through the wall
let echo = null;                           // the room's echo, for things in it
let murmur = null;                         // the playing loop
let timer = null;
let loading = null;
let asked = false;                         // the recordings may be fetched now
let guard = null;                          // a hush that nothing ended
const buffers = new Map();

/**
 * This page is the table: the room starts as soon as the noises may play.
 * `solo`: only this phone at the table, so things happen at the usual rate.
 */
export function setup({ solo: alone = true } = {}) {
  if (wanted) return;
  wanted = true;
  solo = alone;
  // After the table's own noises have had a second to come in.
  setTimeout(() => { asked = true; preload(); }, 1200);
  onRunning((now) => {
    if (ac && ac !== now) forget();        // an old phone's context, thrown away
    refresh();
  });
  onSoundChange(refresh);
}

/** Start or stop to match the noises' switch. */
export function refresh() {
  try {
    if (wanted && !ended && soundOn()) start();
    else stop();
  } catch { /* never the game's problem */ }
}

/** A piece is up (true), or the auction is over (false). */
export function hush(up) {
  const was = hushed;
  hushed = Boolean(up);
  if (was === hushed) return;
  // Every lot ends in a gavel; should one ever not, the room doesn't wait
  // for it all evening.
  clearTimeout(guard);
  if (hushed) guard = setTimeout(() => hush(false), 120_000);
  try {
    if (!murmurGain || !ac) return;
    const t = ac.currentTime;
    // Down as the lot comes out; back up a beat after the gavel, slowly, as
    // the room starts talking again.
    const at = hushed ? t : t + 1;
    const tau = hushed ? 0.6 : 1.3;
    murmurGain.gain.cancelScheduledValues(t);
    murmurGain.gain.setValueAtTime(murmurGain.gain.value, t);
    murmurGain.gain.setTargetAtTime(MURMUR_LEVEL * (hushed ? HUSHED : 1), at, tau);
    for (const f of walls) {
      f.frequency.cancelScheduledValues(t);
      f.frequency.setValueAtTime(f.frequency.value, t);
      f.frequency.setTargetAtTime(hushed ? WALL_HUSHED : WALL, at, tau);
    }
    // And when it is over, something soon: the room breathing out.
    if (!hushed) next(4, 10);
  } catch { /* ignore */ }
}

/** The end of the evening: the room goes quiet with the music. */
export function fadeAway(seconds = 4) {
  ended = true;
  stop(seconds);
}

/** One of THINGS, now (or one chosen at random): for the test page. */
export function happen(name) {
  try {
    if (!master) return false;
    return play(name ?? choose());
  } catch { return false; }
}

/* ---------------- playing ---------------- */

function start() {
  if (master) return;                      // already on
  const s = shared();
  if (!s) return;
  if (!buffers.has(MURMUR)) { if (asked) preload(); return; }
  ac = s.ac;

  // Straight to the speakers, as the music goes, rather than through the
  // noises' limiter: a gavel landing must not make the whole room duck.
  master = ac.createGain();
  master.gain.value = 0.0001;
  master.connect(ac.destination);

  // The murmur, through the wall: two low-passes, for a wall's steep fall.
  murmurGain = ac.createGain();
  murmurGain.gain.value = MURMUR_LEVEL * (hushed ? HUSHED : 1);
  murmurGain.connect(master);
  walls = [0, 1].map(() => {
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = hushed ? WALL_HUSHED : WALL;
    return f;
  });
  walls[0].connect(walls[1]);
  walls[1].connect(murmurGain);

  const buf = buffers.get(MURMUR)[0];
  murmur = ac.createBufferSource();
  murmur.buffer = buf;
  murmur.loop = true;
  // From just inside each end: a decoder may leave a sliver of silence on an
  // MP3's ends, and a gap in a crowd is heard where a jump in it is not.
  murmur.loopStart = Math.min(0.06, buf.duration / 4);
  murmur.loopEnd = Math.max(murmur.loopStart + 1, buf.duration - 0.06);
  murmur.connect(walls[0]);
  const at = ac.currentTime + 0.05;
  murmur.start(at, murmur.loopStart + Math.random() * (murmur.loopEnd - murmur.loopStart - 1));

  // Things at the bar come through a wall of their own, a little thinner
  // than the murmur's so a laugh carries.
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1800;
  lp.connect(master);
  bar = lp;
  try { echo = makeRoom(ac, master); } catch { echo = null; }

  master.gain.setValueAtTime(0.0001, at);
  master.gain.exponentialRampToValueAtTime(ROOM_LEVEL, at + 3);
  next(6, 15);
}

function stop(seconds = 0.6) {
  clearTimeout(timer);
  timer = null;
  if (!master || !ac) return;
  const gain = master;
  const going = murmur;
  forget();
  try {
    const t = ac.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    going?.stop(t + seconds + 0.05);
    setTimeout(() => { try { gain.disconnect(); } catch { /* gone */ } }, (seconds + 0.2) * 1000);
  } catch { /* ignore */ }
}

function forget() {
  master = null; murmurGain = null; walls = []; bar = null; echo = null; murmur = null;
}

/** The next thing to happen, in `lo` to `hi` seconds (twice that with others at the table). */
function next(lo = 12, hi = 35) {
  clearTimeout(timer);
  const k = solo ? 1 : 2;
  timer = setTimeout(tick, (lo + Math.random() * (hi - lo)) * k * 1000);
}

let lastThing = null;
function tick() {
  timer = null;
  if (!master) return;
  // Nothing while a piece is up, or while nobody is looking.
  if (hushed) return;                      // hush(false) starts it again
  if (globalThis.document?.hidden) { next(5, 10); return; }
  try { play(choose()); } catch { /* the next one, then */ }
  next();
}

/** A thing at random, by weight, and never the same thing twice running. */
function choose() {
  const names = Object.keys(THINGS).filter((n) => n !== lastThing);
  const total = names.reduce((s, n) => s + THINGS[n].weight, 0);
  let r = Math.random() * total;
  for (const n of names) { r -= THINGS[n].weight; if (r <= 0) return n; }
  return names[0];
}

function play(name) {
  const thing = THINGS[name];
  if (!thing) return false;
  lastThing = name;
  const parts = [...thing.play];
  if (thing.then && Math.random() < thing.then[0]) parts.push(thing.then[1]);
  // Somewhere round you: a chair or two away, to one side or the other.
  const side = Math.random() < 0.5 ? -1 : 1;
  const where = { distance: 0.5 + Math.random() * 0.4, pan: side * (0.3 + Math.random() * 0.5) };
  let played = false;
  for (const [noise, level, after] of parts) {
    const takes = TAKES[noise].map((f) => buffers.get(f)?.[0]).filter(Boolean);
    if (!takes.length) continue;
    const to = thing.near ? placeAt(ac, where, master, echo) : bar;
    const src = ac.createBufferSource();
    src.buffer = takes[Math.floor(Math.random() * takes.length)];
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.03;
    const g = ac.createGain();
    g.gain.value = level * (1 + (Math.random() * 2 - 1) * 0.15);
    src.connect(g);
    g.connect(to);
    src.start(ac.currentTime + 0.02 + after);
    played = true;
  }
  return played;
}

/* ---------------- the recordings ---------------- */

/**
 * Fetched and decoded on an offline context, as the music is: the buffers
 * then play on whichever real context there is, even one an old phone has
 * swapped for another at the first touch.
 */
function preload() {
  if (loading || !globalThis.fetch || !globalThis.document) return;
  let decoder = null;
  try {
    const Off = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
    // The murmur is long, and heard through a wall: half the rate, half the memory.
    try { decoder = Off ? new Off(1, 1, 24000) : null; } catch { decoder = new Off(1, 1, 44100); }
    decoder ??= shared()?.ac;
  } catch { decoder = shared()?.ac; }
  if (!decoder) return;
  const decode = (bytes) => new Promise((resolve) => {
    try {
      const p = decoder.decodeAudioData(bytes, resolve, () => resolve(null));
      p?.catch?.(() => resolve(null));
    } catch { resolve(null); }
  });
  const get = (f) => fetch(new URL(`../assets/sound/${f}.mp3`, import.meta.url))
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((b) => (b ? decode(b) : null))
    .catch(() => null)
    .then((buf) => { if (buf) buffers.set(f, [buf]); });
  // The murmur first, and the room can start; the rest as they come.
  loading = get(MURMUR).then(() => {
    // Not there: no room, until the noises are next switched on and it is tried again.
    if (!buffers.has(MURMUR)) { loading = null; return null; }
    refresh();
    return Promise.all(FILES.filter((f) => f !== MURMUR).map(get));
  });
}
