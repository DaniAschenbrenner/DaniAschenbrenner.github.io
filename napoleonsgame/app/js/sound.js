/**
 * Sound: every noise in the game is a recording of a real thing in a room
 * with a card table in it. Nothing is synthesised.
 *
 * Cards dealt, laid down, turned over, slid and tossed aside; a chip set
 * down for a bid; chips raked in; banknotes counted out; the gavel, rapped and tapped; a bell on the
 * desk; a pocket watch, ticking and snapped shut; a match; a leather pouch;
 * knuckles on the wood; a pencil; a drawer; a cork. And the room around it:
 * the door knocked on, opened, bolted and shut, a curtain drawn, a dust sheet
 * pulled off, the clock in the corner, chairs on the floor. (And the club
 * through the wall, with its drinks and its cigars, is room.js.) The recordings are
 * in assets/sound/, all public domain (see the CREDITS there), about 400 KB
 * together.
 *
 * They are fetched and decoded while the page loads, on an offline context,
 * so they are ready by the first tap; if that can't be done they load on the
 * first tap instead. Until they arrive a noise is simply not made: a moment of
 * silence is better than a beep standing in for a card.
 *
 * Each is played as one of two or three takes, with a little random pitch and
 * loudness, so a run of them sounds like hands rather than a sampler. No
 * recording is sped up or slowed down by more than that: pitching a real
 * sound far from where it was recorded is what makes it sound like a machine.
 *
 * Two rules hold throughout.
 *
 * Everything fails quietly. A browser with no Web Audio, one that hasn't been
 * tapped yet and so won't let a sound play, or a test with no browser at all,
 * must never take the game down with it -- so every call ends up inside a try,
 * and `audio()` is allowed to return null at any point.
 *
 * And nothing is loud. These play out of a phone speaker on a table with people
 * talking over them; they are there to say that something happened and whose it
 * was, not to be listened to. Everything goes through one limiter, so a card, a
 * payment and a gavel landing together still cannot clip.
 */

let ctx = null;
let bus = null;
let on = true;                             // the noises; the music has its own switch

try { on = localStorage.getItem("dani_sound") !== "off"; } catch { /* private window */ }

/** Whether the noises are on. The music is music.js's, and plays either way. */
export const soundOn = () => on;

/** The audio context and the way out, for the music to share. */
export function shared() {
  const ac = audio();
  return ac ? { ac, out: out() } : null;
}

/** `fn()` whenever the noises are switched on or off: the room (room.js) goes with them. */
const switched = new Set();
export const onSoundChange = (fn) => { switched.add(fn); };

export function setSound(wanted) {
  on = Boolean(wanted);
  try { localStorage.setItem("dani_sound", on ? "on" : "off"); } catch { /* ignore */ }
  for (const fn of switched) { try { fn(); } catch { /* not ours to break */ } }
  // Pressing the button is itself the tap a phone wants before it will play
  // anything at all, so take it: turning sound on is then audible at once.
  if (on) { loadSamples(audio()); click(); }
}

function audio() {
  if (!ctx) {
    const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Ctx) return null;                 // no Web Audio, or no browser at all
    try { ctx = new Ctx(); } catch { return null; }
    try { ctx.addEventListener?.("statechange", told); } catch { /* old Safari */ }

    // One way out for everything, with a limiter on it. These sounds overlap by
    // design -- a piece lands while the money for it is still crossing the
    // table -- and without this the two together crackle.
    try {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 24;
      comp.ratio.value = 12;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
      bus = ctx.createGain();
      bus.gain.value = 0.9;
      bus.connect(comp);
      // The room's noises as a whole, a little quieter than they were (Dani,
      // Dec 2026). After the limiter, so loud and soft come down alike.
      const level = ctx.createGain();
      level.gain.value = 0.72;
      comp.connect(level);
      level.connect(ctx.destination);
    } catch {
      bus = null;                          // straight out, then
    }
    loadSamples(ctx);                      // whatever the page load didn't get
  }
  // A phone won't start one of these until it has been touched -- and an
  // iPhone stops it again ("interrupted") for a call, Siri, or the screen
  // being locked, and leaves it stopped until it is asked to start again.
  if (ctx.state === "suspended" || ctx.state === "interrupted") ctx.resume?.()?.catch?.(() => {});
  return ctx;
}

const out = () => bus ?? ctx.destination;

/* ---------------- waking up ---------------- */

/**
 * Sound from the moment the browser allows it, not from the first button.
 *
 * A browser plays nothing until the page has been used: a click, a tap or a
 * key. But Chrome and Edge count a click anywhere on the site, so coming to
 * the table from the lobby the context is allowed to run straight away -- and
 * it is made as the page opens, so it does. Anywhere else it starts out
 * asleep, and the first touch of anything at all wakes it: not only a button,
 * and not only the events a desktop sends, since a phone's tap counts on its
 * way up (touchend, pointerup), not on its way down.
 */
const LIFT = ["touchstart", "pointerdown", "pointerup", "touchend", "mousedown", "click", "keydown"];
const waiting = new Set();                 // the music, waiting for a context that runs
let lifting = false;

export const running = () => ctx?.state === "running";

/** `fn(ac)` whenever the context comes to life (or is swapped for one that does). */
export function onRunning(fn) {
  waiting.add(fn);
  if (running()) fn(ctx);
}

function told() {
  if (!running()) {
    // Stopped again after it had run -- an iPhone does this for a call, for
    // Siri, or for the screen being locked -- so the next touch starts it
    // again, as the first one did.
    if (ctx && ctx.state !== "closed") listen();
    return;
  }
  askedAt = 0;
  for (const fn of waiting) { try { fn(ctx); } catch { /* not ours to break */ } }
  if (lifting) {
    lifting = false;
    for (const ev of LIFT) removeEventListener(ev, nudge, true);
  }
}

function listen() {
  if (lifting || !globalThis.addEventListener) return;
  lifting = true;
  for (const ev of LIFT) addEventListener(ev, nudge, true);
}

/**
 * A touch. Ask the context to run. On the old phones where one made before
 * any touch never will, a touch that comes after it has already been asked
 * and has not woken gives up on it and makes another, inside that touch,
 * which does. (Not on the same tap: its down and its up are both nudges, and
 * only the up may count.)
 */
let askedAt = 0;
function nudge() {
  unmute();
  let ac = audio();
  if (!ac) return;
  if (running()) { told(); return; }
  const now = Date.now();
  if (askedAt && now - askedAt > 600) {
    try { ac.close?.(); } catch { /* gone */ }
    ctx = null;
    bus = null;
    askedAt = 0;
    ac = audio();
    if (!ac) return;
  }
  askedAt ||= now;
  try { ac.resume?.()?.then?.(told, () => {}); } catch { /* the next touch */ }
}

/** Make the context now, and listen for the touch that lets it run. */
export function wake() {
  if (!globalThis.document || !globalThis.addEventListener) return;
  playback();
  audio();
  // Back to the page after the phone was locked or another app was in front:
  // ask the sound to start again (it may need a touch, which listen() waits for).
  const back = () => {
    if (document.visibilityState !== "visible" || !ctx) return;
    if (!running()) { try { ctx.resume?.()?.then?.(told, () => {}); } catch { /* the next touch */ } listen(); }
  };
  document.addEventListener("visibilitychange", back);
  addEventListener("pageshow", back);
  addEventListener("focus", back);
  if (running()) return;
  listen();
}

/* ---------------- the iPhone's mute switch ---------------- */

/**
 * An iPhone with its mute switch on plays a web page's sound as it would a
 * ringtone: not at all. A game's sound is more like a video's, which plays
 * whatever the switch says, and the browser can be told so: Safari 17 asks
 * for it directly. An older one only changes its mind once the page is
 * playing an ordinary <audio> element, so that is what it gets on the first
 * touch -- a breath of silence, round and round, which nobody hears and
 * which carries the rest of the sound past the switch with it.
 */
function playback() {
  try {
    if (globalThis.navigator?.audioSession) globalThis.navigator.audioSession.type = "playback";
  } catch { /* not that Safari */ }
}

const IOS = (() => {
  const nav = globalThis.navigator;
  if (!nav) return false;
  return /iP(hone|ad|od)/.test(nav.userAgent ?? "")
    || (/Macintosh/.test(nav.userAgent ?? "") && (nav.maxTouchPoints ?? 0) > 1);
})();

let hush = null;                           // the silent <audio>, once there is one
function unmute() {
  if (!IOS || hush || globalThis.navigator?.audioSession || !globalThis.document) return;
  try {
    // A tenth of a second of silence, as a WAV: 8 kHz, 8 bits, one channel.
    const n = 800;
    const b = new ArrayBuffer(44 + n);
    const v = new DataView(b);
    const str = (at, t) => { for (let i = 0; i < t.length; i++) v.setUint8(at + i, t.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + n, true); str(8, "WAVE");
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, "data"); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    hush = document.createElement("audio");
    hush.src = URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
    hush.loop = true;
    hush.setAttribute("playsinline", "");
    hush.setAttribute("x-webkit-airplay", "deny");
    hush.play?.()?.catch?.(() => { hush = null; });   // not this touch: the next one
  } catch { hush = null; }
}

/* ---------------- the recordings ---------------- */

/** Each noise and its takes, in assets/sound/. */
export const SAMPLES = {
  tap: ["tap-1", "tap-2", "tap-3"],
  knock: ["knock-1", "knock-2"],
  deal: ["deal-1", "deal-2", "deal-3"],
  place: ["place-1", "place-2", "place-3"],
  flip: ["flip-1", "flip-2", "flip-3"],
  shove: ["shove-1", "shove-2"],
  shuffle: ["shuffle"],
  packOpen: ["pack-open"],
  chips: ["chips-1", "chips-2", "chips-3"],
  notes: ["notes-1", "notes-2", "notes-3"],
  notesMany: ["notes-many"],
  coinsAway: ["coins-away"],
  gavel: ["gavel-1", "gavel-2"],
  gavelSoft: ["gavel-soft"],
  latch: ["latch"],
  bell: ["bell"],
  watch: ["watch-tick"],
  match: ["match"],
  pouch: ["pouch-1", "pouch-2"],
  cloth: ["cloth"],
  gavelTap: ["gavel-tap-1", "gavel-tap-2", "gavel-tap-3"],
  gavelOrder: ["gavel-order"],
  curtain: ["curtain"],
  bolt: ["bolt"],
  clockStrike: ["clock-strike"],
  doorShut: ["door-shut"],
  unveil: ["unveil"],
  watchShut: ["watch-shut"],
  cardToss: ["card-toss"],
  drawer: ["drawer"],
  cork: ["cork"],
  scribble: ["scribble"],
  doorKnock: ["door-knock-1", "door-knock-2"],
  creak: ["creak"],
  letterbox: ["letterbox"],
  chairIn: ["chair-in"],
  chairOut: ["chair-out"],
  page: ["page"],
};

/**
 * The few the front page makes. It fetches only these, until somebody is on
 * their way to the table (fetchTable); everywhere else has them all.
 */
const FRONT = new Set(["tap", "knock", "flip", "shove", "doorKnock", "creak", "letterbox", "chairIn", "chairOut", "page"]);
let frontOnly = Boolean(globalThis.document?.body?.classList?.contains("page-lobby"));

const buffers = new Map();
const pending = new Set();

/**
 * Fetch and decode every take not already here or on its way. A take that
 * fails is simply not there; if the page-load attempt (on an offline context)
 * fails, the real context tries again once it exists.
 */
function loadSamples(decoder) {
  if (!globalThis.fetch || !on) return;    // switched off: fetched if it is ever switched on
  const decode = (bytes) => new Promise((resolve) => {
    try {
      // The old callback form as well, for the Safari that has no promise one.
      const p = decoder.decodeAudioData(bytes, resolve, () => resolve(null));
      p?.catch?.(() => resolve(null));
    } catch { resolve(null); }
  });
  for (const [name, files] of Object.entries(SAMPLES)) {
    if (buffers.has(name) || pending.has(name) || (frontOnly && !FRONT.has(name))) continue;
    pending.add(name);
    Promise.all(files.map((f) =>
      // Found from this file rather than from the page, so any page can play them.
      fetch(new URL(`../assets/sound/${f}.mp3`, import.meta.url))
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => (b ? decode(b) : null))
        .catch(() => null)))
      .then((got) => {
        pending.delete(name);
        const takes = got.filter(Boolean);
        if (takes.length) buffers.set(name, takes);
        else if (ctx && decoder !== ctx) loadSamples(ctx);
      });
  }
}

/** On the way to the table: the rest of the noises, fetched while somebody chooses. */
export function fetchTable() {
  if (!frontOnly) return;
  frontOnly = false;
  preload();
}

/**
 * Do `job` once the page itself is up -- its pictures and lettering in -- so
 * that sound never holds up what is on the screen. Or at the first touch, if
 * that is sooner: a tap ought to be heard.
 */
export function onceUp(job) {
  const doc = globalThis.document;
  if (!doc?.addEventListener || !globalThis.addEventListener || doc.readyState === "complete") { job(); return; }
  let done = false;
  const go = () => { if (!done) { done = true; job(); } };
  addEventListener("load", go, { once: true });
  addEventListener("pointerdown", go, { once: true, capture: true });
}

/**
 * Decoded on an offline context, as the music is: the real one may be one an
 * old phone has to throw away at the first touch (see `nudge`), and the
 * buffers play just as well on whichever one there is.
 */
function preload() {
  try {
    const Off = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
    if (!Off || !globalThis.document) return;   // load on the real one instead
    onceUp(() => loadSamples(new Off(1, 1, 44100)));
  } catch { /* load on the real one instead */ }
}
preload();
wake();

/**
 * Play one take of a recording. Returns false if it isn't there (yet), and
 * otherwise what is playing, so it can be cut short.
 * `rate` shifts its pitch, which only ever means a few per cent; `seconds`
 * cuts it short with a quick fade; and every take wanders a little in pitch
 * and loudness, as two strokes of the same hand do.
 */
function sample(name, { level = 0.5, rate = 1, at = 0, seconds = 0, wander = 0.03, to = null } = {}) {
  if (!on) return false;
  const ac = audio();
  const takes = ac && buffers.get(name);
  if (!takes?.length) return false;
  try {
    const src = ac.createBufferSource();
    src.buffer = takes[Math.floor(Math.random() * takes.length)];
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * wander);
    const g = ac.createGain();
    const t = ac.currentTime + at;
    const v = level * (1 + (Math.random() * 2 - 1) * 0.1);
    g.gain.setValueAtTime(v, t);
    if (seconds) {
      g.gain.setValueAtTime(v, t + seconds * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    }
    // And somewhere to go other than straight out: a bid, to its place at the table.
    src.connect(g); g.connect(to ? to(ac) : out());
    src.start(t);
    if (seconds) src.stop(t + seconds + 0.02);
    return { src, gain: g };          // truthy: it played, and can be hushed
  } catch {
    return false;
  }
}

/**
 * Don't let one noise fire twice in a frame.
 *
 * Several things can land on a single redraw -- a trade is two pieces crossing
 * at once -- and the same sound started twice a millisecond apart doesn't come
 * out as two of anything. It comes out as one louder, phasier one.
 */
const last = new Map();
function once(name, gap, play) {
  const now = Date.now();
  if (now - (last.get(name) ?? 0) < gap) return;
  last.set(name, now);
  play();
}

/* ---------------- the game's noises ---------------- */

// The levels below are set from the recordings' measured loudness (each file
// is peak-normalised, so these are what make a fingertip quieter than a
// gavel). Roughly: little things that happen in runs sit lowest, things put
// down on the table in the middle, and the gavel and the bell on top.

/** The smallest thing there is: something was pressed. A fingertip on the felt. */
export const click = () => once("click", 40, () => sample("tap", { level: 0.17 }));

/**
 * One card off the deck. Every card that leaves a pile makes this as it goes,
 * one each, so a row dealt out sounds like a dealer laying it down card by
 * card. `level` is for a long run of them, which wants to sit lower.
 */
export const dealt = (level = 0.5) => once("dealt", 30, () => sample("deal", { level }));

/** A card going down flat on the table. */
export const played = () => once("played", 40, () => sample("place", { level: 1 }));

/** A card turned over where it lies. Quieter than a deal, because it happens
    two or three times in a row every time a lot is laid out. */
export const flip = () => once("flip", 60, () => sample("flip", { level: 0.47 }));

/** A card being slid out from under another. */
export const lifted = () => once("lifted", 30, () => sample("shove", { level: 0.28 }));

/** A piece coming to rest in front of somebody: slid across, not slapped down. */
export const landed = () => once("landed", 40, () => sample("shove", { level: 0.45 }));

/** Where at the table a noise comes from (`where`, as a bid's: table.js), or straight out. */
const from = (where) => (where ? (ac) => placeAt(ac, where, out(), roomIn(ac)) : null);

/**
 * Money going across the table. The money in this game is paper, so it sounds
 * like paper: a few notes laid down for a small sum, a proper count for a big
 * one.
 */
export const paid = (amount = 0, where = null) => once("paid", 60, () => {
  if (amount > 100_000) sample("notesMany", { level: 0.47, seconds: 1.1, to: from(where) });
  else sample("notes", { level: 0.74, to: from(where) });
});

/** Your own money going: a few notes, slid away off your side of the table. */
export const spent = (amount = 0) => once("paid", 60, () => {
  sample("notes", { level: 0.5 });
  sample("coinsAway", { level: amount > 100_000 ? 0.3 : 0.2, at: 0.18 });
});

/** A Fake, turned over: a card dropped on cloth, and nothing after it. */
export const fake = () => {
  sample("cloth", { level: 0.6 });
  sample("knock", { level: 0.2, at: 0.05 });
};

/**
 * The room the table is in, for a bid from across it to be heard in: echoes
 * of whatever is sent in, off four walls at once, each dying away in about a
 * third of a second and losing its top as it goes. Nothing in it makes a
 * sound of its own. Returns where to send things in.
 */
const ROOM_DECAY = 0.35;                   // seconds for an echo to die away
export function makeRoom(ac, dest) {
  const input = ac.createGain();
  const outGain = ac.createGain();
  outGain.gain.value = 0.5;
  outGain.connect(dest);
  for (const d of [0.029, 0.037, 0.043, 0.053]) {
    const delay = ac.createDelay(0.1);
    delay.delayTime.value = d;
    const damp = ac.createBiquadFilter();
    damp.type = "lowpass";
    damp.frequency.value = 1500;
    const fb = ac.createGain();
    fb.gain.value = 10 ** ((-3 * d) / ROOM_DECAY);
    input.connect(delay);
    delay.connect(damp);
    damp.connect(fb);
    fb.connect(delay);
    damp.connect(outGain);
  }
  return input;
}

/** This context's room, made the first time somebody across the table bids. */
let room = null;
let roomOf = null;
function roomIn(ac) {
  if (roomOf !== ac) {
    roomOf = ac;
    try { room = makeRoom(ac, out()); } catch { room = null; }
  }
  return room;
}

/**
 * Where a noise is coming from. `distance` 0 is you, 1 straight across the
 * table; `pan` is left (-1) or right (1). The further away, the quieter it
 * is -- by half at the far side -- and the more of it is the room rather than
 * the hand. Panning is for headphones; on a phone's one speaker it is the
 * quiet and the room that say how far. Returns where to plug the noise in.
 */
export function placeAt(ac, { distance = 0, pan = 0 } = {}, dest, roomInput) {
  const d = Math.min(1, Math.max(0, distance));
  const near = 1 - 0.5 * d;
  const entry = ac.createGain();
  let from = entry;
  if (pan && ac.createStereoPanner) {
    const p = ac.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    entry.connect(p);
    from = p;
  }
  const dry = ac.createGain();
  dry.gain.value = near * (1 - 0.5 * d);
  from.connect(dry);
  dry.connect(dest);
  if (roomInput) {
    const wet = ac.createGain();
    wet.gain.value = near * (0.1 + 0.6 * d);
    from.connect(wet);
    wet.connect(roomInput);
  }
  return entry;
}

/**
 * Somebody bids. Nothing changes hands when they do -- the money only moves
 * when the hammer comes down -- so all that is heard is a chip set down on
 * the felt in front of them, the way a bid is made at a quiet table. (It used
 * to be said aloud, every amount its own whispered recording; Dani wanted the
 * table without the voices.)
 *
 * `where` is where they sit (see placeAt): your own bid is right by you, a
 * neighbour's from beside you, and the far side of the table from across the
 * room. Only the start of the chips recording is played, so it is one chip
 * put down rather than a stack being counted.
 *
 * One bid at a time: a raise that comes in while the last one is still
 * sounding cuts it short. And each raise is set down a little firmer than the
 * last.
 */
let sounding = null;
export function bid(step = 0, where = {}) {
  const s = Math.max(0, step);
  once("bid", 60, () => {
    try {
      if (sounding && ctx) {
        const now = ctx.currentTime;
        sounding.gain.gain.cancelScheduledValues(now);
        sounding.gain.gain.setTargetAtTime(0, now, 0.02);
        sounding.src.stop(now + 0.12);
      }
    } catch { /* already finished */ }
    sounding = sample("chips", {
      level: Math.min(0.42, 0.3 + s * 0.02),
      seconds: 0.3,
      to: (ac) => placeAt(ac, where, out(), roomIn(ac)),
    }) || null;
  });
}

/** A pass: two knuckles on the wood, the way a card player says it. */
export function passed(where = null) {
  if (sample("knock", { level: 0.6, to: from(where) })) sample("knock", { level: 0.45, at: 0.13, to: from(where) });
}

/**
 * Going once, going twice. A pass with a bid standing on the lot is the
 * auctioneer's count, so it is the gavel tapped on the desk rather than
 * knuckles: once for the first pass, twice for the second, three times from
 * then on, a little firmer each time, before the real thing comes down.
 */
export function going(count = 0) {
  const n = Math.min(count, 2);
  for (let i = 0; i <= n; i++) {
    if (!sample("gavelTap", { level: 0.2 + n * 0.05 - i * 0.03, at: i * 0.32 })) return;
  }
}

/**
 * Sold. The gavel, twice, taken slowly the way an auctioneer brings it down
 * on a lot that has been fought over: a first blow, a beat for the room to
 * hold its breath, and the second, fuller one that settles it. Not louder --
 * the wait is what makes it.
 */
export const HAMMER_GAP = 0.55;
export function hammer() {
  if (sample("gavel", { level: 0.42, wander: 0.01 })) {
    sample("gavel", { level: 0.55, at: HAMMER_GAP, rate: 0.97, wander: 0.01 });
  }
}

/** Nobody bid: the gavel once, lightly, and the lot goes back in the box. */
export const unsold = () => sample("gavelSoft", { level: 0.3 });

/** A fresh lot: the dust sheet pulled off it, the way a piece is shown to the room. */
export const lot = () => sample("unveil", { level: 0.22 });

/**
 * It is your go. The only sound in the game that is about you rather than
 * about the table, so it is the only one that rings: the bell on the desk.
 */
export const yourTurn = () => sample("bell", { level: 0.33, wander: 0.01 });

/** Somebody else's go. A single quiet knock -- it comes round every round. */
export const theirTurn = (where = null) => sample("knock", { level: 0.28, to: from(where) });

/** The Lock: a small latch snapping shut. */
export const lock = () => sample("latch", { level: 1 });

/** The Eye: something being seen that shouldn't be. A match struck in the dark. */
export const eye = () => sample("match", { level: 0.57, seconds: 0.8 });

/** Taken off somebody: a quick snatch of a sleeve, and the card slid away. */
export function stolen() {
  sample("cloth", { level: 0.22 });
  sample("shove", { level: 0.3, at: 0.08 });
}

/** Spying a pouch: the leather of it, handled. */
export const spy = () => sample("pouch", { level: 0.63 });

/** Interest on a debt: a line in the ledger, and coins slid away off your side of the table. */
export function interest() {
  sample("scribble", { level: 0.2 });
  sample("coinsAway", { level: 0.25, at: 0.3 });
}

/** The clock in its last seconds. A pocket watch -- barely there, and only on your own go. */
export const tick = () => sample("watch", { level: 0.78, wander: 0.01 });

/** Out of time: the watch case snapped shut. */
export const timeUp = () => sample("watchShut", { level: 0.5, wander: 0.01 });

/** A card that can't be played, tossed aside onto the table. */
export const tossed = () => sample("cardToss", { level: 0.5 });

/** A piece sold back to the bank: into the drawer it goes. */
export const banked = () => once("banked", 200, () => sample("drawer", { level: 0.35 }));

/** The winner of the evening: a cork out of a bottle. */
export const cork = () => sample("cork", { level: 0.45, wander: 0.01 });

/** The end of the evening: the gavel, and the chips raked in. */
export function over() {
  hammer();
  sample("chips", { level: 0.56, at: 0.55 });
}

/**
 * A chapter of the evening, over a darkened table: one noise from the room for
 * each, under the music. The first auction is the gavel rapping the room to
 * order; the second, bid blind, a curtain drawn; the game proper, the door
 * bolted; the last piece, the clock in the corner striking once; the end, the
 * heavy door shut on the evening.
 */
export function story(what) {
  switch (what) {
    case "first": sample("gavelOrder", { level: 0.4, wander: 0.01 }); break;
    case "second": sample("curtain", { level: 0.4, wander: 0.01 }); break;
    case "begin": sample("bolt", { level: 0.45, wander: 0.01 }); break;
    case "last": sample("clockStrike", { level: 0.3, wander: 0, seconds: 3.6 }); break;
    case "over": sample("doorShut", { level: 0.38, wander: 0.01 }); break;
  }
}

/** The pack's flap coming up. */
export const lid = () => sample("packOpen", { level: 0.21 });

/** The values gathered up and shuffled, under the hammer: a short riffle. */
export const shuffled = () => once("shuffled", 300, () =>
  sample("shuffle", { level: 0.65, seconds: 0.9 }));

/* ---------------- the generals ---------------- */

// One noise each: [recording, level]. The levels bring them all out equally
// soft, from the loudest moment measured in each file.
const GENERALS = {
  napoleon: ["story-cannon-2", 0.34], genghis: ["gen-genghis", 0.36], zenobia: ["gen-zenobia", 0.22],
  alexander: ["story-sword-draw", 0.13], hannibal: ["gen-hannibal", 0.15], artemisia: ["gen-artemisia", 0.59],
  pingyang: ["gen-pingyang", 0.31], peter: ["gen-peter", 0.67], tomyris: ["gen-tomyris", 0.33],
  boudica: ["gen-boudica", 0.41], joan: ["gen-joan", 0.19], washington: ["gen-washington", 0.22],
  cid: ["gen-cid", 0.15], amina: ["gen-amina", 0.48], teuta: ["gen-teuta", 0.38], montezuma: ["gen-montezuma", 0.1],
};

/**
 * A general's own noise: a cannon for Napoleon, hooves for Genghis, a church
 * bell for Joan. `after` seconds from now, so it can follow a knock. Each is
 * fetched the first time it is wanted and not before; only the last one asked
 * for is heard, so tapping through the generals never piles them up.
 */
let general = null;
let wanted = 0;
export async function generalNoise(id, after = 0) {
  const mine = ++wanted;
  try { general?.src.stop(); } catch { /* over already */ }
  general = null;
  const [file, level] = GENERALS[id] ?? [];
  if (!file || !on) return;
  const from = Date.now();
  if (!buffers.has(file)) {
    const ac = audio();
    if (!ac || !globalThis.fetch) return;
    try {
      const r = await fetch(new URL(`../assets/sound/${file}.mp3`, import.meta.url));
      if (!r.ok) return;
      const bytes = await r.arrayBuffer();
      const buffer = await new Promise((yes, no) => { ac.decodeAudioData(bytes, yes, no)?.catch?.(no); });
      buffers.set(file, [buffer]);
    } catch { return; }
  }
  const late = (Date.now() - from) / 1000;
  if (mine !== wanted || late > after + 2) return;      // moved on, or too late to belong to it
  general = sample(file, { level, wander: 0, at: Math.max(0, after - late) }) || null;
}

/* ---------------- the front page and the waiting room ---------------- */

/** Flicking through the pieces on the front page: a card slid along. */
export const slide = (level = 0.3) => once("slide", 60, () => sample("shove", { level }));

/**
 * Asking to be let in with a code: a knock on the door, the way you knock when
 * you know the password -- knock, knock-knock.
 */
export function knockKnock() {
  if (!sample("doorKnock", { level: 0.45 })) return;
  sample("doorKnock", { level: 0.4, at: 0.36 });
  sample("doorKnock", { level: 0.42, at: 0.52 });
}

/** In: the door creaks open. */
export const letIn = () => sample("creak", { level: 0.2, wander: 0.01 });

/** Wrong code: the slot in the door snapped shut in your face. */
export const turnedAway = () => sample("letterbox", { level: 0.35 });

/** Somebody sits down at the table. */
export const sitDown = () => once("chair", 250, () => sample("chairIn", { level: 0.24 }));

/** Somebody gets up and goes. */
export const getUp = () => once("chair", 250, () => sample("chairOut", { level: 0.22 }));

/** Ready: two raps of the knuckles on the table. */
export function ready() {
  if (sample("knock", { level: 0.5 })) sample("knock", { level: 0.42, at: 0.14 });
}

/** A page of the book turned: the leaderboard, the rules. */
export const page = () => once("page", 150, () => sample("page", { level: 0.3 }));
