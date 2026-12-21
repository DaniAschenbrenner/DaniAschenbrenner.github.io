/** The front page: create a room, join one, or play alone. */

import {
  createRoom, findRoom, joinRoom, listSeats, setReady, leaveRoom,
  watchRoom, setRoomStatus, MIN_PLAYERS, MAX_PLAYERS, BadPackCode,
} from "./rooms.js";
import { saveSession, clearSession, loadSession } from "./session.js";
import { fillBoard, SOLO, claimName, NameTaken } from "./leaderboard.js";
import { isSupabaseConfigured } from "./config.js";
import { PIECES } from "./engine/cards.js";
import { pieceCard } from "./cardviews.js";
import * as music from "./music.js";
import * as sound from "./sound.js";
import * as scenes from "./scenes.js";

const $ = (id) => document.getElementById(id);

/**
 * A noise from the room. The speaker in the corner turns these off (sound.js
 * checks it), and the note beside it the music, each on its own.
 */
const noise = (play) => play();

const views = {
  start: $("view-start"),
  friends: $("view-friends"),
  solo: $("view-solo"),
  name: $("view-name"),
  lobby: $("view-lobby"),
};

function show(which) {
  for (const [k, el] of Object.entries(views)) el.classList.toggle("hidden", k !== which);
  // The pieces fanned out belong to the front door only: the screens behind
  // it are a few choices each, and nothing else.
  document.body.classList.toggle("at-start", which === "start");
}
show("start");

function say(el, text) { el.textContent = text ?? ""; }

let intent = null;         // "create" | "solo" | { room }

/** The name you last played under, so you needn't type it every time. */
const NAME_KEY = "dani_name";
const lastName = () => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } };
const keepName = (n) => { try { localStorage.setItem(NAME_KEY, n); } catch { /* private window */ } };

/** How many computer players you last played against: two, three or four. */
const BOTS_KEY = "dani_bots";
const lastBots = () => {
  try { return [2, 3, 4].includes(Number(localStorage.getItem(BOTS_KEY))) ? Number(localStorage.getItem(BOTS_KEY)) : 3; }
  catch { return 3; }
};
let bots = lastBots();

/**
 * The pack code from Dani, needed only to start a room. Kept on this phone
 * once it has worked, so you type it once; forgotten if it stops working.
 */
const PACK_KEY = "dani_pack";
const lastPack = () => { try { return localStorage.getItem(PACK_KEY) ?? ""; } catch { return ""; } };
const keepPack = (c) => { try { localStorage.setItem(PACK_KEY, c); } catch { /* private window */ } };
const forgetPack = () => { try { localStorage.removeItem(PACK_KEY); } catch { /* private window */ } };

function askName(heading) {
  $("name-heading").textContent = heading;
  if (!$("player-name").value) $("player-name").value = lastName();
  const starting = intent === "create";
  $("pack-code").classList.toggle("hidden", !starting);
  if (starting && !$("pack-code").value) $("pack-code").value = lastPack();
  show("name");
  $("player-name").focus();
}
let me = null;             // my seat row
let room = null;
let unwatch = null;

/* ---------------- start ---------------- */

// Two ways in. Each opens its own few options, with a way back.
$("btn-friends").addEventListener("click", () => { noise(sound.click); say($("start-msg"), ""); show("friends"); });
$("btn-single").addEventListener("click", () => { noise(sound.click); show("solo"); });
for (const b of document.querySelectorAll("[data-back]")) {
  b.addEventListener("click", () => { noise(sound.click); show("start"); });
}

$("btn-create").addEventListener("click", () => {
  if (!isSupabaseConfigured()) {
    return say($("start-msg"), "Not connected yet — see README.md. You can still play on your own.");
  }
  intent = "create";
  say($("start-msg"), "");
  askName("Your name");
});

$("btn-join").addEventListener("click", async () => {
  const code = $("join-code").value.trim().toUpperCase();
  if (code.length !== 4) {
    noise(sound.turnedAway);
    return say($("start-msg"), "A room code is four letters and numbers.");
  }
  if (!isSupabaseConfigured()) {
    return say($("start-msg"), "Not connected yet — see README.md. You can still play on your own.");
  }
  say($("start-msg"), "");
  // A knock on the door with the code, and either the way in or the slot in
  // the door snapped shut.
  noise(sound.knockKnock);
  try {
    const found = await findRoom(code);
    intent = { room: found };
    askName(`Joining ${found.code}`);
  } catch (e) {
    noise(sound.turnedAway);
    say($("start-msg"), e.message);
  }
});

// Against the computer: your name first, because it goes on the board.
$("btn-solo").addEventListener("click", () => {
  intent = "solo";
  say($("start-msg"), "");
  askName("Your name, for the board");
});

/* ---------------- name ---------------- */

// Back to whichever way in you came by.
$("btn-name-back").addEventListener("click", () => {
  const from = intent === "solo" ? "solo" : "friends";
  intent = null;
  show(from);
});

$("btn-name-go").addEventListener("click", async () => {
  const name = $("player-name").value.trim();
  if (!name) return say($("name-msg"), "Please put in a name.");
  say($("name-msg"), "");
  if (intent === "solo") {
    // Against the computer your name goes on the leaderboard, and a name on
    // it is one person's: asked for before anything else.
    $("btn-name-go").disabled = true;
    try {
      if (isSupabaseConfigured()) await claimName(name);
    } catch (e) {
      noise(sound.turnedAway);
      if (e instanceof NameTaken) return say($("name-msg"), e.message);
    } finally {
      $("btn-name-go").disabled = false;
    }
    keepName(name);
    saveSession({ mode: "solo", name, bots, hard: level === "hard", learn: learn === "yes" });
    location.href = "game.html";
    return;
  }
  keepName(name);
  const pack = $("pack-code").value.trim();
  if (intent === "create" && !pack) {
    noise(sound.turnedAway);
    return say($("name-msg"), "Starting a room needs the pack code that came with the cards. Or join a friend's room with their room code.");
  }
  $("btn-name-go").disabled = true;
  try {
    if (intent === "create") {
      try {
        room = await createRoom(pack);
      } catch (e) {
        if (e instanceof BadPackCode) { forgetPack(); noise(sound.turnedAway); }
        throw e;
      }
      keepPack(pack);
      me = await joinRoom(room, name, true);
    } else {
      room = intent.room;
      me = await joinRoom(room, name, false);
    }
    saveSession({ mode: "online", roomId: room.id, code: room.code, playerId: me.id, name: me.name, isHost: me.is_host });
    noise(sound.letIn);                 // the door opens on the room downstairs
    await enterLobby();
  } catch (e) {
    say($("name-msg"), e.message);
  } finally {
    $("btn-name-go").disabled = false;
  }
});

/* ---------------- lobby ---------------- */

async function enterLobby() {
  $("lobby-code").textContent = room.code;
  show("lobby");
  // Every game finished under this code, best first.
  fillBoard($("lobby-board"), room.code);
  unwatch = await watchRoom(room.id, async (what, row) => {
    if (what === "room" && row?.status === "playing") return goToTable();
    await refreshSeats();
  });
  await refreshSeats();
}

/** Who was in the room last time it was looked at, and who was ready. */
let seen = null;

async function refreshSeats() {
  let seats;
  try {
    seats = await listSeats(room.id);
  } catch (e) {
    return say($("lobby-msg"), e.message);
  }

  // A chair pulled up for everybody who has come in, pushed back for anybody
  // who has gone, and knuckles on the table for anybody who is now ready.
  if (seen) {
    const now = new Map(seats.map((s) => [s.id, s.ready]));
    if (seats.some((s) => !seen.has(s.id))) noise(sound.sitDown);
    else if ([...seen.keys()].some((id) => !now.has(id))) noise(sound.getUp);
    else if (seats.some((s) => s.ready && seen.get(s.id) === false)) noise(sound.ready);
  }
  seen = new Map(seats.map((s) => [s.id, s.ready]));

  const list = $("lobby-seats");
  list.innerHTML = "";
  for (const s of seats) {
    const li = document.createElement("li");
    li.className = "seat";

    const name = document.createElement("span");
    name.className = "seat-name";
    name.textContent = s.name + (s.id === me.id ? " (you)" : "");
    li.append(name);

    if (s.is_host) {
      const host = document.createElement("span");
      host.className = "tag";
      host.textContent = "host";
      li.append(host);
    }

    const ready = document.createElement("span");
    ready.className = "tag" + (s.ready ? " tag-ready" : "");
    ready.textContent = s.ready ? "ready" : "waiting";
    li.append(ready);

    list.append(li);
  }

  const mine = seats.find((s) => s.id === me.id);
  if (mine) me = mine;
  $("btn-ready").textContent = me.ready ? "Not ready after all" : "I'm ready";

  const allReady = seats.length >= MIN_PLAYERS && seats.every((s) => s.ready);
  if (seats.length < MIN_PLAYERS) {
    say($("lobby-status"), `Waiting for players · ${MIN_PLAYERS}–${MAX_PLAYERS} can play`);
  } else if (!allReady) {
    const n = seats.filter((s) => !s.ready).length;
    say($("lobby-status"), `Waiting for ${n} ${n === 1 ? "player" : "players"} to be ready.`);
  } else {
    say($("lobby-status"), "Everyone is ready. Starting…");
  }

  // The host is the one who starts it, once everybody has pressed Ready.
  if (allReady && me.is_host) {
    try { await setRoomStatus(room.id, "playing"); } catch (e) { say($("lobby-msg"), e.message); }
  }
}

$("btn-ready").addEventListener("click", async () => {
  try { await setReady(me.id, !me.ready); } catch (e) { say($("lobby-msg"), e.message); }
});

$("btn-leave").addEventListener("click", async () => {
  noise(sound.getUp);
  try { await leaveRoom(me.id); } catch { /* going anyway */ }
  unwatch?.();
  clearSession();
  me = null; room = null; intent = null; seen = null;
  show("start");
});

function goToTable() {
  unwatch?.();
  location.href = "game.html";
}

/**
 * Back from a finished game: straight into the same room's lobby, with the
 * same seat and the same code, ready to go again.
 */
(async () => {
  const s = loadSession();
  if (s?.mode !== "online" || !s.code || !isSupabaseConfigured()) return;
  try {
    room = await findRoom(s.code);
    const seats = await listSeats(room.id);
    me = seats.find((x) => x.id === s.playerId) ?? null;
    if (!me) { clearSession(); room = null; return; }
    await enterLobby();
  } catch {
    clearSession();
    room = null; me = null;
  }
})();

/* Join codes are easier to type in capitals. */
$("join-code").addEventListener("input", (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

/* ---------------- how many computer players ---------------- */

function showBots() {
  for (const b of $("bots-pick")?.querySelectorAll("[data-bots]") ?? []) {
    const on = Number(b.dataset.bots) === bots;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

/** Normal or Hard computer players, kept on this phone like how many. */
const LEVEL_KEY = "dani_level";
let level = (() => { try { return localStorage.getItem(LEVEL_KEY) === "hard" ? "hard" : "normal"; } catch { return "normal"; } })();

function showLevel() {
  for (const b of $("level-pick")?.querySelectorAll("[data-level]") ?? []) {
    const on = b.dataset.level === level;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

/**
 * A first game, shown round by Napoleon. Asked until a guided game has been
 * played to the end (game.js clears it then), so somebody who stops half way
 * through is offered it again.
 */
const LEARN_KEY = "dani_learn";
let learn = (() => {
  try { return localStorage.getItem(LEARN_KEY) ?? (localStorage.getItem(NAME_KEY) ? "no" : "yes"); }
  catch { return "no"; }
})();

function showLearn() {
  for (const b of $("learn-pick")?.querySelectorAll("[data-learn]") ?? []) {
    const on = b.dataset.learn === learn;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

$("learn-pick")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-learn]");
  if (!b || b.dataset.learn === learn) return;
  noise(sound.page);
  learn = b.dataset.learn;
  try { localStorage.setItem(LEARN_KEY, learn); } catch { /* private window */ }
  showLearn();
});
showLearn();

$("level-pick")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-level]");
  if (!b || b.dataset.level === level) return;
  noise(sound.page);
  level = b.dataset.level;
  try { localStorage.setItem(LEVEL_KEY, level); } catch { /* private window */ }
  showLevel();
});
showLevel();

$("bots-pick")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-bots]");
  if (!b) return;
  if (Number(b.dataset.bots) !== bots) noise(sound.page);   // another page of the book
  bots = Number(b.dataset.bots);
  try { localStorage.setItem(BOTS_KEY, String(bots)); } catch { /* private window */ }
  showBots();
});
showBots();

/* ---------------- the leaderboard, from the corner ---------------- */

// One board for everybody against the computer, as two pages side by side --
// this month and all time -- swiped between, or picked by the two words above
// them, whose underline follows the page.
(function boards() {
  const overlay = $("boards-overlay");
  const strip = $("board-swipe");
  const tabs = [...($("board-tabs")?.querySelectorAll("[data-page]") ?? [])];
  const bar = $("board-tabs")?.querySelector(".swipe-bar");
  const pages = [$("board-month"), $("board-all")];
  if (!overlay || !strip) return;

  let page = 0;
  const mark = (i) => {
    if (i !== page) noise(sound.page);
    page = i;
    tabs.forEach((t, k) => {
      t.classList.toggle("on", k === i);
      t.setAttribute("aria-selected", String(k === i));
    });
  };
  // The underline slides with the strip as it is swiped, not only once it stops.
  const follow = () => {
    const w = strip.clientWidth || 1;
    const f = Math.min(1, Math.max(0, strip.scrollLeft / w));
    bar?.style.setProperty("--at", f.toFixed(3));
    const i = Math.round(f);
    if (i !== page) mark(i);
  };
  strip.addEventListener("scroll", () => requestAnimationFrame(follow), { passive: true });
  const go = (i, smooth = true) => strip.scrollTo?.({ left: i * strip.clientWidth, behavior: smooth ? "smooth" : "auto" });
  tabs.forEach((t, i) => t.addEventListener("click", () => go(i)));

  $("btn-boards")?.addEventListener("click", () => {
    noise(sound.page);
    overlay.classList.remove("hidden");
    page = 0;
    mark(0);
    go(0, false);
    follow();
    if (!isSupabaseConfigured()) {
      for (const p of pages) p.innerHTML = '<p class="board-empty">The leaderboard is kept online, and this copy of the game is not.</p>';
      return;
    }
    pages.forEach((p, i) => {
      p.innerHTML = '<p class="board-empty">Fetching the scores…</p>';
      fillBoard(p, SOLO, { only: i === 0 ? "month" : "all" });
    });
  });
  $("btn-close-boards")?.addEventListener("click", () => { noise(sound.click); overlay.classList.add("hidden"); });
})();

/* ---------------- the pieces, to flick through ---------------- */

/**
 * Every piece up for auction, fanned out like a hand of cards that you flick
 * left and right. It drifts along by itself until somebody touches it -- a
 * table laid out and waiting -- and from then on it stays where it is put.
 * Tap the one in the middle and it turns over where it lies, to the story on
 * its back, and the story is heard where it happened (scenes.js); tap one to
 * the side and it comes to the middle.
 */
/* ---------------- music ---------------- */

// The front page has its own music: the band's pianist alone, warming the room
// up, before anything is up for auction. The note in the corner turns it off
// and on; the speaker beside it, the room's noises (see `noise`).
(function frontSound() {
  music.setup({ on: true, track: "home" });
  const musicBtn = $("btn-music");
  const soundBtn = $("btn-sound");
  const show = () => {
    musicBtn?.classList.toggle("off", !music.musicOn());
    musicBtn?.setAttribute("aria-pressed", String(music.musicOn()));
    soundBtn?.classList.toggle("off", !sound.soundOn());
    soundBtn?.setAttribute("aria-pressed", String(sound.soundOn()));
  };
  musicBtn?.addEventListener("click", () => { music.setMusic(!music.musicOn()); show(); });
  soundBtn?.addEventListener("click", () => { sound.setSound(!sound.soundOn()); show(); });
  show();
})();

(function carousel() {
  const track = $("car-track");
  const dots = $("car-dots");
  const name = $("car-name");
  if (!track) return;

  const items = PIECES.map((piece, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "car-item";
    b.setAttribute("aria-label", piece);
    b.setAttribute("aria-pressed", "false");
    b.append(pieceCard(piece, { size: "card-hero", story: true }));
    b.addEventListener("click", () => {
      if (i === at) turn(b);
      else go(i);
    });
    track.append(b);
    const d = document.createElement("span");
    dots?.append(d);
    return b;
  });

  let at = -1;
  // Where the strip has been scrolled to: every card is turned and dropped by
  // how far it is from the middle, so the row is a fan, held from below. The
  // one nearest the middle is the one being shown.
  const mark = () => {
    const mid = track.scrollLeft + track.clientWidth / 2;
    const flat = items.find((it) => !it.classList.contains("turned")) ?? items[0];
    const pitch = Math.max(1, flat.offsetWidth * 0.84);   // the cards overlap: see .car-item
    let best = 0;
    let gap = Infinity;
    items.forEach((it, i) => {
      const off = it.offsetLeft + it.offsetWidth / 2 - mid;
      if (Math.abs(off) < gap) { gap = Math.abs(off); best = i; }
      const d = off / pitch;
      const a = Math.min(Math.abs(d), 3);
      it.style.transform =
        `translateY(${(Math.min(a * a, 4) * 4).toFixed(1)}px) rotate(${(Math.max(-3, Math.min(3, d)) * 8).toFixed(2)}deg)` +
        ` scale(${(1 - Math.min(a, 2) * 0.09).toFixed(3)})`;
      it.style.zIndex = String(20 - Math.round(a * 4));
      it.style.filter = a < 0.05 ? "" : `brightness(${(1 - Math.min(a, 1.6) * 0.28).toFixed(2)})`;
    });
    if (best === at) return;
    // A card moved is a card heard. Flicked through, it is slid along; drifting
    // by itself it is part of the furniture, so barely there.
    if (at >= 0) noise(drift ? () => sound.slide(0.1) : () => sound.slide());
    // A card turned over to its story turns back once it leaves the middle.
    if (at >= 0 && items[at].classList.contains("turned")) turn(items[at]);
    at = best;
    items.forEach((it, i) => it.classList.toggle("on", i === at));
    [...(dots?.children ?? [])].forEach((d, i) => d.classList.toggle("on", i === at));
    if (name) name.textContent = PIECES[at];
    if (touched) near();
  };
  // Once somebody is flicking through, the stories either side of the middle
  // are fetched, so a card turned over is heard at once. Not before: a page
  // nobody has touched fetches none of them.
  const near = () => {
    for (const d of [0, 1, -1]) scenes.prefetch(PIECES[(at + d + PIECES.length) % PIECES.length]);
  };
  const go = (i, smooth = true) => {
    const it = items[(i + items.length) % items.length];
    track.scrollTo?.({ left: it.offsetLeft + it.offsetWidth / 2 - track.clientWidth / 2, behavior: smooth ? "smooth" : "auto" });
  };

  let frame = 0;
  track.addEventListener("scroll", () => {
    globalThis.cancelAnimationFrame?.(frame);
    frame = globalThis.requestAnimationFrame?.(mark) ?? 0;
  }, { passive: true });

  // Start on a piece somewhere in the middle of the row, not the first.
  // On a wide screen, where the whole row shows, from nearer its middle.
  const wide = globalThis.matchMedia?.("(min-width: 700px)")?.matches;
  globalThis.requestAnimationFrame?.(() => { go(wide ? 3 : 2, false); mark(); });

  // Along by one every few seconds, until it is touched.
  const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  let drift = still ? 0 : setInterval(() => {
    if (document.visibilityState === "hidden") return;
    go(at + 1);
  }, 3600);
  let touched = false;
  const stop = () => {
    if (drift) { clearInterval(drift); drift = 0; }
    touched = true;
    if (at >= 0) near();
  };
  for (const ev of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    track.addEventListener(ev, stop, { passive: true });
  }

  // Turned over where it lies, to the story on its back, and brought up to a
  // size the story can be read at. Tapped again, it turns back.
  function turn(item) {
    stop();
    const card = item.querySelector(".card");
    const shown = !item.classList.contains("turned");
    item.classList.toggle("turned", shown);
    item.setAttribute("aria-pressed", String(shown));
    card?.classList.toggle("down", shown);
    card?.classList.add("flip");
    noise(sound.flip);
    // Its story, heard: from the turn until it is turned back or leaves the middle.
    if (shown) scenes.open(PIECES[items.indexOf(item)]);
    else scenes.close();
    setTimeout(() => card?.classList.remove("flip"), 600);
    // It grows from the middle, so the strip follows it while it does.
    const until = performance.now() + 520;
    const follow = () => {
      if (item.classList.contains("turned") === shown && items.indexOf(item) === at) go(at, false);
      mark();
      if (performance.now() < until) requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  }
})();
