/**
 * The pieces' stories, heard. On the front page a piece turned over to the
 * story on its back is heard where that story happened: Marengo for Napoleon's
 * sword, the Southern Ocean for Shackleton's compass, the deck of the Titanic
 * for Hartley's violin. Turned back, or flicked away, it is gone again.
 *
 * A scene is a place and a few things that happen in it. The place is one or
 * two seamless loops (a sea, and the boat on it), and sometimes music from
 * the story (the hymn, a march a field away, a minuet in the next room). What
 * happens is the piece itself, a moment after it is turned -- the sword drawn,
 * the bell for the seventh round -- and now and then something else, the way
 * room.js has things happen at the table.
 *
 * The places are real recordings and the music is played by MuseScore, as all
 * the game's music is (see assets/sound/CREDITS.md and
 * assets/music/v2/source/README.md). Nothing is synthesised.
 *
 * Nothing is fetched as the page opens: a scene's files are fetched when its
 * card comes to the middle of the row (`prefetch`), and its neighbours' once
 * somebody is flicking through. Turned over before they have arrived, it
 * starts when they do, if the card is still turned.
 *
 * The front page's piano stops while a story is open (music.step), and a
 * scene is part of the noises, so it follows their switch. Like everything
 * else it fails quietly: no Web Audio, no files, and the story is silent.
 */
import { shared, soundOn, onSoundChange } from "./sound.js?v=6e16a2a";
import * as music from "./music.js?v=6e16a2a";

/**
 * Each piece's scene. `beds` loop for as long as it is open, each [file,
 * level]. `music` is [file, level, seconds in, loops]. Each moment is
 * { takes, level, at, every, pan }: one of `takes` at `at` seconds, then again
 * every `every` [lo, hi] seconds if it has one, placed up to `pan` to either
 * side. A file is its path under assets/, without .mp3.
 *
 * Levels are measured, not chosen: each file's loudness while it sounds,
 * brought to where it belongs. A scene's place (its beds and music together)
 * sits where the piano it replaces did, about -40 dBFS; the piece itself, the
 * first thing heard, about where a card turned over is (-34); the things that
 * come back now and then, under the place (-38 to -42).
 */
const S = (f) => `sound/${f}`;
const M = (f) => `music/v2/${f}`;
const SCENES = {
  // The battle of Marengo: muskets across the valley, the guns, the army's
  // fife and drum a field away; the sword drawn.
  "Napoleon's Sword": {
    beds: [[S("story-battle"), 0.13]],
    music: [M("story-march"), 0.083, 1.2, true],
    moments: [
      { takes: [S("story-sword-draw")], level: 0.14, at: 0.3 },
      { takes: [S("story-cannon-1"), S("story-cannon-2"), S("story-cannon-3")], level: 0.11, at: 3, every: [7, 14], pan: 0.6 },
      { takes: [S("story-horses")], level: 0.19, at: 12, every: [30, 45], pan: 0.5 },
    ],
  },
  // A film prop: the clapperboard, and the projector running over the hum of a soundstage.
  "R2D2 Screen Unit": {
    beds: [[S("story-projector"), 0.17], [S("story-filmset"), 0.1]],
    moments: [{ takes: [S("story-clapper")], level: 0.1, at: 0.3 }],
  },
  // A lifeboat on the Southern Ocean: the storm, the boat working in it; the compass opened.
  "Shackleton's Compass": {
    beds: [[S("story-sea-storm"), 0.17], [S("story-lifeboat"), 0.115]],
    moments: [{ takes: [S("story-compass")], level: 0.31, at: 0.3 }],
  },
  // The deck of the Titanic on a still night, the sea at the hull, and the hymn.
  "Titanic's Violin": {
    beds: [[S("story-lapping"), 0.12], [S("story-hull"), 0.074]],
    music: [M("story-violin"), 0.105, 0.8, false],
    moments: [],
  },
  // An ordinary street in Liverpool: traffic, gulls off the river, a bus.
  "Penny Lane Sign": {
    beds: [[S("story-liverpool"), 0.2]],
    moments: [
      { takes: [S("story-gulls-1"), S("story-gulls-2")], level: 0.08, at: 1.2, every: [10, 18], pan: 0.6 },
      { takes: [S("story-bus")], level: 0.11, at: 7, every: [20, 35], pan: 0.4 },
    ],
  },
  // 1964: the bell for the seventh round, and Liston not coming out for it. The crowd goes up.
  "Ali's Gloves": {
    beds: [[S("story-fight-crowd"), 0.186]],
    moments: [
      { takes: [S("story-ring-bell")], level: 0.26, at: 0.3 },
      { takes: [S("story-crowd-roar")], level: 0.11, at: 1.6 },
    ],
  },
  // Water and the light of the moon: a stream at night, and the quill going.
  "Da Vinci's Codex": {
    beds: [[S("story-stream"), 0.17], [S("story-crickets"), 0.093]],
    moments: [
      { takes: [S("story-quill-1"), S("story-quill-2"), S("story-quill-3")], level: 0.086, at: 0.4, every: [3, 7] },
      { takes: [S("story-page")], level: 0.27, at: 9, every: [14, 24] },
    ],
  },
  // The French court: talk in the hall, a minuet next door, silk shoes on the parquet.
  "Antoinette's Shoe": {
    beds: [[S("story-court"), 0.13]],
    music: [M("story-minuet"), 0.083, 0.3, true],
    moments: [
      { takes: [S("story-heels-1"), S("story-heels-2")], level: 0.34, at: 0.5, every: [12, 20], pan: 0.5 },
    ],
  },
};

/** Every file a scene plays, by piece, for the test page to check. */
export const FILES = Object.fromEntries(Object.entries(SCENES).map(([piece, sc]) => [piece, filesOf(sc)]));
export const PIECES_WITH_SCENES = Object.keys(SCENES);

function filesOf(sc) {
  return [...new Set([
    ...sc.beds.map(([f]) => f),
    ...(sc.music ? [sc.music[0]] : []),
    ...sc.moments.flatMap((m) => m.takes),
  ])];
}

const FADE_IN = 1.5;
const FADE_OUT = 0.8;

let wanted = null;                         // the piece whose story is open
let now = null;                            // what is playing: { piece, ac, master, sources, timers }
const buffers = new Map();                 // file -> AudioBuffer
const loading = new Map();                 // piece -> Promise
let decoder = null;
let listening = false;

/** A piece turned over to its story. */
export function open(piece) {
  listen();
  if (!SCENES[piece]) return;
  if (wanted === piece && now) return;
  wanted = piece;
  if (now && now.piece !== piece) stop();
  if (!soundOn()) return;
  music.step(true);
  prefetch(piece).then(() => {
    if (wanted === piece && !now && soundOn()) start(piece);
  });
}

/** Turned back, flicked away, or the page left behind. */
export function close() {
  if (!wanted && !now) return;
  wanted = null;
  stop();
  music.step(false);
}

/** Fetch and decode a piece's files, if they are not here or on their way. */
export function prefetch(piece) {
  const sc = SCENES[piece];
  if (!sc || !globalThis.fetch) return Promise.resolve();
  if (loading.has(piece)) return loading.get(piece);
  const p = Promise.all(filesOf(sc).map(get)).catch(() => {}).then(() => {
    // Something didn't come: try again the next time it is asked for.
    if (filesOf(sc).some((f) => !buffers.has(f))) loading.delete(piece);
  });
  loading.set(piece, p);
  return p;
}

/** What is going on, for tests. */
export function state() {
  return { wanted, playing: now?.piece ?? null, fetched: [...loading.keys()], decoded: buffers.size };
}

/* ---------------- playing ---------------- */

function start(piece) {
  const s = shared();
  if (!s) return;
  const { ac } = s;
  const sc = SCENES[piece];
  try {
    // Straight to the speakers, as the music and the room go: a noise on the
    // page (a card flicked past) must not make the sea duck.
    const master = ac.createGain();
    master.gain.value = 0.0001;
    master.connect(ac.destination);
    const t = ac.currentTime + 0.05;
    master.gain.setValueAtTime(0.0001, t);
    master.gain.exponentialRampToValueAtTime(1, t + FADE_IN);
    now = { piece, ac, master, sources: [], timers: [] };

    for (const [f, level] of sc.beds) {
      const buf = buffers.get(f);
      if (!buf) continue;
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      // From just inside each end, as the room's murmur: a decoder may leave
      // a sliver of silence on an MP3's ends, and a gap in the sea is heard.
      src.loopStart = Math.min(0.06, buf.duration / 4);
      src.loopEnd = Math.max(src.loopStart + 1, buf.duration - 0.06);
      const g = ac.createGain();
      g.gain.value = level;
      src.connect(g);
      g.connect(master);
      src.start(t, src.loopStart + Math.random() * (src.loopEnd - src.loopStart - 1));
      now.sources.push(src);
    }

    if (sc.music) {
      const [f, level, after, loops] = sc.music;
      const buf = buffers.get(f);
      if (buf) {
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.loop = loops;
        const g = ac.createGain();
        g.gain.value = level;
        src.connect(g);
        g.connect(master);
        src.start(t + after);
        now.sources.push(src);
      }
    }

    for (const m of sc.moments) happen(m, m.at);
  } catch {
    stop();
  }
}

/** One of a moment's takes in `after` seconds, and the next after that if it comes back. */
function happen(m, after) {
  const it = now;
  if (!it) return;
  const takes = m.takes.map((f) => buffers.get(f)).filter(Boolean);
  if (takes.length) {
    try {
      const { ac, master } = it;
      const src = ac.createBufferSource();
      src.buffer = takes[Math.floor(Math.random() * takes.length)];
      src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.02;
      const g = ac.createGain();
      g.gain.value = m.level * (1 + (Math.random() * 2 - 1) * 0.12);
      src.connect(g);
      let to = master;
      if (m.pan && ac.createStereoPanner) {
        const p = ac.createStereoPanner();
        p.pan.value = (Math.random() * 2 - 1) * m.pan;
        p.connect(master);
        to = p;
      }
      g.connect(to);
      src.start(ac.currentTime + 0.05 + after);
      it.sources.push(src);
      src.onended = () => { const i = it.sources.indexOf(src); if (i >= 0) it.sources.splice(i, 1); };
    } catch { /* the next one, then */ }
  }
  if (m.every) {
    const [lo, hi] = m.every;
    const wait = after + lo + Math.random() * (hi - lo);
    it.timers.push(setTimeout(() => { if (now === it) happen(m, 0); }, wait * 1000));
  }
}

function stop() {
  const it = now;
  now = null;
  if (!it) return;
  for (const t of it.timers) clearTimeout(t);
  try {
    const t = it.ac.currentTime;
    const g = it.master.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(g.value, 0.0001), t);
    g.exponentialRampToValueAtTime(0.0001, t + FADE_OUT);
    for (const s of it.sources) { try { s.stop(t + FADE_OUT + 0.05); } catch { /* not started */ } }
    setTimeout(() => { try { it.master.disconnect(); } catch { /* gone */ } }, (FADE_OUT + 0.2) * 1000);
  } catch { /* ignore */ }
}

/* ---------------- the switch, and the page ---------------- */

function listen() {
  if (listening) return;
  listening = true;
  onSoundChange(() => {
    if (!soundOn()) { stop(); music.step(false); }
    else if (wanted && !now) {
      const piece = wanted;
      music.step(true);
      prefetch(piece).then(() => { if (wanted === piece && !now && soundOn()) start(piece); });
    }
  });
  // A page left behind goes quiet, and stays so until a card is turned again.
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (globalThis.document.visibilityState === "hidden") close();
  });
}

/* ---------------- the recordings ---------------- */

/**
 * Decoded on an offline context, as the music and the room are: the buffers
 * then play on whichever real context there is, even one an old phone has
 * swapped for another at the first touch.
 */
function get(f) {
  if (buffers.has(f)) return Promise.resolve();
  if (!decoder) {
    try {
      const Off = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
      decoder = Off ? new Off(1, 1, 44100) : shared()?.ac;
    } catch { decoder = shared()?.ac; }
  }
  const dec = decoder;
  if (!dec) return Promise.resolve();
  const decode = (bytes) => new Promise((resolve) => {
    try {
      const p = dec.decodeAudioData(bytes, resolve, () => resolve(null));
      p?.catch?.(() => resolve(null));
    } catch { resolve(null); }
  });
  return fetch(new URL(`../assets/${f}.mp3`, import.meta.url))
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((b) => (b ? decode(b) : null))
    .catch(() => null)
    .then((buf) => { if (buf) buffers.set(f, buf); });
}
