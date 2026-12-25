/**
 * Music: one piece for the front page, another for the table.
 *
 *   home -- "The Front Door": a solo upright piano playing hot stride, the band's
 *           pianist warming the room up as you come down the stairs. G major, 84
 *           seconds. A four-bar riff plays once as the page opens; then it loops
 *           from bar 5, so the riff is an arrival, not a refrain.
 *   game -- "Lot Number": a small band, sneaky and in a minor key. A low clarinet
 *           with the tune, a muted trumpet, the piano's left hand, a plucked bass
 *           and brushes; 172.5 seconds, going round and round. It comes in two
 *           layers recorded to the same length:
 *             bed     -- always there while the music is on.
 *             tension -- the bass walking on 2 and 4, a bassoon ticking on the
 *                        off-beats, woodblocks. Brought up while a piece is up for
 *                        auction, let go a beat after the gavel: busier, no louder.
 *
 * Both layers start at the same instant and the same place and loop on the same
 * length, so the tension layer is always in time with the bed: only its loudness
 * ever moves. The game's piece has sections that each sound different; at the
 * table it starts at the top of one, chosen afresh, so an evening does not
 * always open the same way.
 *
 * Both are written in MuseScore: the scores and the scripts that make them are in
 * assets/music/v2/source/. The first music, "The Basement" (one piece for both, in
 * assets/music/), is kept in TRACKS: set VERSION to "v1" to hear it again.
 *
 * Who hears it: on by default on the front page. At the table it starts off,
 * for everybody -- the room's own noises are enough to sit down to -- until
 * the note at the top is pressed; the table remembers that apart from the
 * front page (its own key), so the piano can be on and the band off.
 *
 * Only the page in front plays. A page in a tab you have left goes quiet, so
 * the front page's piano is never heard over the table's band. With two of
 * the game's pages showing side by side, the one that started last plays,
 * and clicking into the other takes the music back.
 *
 * It starts as soon as the browser lets anything play: straight away at the
 * table in Chrome or Edge, which count the click in the lobby; elsewhere at
 * the first touch of anything on the page (sound.js listens for that).
 *
 * It sits well under the noises, and like them it fails quietly: no Web Audio,
 * no files, and there is simply no music.
 */
import { shared, onRunning, onceUp } from "./sound.js?v=a8bbc89";

const music = (path) => new URL(`../assets/music/${path}`, import.meta.url);

/**
 * Each piece: its files (a bed, and for the table a tension layer), the length of
 * a bar in seconds, how many bars, the bar its loop goes back to, and the bars
 * the table may start from. Found from this file rather than from the page, so
 * any page can play them.
 */
const TRACKS = {
  v2: {
    home: { files: { bed: music("v2/home.mp3") }, bar: 4 * 60 / 160, bars: 56, loopFrom: 5, starts: [1] },
    game: {
      files: { bed: music("v2/game-bed.mp3"), tension: music("v2/game-tension.mp3") },
      bar: 4 * 60 / 128, bars: 92, loopFrom: 1, starts: [1, 21, 37, 53, 77],
    },
  },
  v1: {
    home: { files: { bed: music("bed.mp3") }, bar: 4 * 60 / 138, bars: 112, loopFrom: 1, starts: [1] },
    game: {
      files: { bed: music("bed.mp3"), tension: music("tension.mp3") },
      bar: 4 * 60 / 138, bars: 112, loopFrom: 1, starts: [1, 33, 49, 81],
    },
  },
};
const VERSION = "v2";
const LEVEL = 0.09;                       // the whole of it, under the noises

let fallback = true;                      // what this page starts with, unasked
let stored = null;                        // what this phone was last told
let key = "dani_music";                   // where that is kept: each page says
const recall = () => {
  stored = null;
  try {
    const s = localStorage.getItem(key);
    if (s === "on" || s === "off") stored = s === "on";
  } catch { /* private window */ }
};
recall();

let track = TRACKS[VERSION].game;
let ac = null;
let master = null;
let upper = null;                         // the tension layer's own gain
let sources = [];
let loading = null;
let buffers = null;
let tense = false;
let startedAt = 0;                        // when what is playing started, and how far into the piece
let startedFrom = 0;
let level = 1;                            // of LEVEL: the piece after a win is quieter
let held = false;                         // faded out for the end of the game
let listening = false;
let away = globalThis.document?.visibilityState === "hidden";  // this page is not the one in front
let yielded = false;                      // another of the game's pages has the music
let aside = false;                        // a piece's story is open on the front page (see step)
const me = Math.random().toString(36).slice(2);
let channel = null;                       // to the game's other pages in this browser

export const musicOn = () => stored ?? fallback;

/**
 * Says which piece this page plays ("home" for the front page, "game" for the
 * table) and what it starts with, before anyone has chosen: on for the front
 * page and solo, the host's phone in a room; off for a guest's.
 */
export function setup({ on = true, track: name = "game", version = VERSION, key: k = "dani_music" } = {}) {
  fallback = on;
  if (k !== key) { key = k; recall(); }
  choose(name, version);
  // Fetched and decoded as soon as the page is up, so it is ready by the time
  // it may play.
  if (musicOn()) onceUp(() => { if (musicOn()) preload(); });
  if (listening) return;
  listening = true;
  // Started on a context still asleep, it simply waits there and comes in
  // when the context wakes. Only one that has been thrown away for a new
  // one (an old phone's, see sound.js) needs starting again.
  onRunning((now) => {
    if (ac && ac !== now) { sources = []; master = null; upper = null; ac = null; }
    refresh();
  });
  watchPages();
}

/**
 * The music goes with the page you are looking at: quiet in a tab left behind,
 * and quiet while another of the game's pages plays.
 */
function watchPages() {
  const doc = globalThis.document;
  const win = globalThis.window;
  if (!doc || !win) return;
  const front = () => {
    away = doc.visibilityState === "hidden";
    if (!away) yielded = false;
    refresh();
  };
  doc.addEventListener("visibilitychange", front);
  win.addEventListener("focus", front);
  win.addEventListener("pageshow", front);
  win.addEventListener("pagehide", () => {
    const was = sources.length > 0;
    away = true;
    refresh();
    // Leaving with the music on: a page that gave it up may take it back.
    if (was) tell({ gone: true });
  });
  try {
    channel = new BroadcastChannel("dani_music");
    channel.onmessage = ({ data }) => {
      if (!data || data.id === me) return;
      if (data.gone) {
        if (yielded && !away) { yielded = false; refresh(); }
        return;
      }
      yielded = true;
      refresh();
    };
  } catch { /* no BroadcastChannel: a hidden page still goes quiet */ }
}

function tell(what) {
  try { channel?.postMessage({ id: me, ...what }); } catch { /* ignore */ }
}

/** Another piece (the test page plays each in turn): stops this one, and starts that if the music is on. */
export function choose(name, version = VERSION) {
  const next = TRACKS[version]?.[name];
  if (!next || next === track) return;
  stop(0.3);
  track = next;
  buffers = null;
  loading = null;
  refresh();
}

export function setMusic(wanted) {
  stored = Boolean(wanted);
  try { localStorage.setItem(key, stored ? "on" : "off"); } catch { /* ignore */ }
  refresh();
}

/** Start or stop to match the note in the corner. */
export function refresh() {
  try {
    if (musicOn() && !held && !away && !yielded) start();
    else stop();
  } catch { /* never the game's problem */ }
}

/** A piece is up (true) or the auction is over (false). */
export function tension(up) {
  tense = Boolean(up);
  try {
    if (!upper || !ac) return;
    const t = ac.currentTime;
    const g = upper.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    // In over a couple of seconds as the piece comes out; out more slowly,
    // a beat after the gavel, so the room breathes out.
    if (tense) g.linearRampToValueAtTime(1, t + 2.2);
    else g.linearRampToValueAtTime(0, t + (up === false ? 4 : 0.01));
  } catch { /* ignore */ }
}

/**
 * A piece's story, turned over on the front page, is heard where it happened
 * (scenes.js): the pianist stops while it is, and picks up where he left off
 * when the card is turned back. Faded, not stopped, so the tune runs on under
 * the silence rather than starting again from the top.
 */
export function step(away_) {
  aside = Boolean(away_);
  try {
    if (!master || !ac) return;
    const t = ac.currentTime;
    const g = master.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(g.value, 0.0001), t);
    if (aside) g.exponentialRampToValueAtTime(0.0001, t + 1.2);
    else g.exponentialRampToValueAtTime(LEVEL * level, t + 2);
  } catch { /* ignore */ }
}

/**
 * The end of the evening: the music bows out while the money is counted. It
 * plays to the end of the phrase it is in, four bars, sinking as it goes, and
 * dies away there. `now`: no time for that, the page is going.
 */
export function fadeAway(seconds = 3, { now = false } = {}) {
  held = true;
  if (now || !sources.length || !ac) { stop(seconds); return; }
  const phrase = 4 * track.bar;
  const into = (startedFrom + ac.currentTime - startedAt) % phrase;
  const left = phrase - into;
  // Hardly begun, or as good as over: to the end of the next one, or this.
  stop(Math.max(1.5, left < 1.5 ? left + phrase / 2 : left), { phrase: true });
}

/** Back on a page that had faded its music out on the way somewhere else. */
export function back() {
  held = false;
  refresh();
}

/**
 * Your own win: the front page's piano, quietly, once the table's music has
 * gone. Only for somebody who has the music on.
 */
export function encore() {
  if (!musicOn()) return;
  stop(1);
  track = TRACKS[VERSION].home;
  buffers = null;
  loading = null;
  tense = false;
  level = 0.6;
  held = false;
  refresh();
}

function start() {
  const shared_ = shared();
  if (!shared_) return;
  if (sources.length) return;             // already playing
  ac = shared_.ac;
  if (!buffers) {
    const wanted = track;
    loading ??= load(decoderFor(ac), wanted).then(
      (b) => { if (track === wanted) { buffers = b; loading = null; refresh(); } },
      () => { loading = null; },
    );
    return;
  }
  // Straight to the speakers rather than through the noises' limiter, so a
  // gavel does not make the band duck.
  master = ac.createGain();
  master.gain.value = 0.0001;
  master.connect(ac.destination);
  upper = ac.createGain();
  upper.gain.value = tense ? 1 : 0;
  upper.connect(master);

  const at = ac.currentTime + 0.08;
  const bar = track.starts[Math.floor(Math.random() * track.starts.length)];
  const from = (bar - 1) * track.bar;
  for (const [name, buf] of Object.entries(buffers)) {
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    // The files are cut to the piece exactly; if a decoder has left a sliver
    // of padding on the end, go round before it. The front page's goes round
    // to bar 5, past the riff it opened with.
    src.loopEnd = Math.min(track.bars * track.bar, buf.duration);
    src.loopStart = Math.min((track.loopFrom - 1) * track.bar, src.loopEnd - 1);
    src.connect(name === "tension" ? upper : master);
    src.start(at, Math.min(from, src.loopEnd - 1));
    sources.push(src);
  }
  master.gain.setValueAtTime(0.0001, at);
  if (!aside) master.gain.exponentialRampToValueAtTime(LEVEL * level, at + 2.5);
  startedAt = at;
  startedFrom = from;
  tell({ playing: true });                // the game's other pages go quiet
}

/**
 * What the music is decoded on. Three minutes of it, in two layers, unpacked
 * at a phone's full rate is over 130 MB, and an iPhone short of memory closes
 * the page for it; at this rate it is half that, and as quietly as it plays
 * nothing is missed. A browser that won't have the rate gets the usual one.
 */
const RATE = 24_000;
function decoderFor(fallbackTo) {
  const Off = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Off) return fallbackTo ?? null;
  for (const rate of [RATE, 44_100]) {
    try { return new Off(2, 1, rate); } catch { /* the next */ }
  }
  return fallbackTo ?? null;
}

/**
 * Decoded on an offline context, so the buffers do not belong to the real one
 * -- which an old phone may swap for another at the first touch -- and play
 * just as well on whichever there is.
 */
function preload() {
  if (buffers || loading) return;
  try {
    const decoder = decoderFor();
    if (!decoder) return;                 // load on the first tap instead
    const wanted = track;
    loading = load(decoder, wanted).then(
      (b) => { if (track === wanted) { buffers = b; loading = null; refresh(); } },
      () => { loading = null; },
    );
  } catch { /* load on the first tap instead */ }
}

function stop(seconds = 0.6, { phrase = false } = {}) {
  if (!sources.length || !ac) return;
  const going = sources;
  const gain = master;
  sources = [];
  master = null;
  upper = null;
  try {
    const t = ac.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
    // To the end of a phrase: still there for the last of it, and then let go.
    const tail = phrase ? 0.9 : 0;
    if (phrase) gain.gain.linearRampToValueAtTime(Math.max(gain.gain.value * 0.45, 0.0001), t + seconds);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds + tail);
    for (const s of going) s.stop(t + seconds + tail + 0.05);
    setTimeout(() => { try { gain.disconnect(); } catch { /* gone */ } }, (seconds + tail + 0.2) * 1000);
  } catch { /* ignore */ }
}

async function load(ac, { files }) {
  const out = {};
  await Promise.all(Object.entries(files).map(async ([name, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(url);
    const bytes = await res.arrayBuffer();
    out[name] = await new Promise((ok, no) => {
      // The old callback form as well, for the Safari that has no promise one.
      const p = ac.decodeAudioData(bytes, ok, no);
      p?.then?.(ok, no);
    });
  }));
  return out;
}

/** Every piece's files, for the test page to check. */
export const FILES = Object.fromEntries(Object.entries(TRACKS).flatMap(([v, pieces]) =>
  Object.entries(pieces).flatMap(([name, t]) =>
    Object.entries(t.files).map(([layer, url]) => [`${v}/${name}/${layer}`, { url, seconds: t.bars * t.bar }]))));
