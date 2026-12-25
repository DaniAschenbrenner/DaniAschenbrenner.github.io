/** The front page: create a room, join one, or play alone. */

import {
  createRoom, findRoom, joinRoom, listSeats, setReady, leaveRoom,
  watchRoom, setRoomStatus, getRoom, addComputer, isComputer, MIN_PLAYERS, MAX_PLAYERS, BadPackCode,
} from "./rooms.js?v=6e16a2a";
import { saveSession, clearSession, loadSession, keptSeat, forgetSeat } from "./session.js?v=6e16a2a";
import { fillBoard, saveScores, scoreText, showMyScores, SOLO } from "./leaderboard.js?v=6e16a2a";
import {
  me as account, usernameFree, signUp, finishSignUp, signUpHalfway, logIn, logOut, fetchProfile, saveProfile,
  someoneElses, sendReset, openReset, newPassword, deleteAccount, requestPackCode, nameKey, rememberLocally, AccountError,
} from "./account.js?v=6e16a2a";
import { normal, blankStats, countGame } from "./profile.js?v=6e16a2a";
import { GENERALS, STARTERS, HISTORY, byId, iconSvg, iconFor, iconChoices, rate, ahead as beating } from "./generals.js?v=6e16a2a";
import { popup, facts } from "./popup.js?v=6e16a2a";
import { forget } from "./resume.js?v=6e16a2a";
import { isSupabaseConfigured, RESET_READY } from "./config.js?v=6e16a2a";
import { PIECES } from "./engine/cards.js?v=6e16a2a";
import { pieceCard, preloadCards } from "./cardviews.js?v=6e16a2a";
import * as music from "./music.js?v=6e16a2a";
import * as sound from "./sound.js?v=6e16a2a";
import * as scenes from "./scenes.js?v=6e16a2a";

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
  who: $("view-who"),
  pass: $("view-pass"),
  signUp: $("view-sign-up"),
  newPass: $("view-new-pass"),
  privacy: $("view-privacy"),
  profile: $("view-profile"),
  icons: $("view-icons"),
  pack: $("view-pack"),
  name: $("view-name"),
  lobby: $("view-lobby"),
};

function show(which) {
  for (const [k, el] of Object.entries(views)) el.classList.toggle("hidden", k !== which);
  // The pieces fanned out belong to the front door only: the screens behind
  // it are a few choices each, and nothing else.
  document.body.classList.toggle("at-start", which === "start");
  globalThis.scrollTo?.(0, 0);
}
show("start");

/**
 * On the way to the table: its code and pictures fetched while somebody is
 * still choosing, so the table is there when they arrive.
 */
let ahead = false;
function fetchTable() {
  if (ahead) return;
  ahead = true;
  for (const f of ["game", "table", "engine/engine", "engine/general-agent", "guide", "room"]) {
    const link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = `js/${f}.js?v=6e16a2a`;
    document.head.append(link);
  }
  preloadCards();
  sound.fetchTable();
}

function say(el, text) { el.textContent = text ?? ""; }

let intent = null;         // "create" | "solo" | { room }

/** The name you last played under, so you needn't type it every time. */
const NAME_KEY = "dani_name";
const lastName = () => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } };
const keepName = (n) => { try { localStorage.setItem(NAME_KEY, n); } catch { /* private window */ } };


/**
 * The pack code from Dani, needed only to start a room. Kept on this phone
 * once it has worked, so you type it once; forgotten if it stops working.
 * Signed in, it is kept on your account as well (by the database, as it makes
 * the room), so it is there on every device of yours.
 */
const PACK_KEY = "dani_pack";
const lastPack = () => { try { return localStorage.getItem(PACK_KEY) ?? ""; } catch { return ""; } };
const keepPack = (c) => { try { localStorage.setItem(PACK_KEY, c); } catch { /* private window */ } };
const savedPack = () => account()?.pack || lastPack();
const forgetPack = () => { if (account()?.pack) rememberLocally({ pack: null, pack_code: null }); try { localStorage.removeItem(PACK_KEY); } catch { /* private window */ } };

function askName(heading) {
  $("name-heading").textContent = heading;
  // The box says "name" already; which room is being joined is worth saying.
  $("name-heading").className = intent === "create" ? "sr-only" : "opt-label";
  // Signed in, your username is your name at a friend's table too.
  if (!$("player-name").value) $("player-name").value = account()?.username ?? lastName();
  const starting = intent === "create";
  askPack(starting && !savedPack());
  show("name");
  $("player-name").focus();
}
/** The pack code's box, only for somebody whose code isn't known yet. */
function askPack(on) {
  $("pack-code").classList.toggle("hidden", !on);
  $("no-code-row")?.classList.toggle("hidden", !on);
}
let me = null;             // my seat row
let room = null;
let unwatch = null;

/* ---------------- start ---------------- */

// Two ways in. Each opens its own few options, with a way back.
$("btn-friends").addEventListener("click", () => { noise(sound.click); say($("start-msg"), ""); show("friends"); if (account()) fetchProfile().catch(() => {}); });
$("btn-single").addEventListener("click", () => { noise(sound.click); show("solo"); fetchTable(); });
for (const b of document.querySelectorAll("[data-back]")) {
  b.addEventListener("click", () => { noise(sound.click); show("start"); });
}

// Home, from anywhere behind the front door. In a room it gives up your seat,
// so there it is asked first.
$("btn-home").addEventListener("click", () => {
  noise(sound.click);
  if (!views.lobby.classList.contains("hidden")) return $("home-ask").classList.remove("hidden");
  closeBoards();
  intent = null;
  show("start");
});
$("btn-home-stay").addEventListener("click", () => { noise(sound.click); $("home-ask").classList.add("hidden"); });
$("btn-home-go").addEventListener("click", () => { $("home-ask").classList.add("hidden"); $("btn-leave").click(); });
$("home-ask").addEventListener("click", (e) => { if (e.target === $("home-ask")) $("home-ask").classList.add("hidden"); });

$("btn-create").addEventListener("click", () => {
  noise(sound.click);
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
  await knock(code);
});

/** A knock on the door with the code, and either the way in or the slot in the door snapped shut. */
async function knock(code) {
  say($("start-msg"), "");
  noise(sound.knockKnock);
  try {
    const found = await findRoom(code);
    if (found.status === "playing") throw new Error("That game has already started.");
    intent = { room: found };
    askName(`Joining ${found.code}`);
  } catch (e) {
    noise(sound.turnedAway);
    say($("start-msg"), e.message);
  }
}

/** The room somebody was invited to, if they came by a link from its lobby (?room=CODE). */
const invited = (() => {
  const code = new URLSearchParams(location.search).get("room")?.trim().toUpperCase();
  // Out of the address at once: a refresh, or the way back from a game, is not another invitation.
  if (code != null) history.replaceState(null, "", location.pathname + location.hash);
  return /^[A-Z0-9]{4}$/.test(code ?? "") ? code : null;
})();

// On your own: tap how many are at the table and the game starts, with
// nothing asked. A device that is signed in plays as its player; any other
// plays as a guest. The first game on a device has Napoleon to show you
// round, unless the account it is signed in to has played before.
$("players-pick").addEventListener("click", (e) => {
  const b = e.target.closest("[data-players]");
  if (!b) return;
  noise(sound.click);
  const who = account();
  forget();                              // a game left off is not this one
  saveSession({
    mode: "solo", players: Number(b.dataset.players), guest: !who,
    learn: neverLearned() && !(normal(who?.stats).games > 0),
  });
  sitDown();
});

/* ---------------- name ---------------- */

// Back to whichever way in you came by.
$("btn-name-back").addEventListener("click", () => {
  noise(sound.click);
  intent = null;
  show("friends");
});

$("btn-name-go").addEventListener("click", async () => {
  const name = $("player-name").value.trim();
  if (!name) return say($("name-msg"), "Please put in a name.");
  say($("name-msg"), "");
  const pack = $("pack-code").value.trim() || savedPack();
  if (intent === "create" && !pack) {
    noise(sound.click);                   // forgotten, not refused
    return say($("name-msg"), "Starting a room needs the pack code that came with the cards. Or join a friend's room with their room code.");
  }
  $("btn-name-go").disabled = true;
  try {
    if (await someoneElses(name)) {
      noise(sound.turnedAway);
      throw new Error("That is another player's username. If it's yours, sign in from Profile first.");
    }
    keepName(name);
    if (intent === "create") {
      try {
        room = await createRoom(pack);
      } catch (e) {
        if (e instanceof BadPackCode) { forgetPack(); askPack(true); noise(sound.turnedAway); }
        throw e;
      }
      keepPack(pack);
      if (account()) rememberLocally({ pack });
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
  fetchTable();
  // Every game finished under this code, best first.
  fillBoard($("lobby-board"), room.code, { quietIfEmpty: true });
  const stopWatching = await watchRoom(room.id, async (what, row) => {
    if (what === "room" && row?.status === "playing") return goToTable();
    await refreshSeats();
  });
  // Word of a change can be lost on its way to a phone, and the word that the
  // game has started is said only once. So the lobby also looks for itself.
  const here = room.id;
  const look = async () => {
    if (document.visibilityState !== "visible" || room?.id !== here) return;
    try {
      const row = await getRoom(here);
      if (room?.id !== here) return;
      if (row.status === "playing") return goToTable();
      await refreshSeats();
    } catch { /* offline; the next look will do */ }
  };
  const looking = setInterval(look, 5000);
  document.addEventListener("visibilitychange", look);
  unwatch = () => {
    clearInterval(looking);
    document.removeEventListener("visibilitychange", look);
    stopWatching();
  };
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
  const before = seen;
  seen = new Map(seats.map((s) => [s.id, s.ready]));

  const list = $("lobby-seats");
  list.innerHTML = "";
  for (const s of seats) {
    const li = document.createElement("li");
    li.className = "seat" + (before && !before.has(s.id) ? " come-in" : "");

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
    if (isComputer(s)) {
      // One or the other: a narrow phone hasn't the room for both and a long name.
      if (!me.is_host) {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = "computer";
        li.append(tag);
      } else {
        const away = document.createElement("button");
        away.type = "button";
        away.className = "link-quiet seat-away";
        away.textContent = "Remove";
        away.setAttribute("aria-label", `Remove ${s.name}`);
        away.addEventListener("click", async () => {
          away.disabled = true;
          try { await leaveRoom(s.id); await refreshSeats(); } catch (e) { say($("lobby-msg"), e.message); }
        });
        li.append(away);
      }
    }

    // A tick once they are ready, and until then the ring it will go in.
    li.insertAdjacentHTML("beforeend", `<svg class="ready-mark${s.ready ? " on" : ""}${s.ready && before?.get(s.id) === false ? " just" : ""}" viewBox="0 0 24 24" role="img" `
      + `aria-label="${s.ready ? "ready" : "not ready yet"}">`
      + (s.ready ? '<path pathLength="1" d="M5 12.5l4.6 4.6L19 7.4"/>' : '<circle cx="12" cy="12" r="6"/>') + "</svg>");

    list.append(li);
  }

  const mine = seats.find((s) => s.id === me.id);
  if (mine) me = mine;
  $("btn-ready").textContent = me.ready ? "Not ready after all" : "I'm ready";

  // The host may fill the empty chairs with computer players, always leaving
  // one for a friend: without one it is not a game with friends, and it would
  // start before anybody had the chance to come in.
  const computers = seats.filter(isComputer).length;
  const friends = seats.length - computers;
  $("computer-row").classList.toggle("hidden",
    !me.is_host || seats.length >= MAX_PLAYERS || computers >= MAX_PLAYERS - 2);

  const allReady = seats.length >= MIN_PLAYERS && friends >= 2 && seats.every((s) => s.ready);
  if (seats.length < MIN_PLAYERS) {
    say($("lobby-status"), `Waiting for players · ${MIN_PLAYERS}–${MAX_PLAYERS} can play`);
  } else if (friends < 2) {
    say($("lobby-status"), "Waiting for a friend to join.");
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
  noise(sound.click);
  try { await setReady(me.id, !me.ready); } catch (e) { say($("lobby-msg"), e.message); }
});

$("btn-computer").addEventListener("click", async () => {
  noise(sound.click);
  const b = $("btn-computer");
  b.disabled = true;
  say($("lobby-msg"), "");
  try {
    // The four everybody meets at their first game, so nobody's surprise is spoilt.
    await addComputer(room.id, STARTERS.map((id) => byId.get(id).name));
    await refreshSeats();
  } catch (e) { say($("lobby-msg"), e.message); }
  b.disabled = false;
});

// The way in, sent to a friend however this phone sends things; where it
// can't, the link is copied to be pasted.
$("btn-invite").addEventListener("click", async () => {
  noise(sound.click);
  const url = `${location.origin}${location.pathname}?room=${room.code}`;
  if (navigator.share) {
    try { await navigator.share({ title: "Napoleon's Game", text: "Join me at the table.", url }); return; }
    catch (e) { if (e?.name === "AbortError") return; }      // thought better of it
  }
  const b = $("btn-invite");
  try {
    await navigator.clipboard.writeText(url);
    b.textContent = "Link copied";
    setTimeout(() => { b.textContent = "Send an invitation"; }, 2500);
  } catch { say($("lobby-msg"), url); }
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
  sitDown();
}

/** To the table: the page goes dark and the piano with it, and the lamp comes up over the felt there (app.css). */
function sitDown() {
  document.body.classList.add("leaving");
  music.fadeAway(0.45, { now: true });
  setTimeout(() => { location.href = "game.html"; }, 420);
}
// Come back to with the browser's own Back: the page as it was, lit.
globalThis.addEventListener?.("pageshow", (e) => {
  if (!e.persisted) return;
  document.body.classList.remove("leaving");
  music.back();
});

/**
 * A guest whose browser closed in the middle of a friends' game: if it is
 * still going and their seat is still theirs, straight back to it.
 */
async function backToSeat() {
  const seat = keptSeat();
  if (!seat) return false;
  try {
    const row = await getRoom(seat.roomId);
    // A table nothing has happened at for half an hour has been given up on.
    const quiet = Date.now() - Date.parse(row.updated_at ?? "");
    const theirs = row.status === "playing" && !(quiet > 30 * 60_000)
      && (await listSeats(seat.roomId)).some((x) => x.id === seat.playerId);
    if (!theirs) {
      forgetSeat();
      if (invited) { show("friends"); await knock(invited); return true; }
      return false;
    }
    // Gone on to something else while this was being looked up: leave them to it.
    if (loadSession() || !document.body.classList.contains("at-start")) return false;
    saveSession(seat);
    location.href = "game.html";
    return true;
  } catch {
    return false;                          // offline: the seat is kept for the next try
  }
}

/**
 * Back from a finished game: straight into the same room's lobby, with the
 * same seat and the same code, ready to go again.
 */
(async () => {
  const s = loadSession();
  if (invited && isSupabaseConfigured() && (s ?? keptSeat())?.code !== invited) {
    clearSession();
    show("friends");                       // where Back leads, and where a room that isn't there is said
    return knock(invited);
  }
  if (!s && isSupabaseConfigured() && await backToSeat()) return;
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

/* ---------------- who you are ---------------- */

/**
 * What signing in is for: "profile" (then your profile), or "save" (a guest
 * who has just finished a game and wants it kept: then their profile, with
 * the game on it).
 */
let want = "profile";

/** A first game, shown round by Napoleon, until one has been played to the end or he has been told to skip it. */
const neverLearned = () => { try { return localStorage.getItem("dani_learn") !== "no"; } catch { return false; } };

function askWho() {
  say($("who-msg"), "");
  show("who");
  $("who-name").focus();
}

$("btn-who-back").addEventListener("click", () => { noise(sound.click); askSignUp(); });

let signingIn = "";                 // the username a password is being asked for

$("btn-who-next").addEventListener("click", async () => {
  const name = $("who-name").value.trim();
  if (!name) return say($("who-msg"), "Please put in your username or email.");
  if (!isSupabaseConfigured()) return say($("who-msg"), "Accounts are kept online, and this copy of the game is not.");
  noise(sound.click);
  $("btn-who-next").disabled = true;
  try {
    // An email goes straight on: whether it has an account is not for saying.
    const byEmail = name.includes("@");
    if (!byEmail && await usernameFree(name)) {
      noise(sound.turnedAway);
      return say($("who-msg"), "There's no player with that username. Go back to sign up.");
    }
    signingIn = name;
    $("pass-heading").textContent = byEmail ? "Welcome back" : `Welcome back, ${name}`;
    $("pass-word").value = "";
    say($("pass-msg"), "");
    show("pass");
    $("pass-word").focus();
  } catch (e) {
    say($("who-msg"), e.message);
  } finally {
    $("btn-who-next").disabled = false;
  }
});

$("btn-pass-back").addEventListener("click", () => { noise(sound.click); show("who"); });
$("btn-pass-go").addEventListener("click", async () => {
  $("btn-pass-go").disabled = true;
  try {
    await logIn(signingIn, $("pass-word").value);
    noise(sound.letIn);
    await signedIn();
  } catch (e) {
    if (e.about === "name") return askSignUp(e.message);
    noise(sound.turnedAway);
    say($("pass-msg"), e instanceof AccountError ? e.message : "Couldn't sign in just now. Please try again.");
  } finally {
    $("btn-pass-go").disabled = false;
  }
});

// Forgotten: a link by email. The answer is the same whoever it was.
$("forgot-row").classList.toggle("hidden", !RESET_READY);
$("btn-forgot").addEventListener("click", async () => {
  noise(sound.click);
  $("btn-forgot").disabled = true;
  try {
    await sendReset(signingIn);
    say($("pass-msg"), "If there is an account, a link is on its way to its email.");
  } catch (e) {
    say($("pass-msg"), e.message);
  } finally {
    $("btn-forgot").disabled = false;
  }
});
$("btn-reset-go").addEventListener("click", async () => {
  $("btn-reset-go").disabled = true;
  try {
    const who = await newPassword($("reset-pass").value);
    noise(sound.letIn);
    if (who) return showProfile("Your new password is saved.");
    askWho();                                       // no username yet: signing in asks for one
  } catch (e) {
    noise(sound.turnedAway);
    say($("reset-msg"), e.message);
  } finally {
    $("btn-reset-go").disabled = false;
  }
});

/**
 * Signing up: a username, an email and a password, on one page. An account
 * made already but with no username yet is asked for that alone, and `why`.
 */
function askSignUp(why = "") {
  const half = signUpHalfway();
  for (const id of ["new-email", "new-pass", "sign-up-hint", "sign-up-links"]) $(id).classList.toggle("hidden", half);
  $("sign-up-heading").textContent = half ? "Choose a username" : "Sign up";
  $("sign-up-heading").className = half ? "opt-label" : "sr-only";   // the button says "Sign up"
  say($("new-msg"), why);
  show("signUp");
  $("new-name").focus();
}

$("btn-have-account").addEventListener("click", () => { noise(sound.page); askWho(); });
$("btn-new-go").addEventListener("click", async () => {
  if (!$("new-name").value.trim()) return say($("new-msg"), "Please choose a username.");
  if (!isSupabaseConfigured()) return say($("new-msg"), "Accounts are kept online, and this copy of the game is not.");
  say($("new-msg"), "");
  $("btn-new-go").disabled = true;
  try {
    if (signUpHalfway()) await finishSignUp($("new-name").value);
    else await signUp({ username: $("new-name").value, email: $("new-email").value, password: $("new-pass").value });
    noise(sound.letIn);
    await signedIn({ fresh: true });
  } catch (e) {
    noise(sound.turnedAway);
    askSignUp(e instanceof AccountError ? e.message : "Couldn't make your account just now. Please try again.");
  } finally {
    $("btn-new-go").disabled = false;
  }
});

// What is kept, from signing up or from your profile; and, signed in, the way to be rid of it.
function showKept() {
  noise(sound.page);
  delete $("btn-delete").dataset.sure;
  $("btn-delete").textContent = "Delete my account";
  $("btn-delete").classList.toggle("hidden", !account());
  say($("delete-msg"), "");
  show("privacy");
}
$("btn-privacy").addEventListener("click", showKept);
$("btn-kept").addEventListener("click", showKept);
$("btn-privacy-back").addEventListener("click", () => { noise(sound.click); show(account() ? "profile" : "signUp"); });

/** Signed in (or just signed up): on to whatever it was for. */
async function signedIn({ fresh = false } = {}) {
  // A guest's last game goes with them, whichever way they came to sign up.
  const saved = (want === "save" || fresh) && await savePendingResult();
  showProfile(saved ? "Your result has been saved." : "");
}

/**
 * A guest's last game, kept on this device for a while after it ended in
 * case they signed up: counted on their new profile and put on the board.
 * Whether there was one.
 */
async function savePendingResult() {
  let pending = null;
  try { pending = JSON.parse(localStorage.getItem("dani_pending_result") ?? "null"); } catch { /* junk */ }
  try { localStorage.removeItem("dani_pending_result"); } catch { /* private window */ }
  const who = account();
  if (!pending?.game || !who || Date.now() - pending.at > 6 * 3600_000) return false;
  const { stats } = countGame(normal(who.stats), pending.game);
  await saveProfile({ stats });
  try {
    await saveScores(SOLO, [{ name: who.username, total: pending.game.score }], { userId: who.id, players: pending.players });
  } catch (e) { console.error(e); }
  return true;
}

/* ---------------- your profile ---------------- */

$("btn-profile")?.addEventListener("click", () => {
  noise(sound.page);
  if (account()) return showProfile();
  want = "profile";
  askSignUp();
});

const fmtDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

/** Your username and icon, your best and your games, and every general: met, or a secret still. */
async function showProfile(note = "") {
  show("profile");
  say($("profile-msg"), note);
  drawProfile(account());
  const was = picked;
  const fresh = await fetchProfile().catch(() => null);
  // An icon chosen while that was on its way: yours is the newer.
  if (picked !== was) await saveProfile({ icon: picked.id });
  if (fresh) drawProfile(account());
}

$("btn-my-scores")?.addEventListener("click", () => {
  const who = account();
  if (who) { sound.page(); showMyScores(nameKey(who.username)); }
});

/** The i beside "The generals": what the wall of them says, and what it doesn't. */
$("btn-generals-info")?.addEventListener("click", () => {
  noise(sound.click);
  const pop = popup("The generals");
  if (!pop) return;
  const h = document.createElement("h2");
  h.className = "smallcaps player-name";
  h.textContent = "The generals";
  pop.body.append(h);
  for (const text of [
    "A general filled in white is one you finish above more often than not. The others are only an outline, until you do.",
    "Each has their own way of playing: how much they risk, and how often they bluff.",
    "The empty frames are generals you have yet to meet. They will come to your table when they deem fit.",
  ]) {
    const p = document.createElement("p");
    p.className = "gen-history";
    p.textContent = text;
    pop.body.append(p);
  }
});

/** The last icon chosen on this page. */
let picked = { id: null };

function drawProfile(account) {
  if (!account) return;
  const stats = normal(account.stats);
  // Nothing chosen yet: an empty frame, as the generals' own wait empty below.
  const icon = iconFor(account.icon);
  $("profile-icon").innerHTML = iconSvg(icon, "profile-icon-svg") + PENCIL;
  $("profile-icon").classList.toggle("empty", !icon);
  $("profile-name").textContent = account.username;
  $("profile-best").textContent = stats.games ? scoreText(stats.best) : "—";
  $("profile-games").textContent = String(stats.games);
  const list = $("profile-generals");
  list.innerHTML = "";
  // Whoever you have met first; the empty frames after them say nothing of who is still to come.
  const known = (g) => (stats.records[g.id]?.played ?? 0) > 0;
  for (const g of [...GENERALS.filter(known), ...GENERALS.filter((x) => !known(x))]) {
    const met = known(g);
    const li = document.createElement("li");
    list.append(li);
    if (!met) {
      // Not met yet: an empty frame, and not a word about who it is for.
      li.className = "gen-frame unmet";
      li.innerHTML = '<div class="gen-hang"></div>';
      li.setAttribute("aria-label", "Not yet met");
      continue;
    }
    // Filled in once you beat them more often than not; an outline until then.
    const b = document.createElement("button");
    b.type = "button";
    b.className = "gen-frame";
    b.innerHTML = `<span class="gen-hang">${iconSvg(g.id, "", { line: !beating(stats, g.id) })}</span>`
      + `<span class="gen-name">${g.name}</span><span class="gen-rec">${percent(stats, g.id)}</span>`;
    b.addEventListener("click", () => showGeneral(g, stats));
    li.append(b);
  }
}

const PENCIL = '<svg class="pencil" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l1.2-5L15.6 4.6l3.8 3.8L8 19.8zM17 3.2l1.5-1.5 3.8 3.8L20.8 7z"/></svg>';
const percent = (stats, id) => `${Math.round(rate(stats, id) * 100)}%`;

/** A general you have met, tapped: how many games there have been between you. */
function showGeneral(g, stats) {
  noise(sound.click);
  const pop = popup(g.name);
  if (!pop) return;
  noise(() => sound.generalNoise(g.id, 0.15));
  pop.body.innerHTML = `${iconSvg(g.id, "player-icon", { line: !beating(stats, g.id) })}<h2 class="smallcaps player-name">${g.name}</h2>`;
  pop.body.append(facts([["Games together", String(stats.records[g.id].played)], ["You finished higher", percent(stats, g.id)]]));
  const told = document.createElement("p");
  told.className = "gen-history";
  told.textContent = HISTORY[g.id].join(" ");
  pop.body.append(told);
}

// Your icon: any general you are ahead of, right now, or none. Once chosen it
// stays yours, even if they later get the better of you.
$("profile-icon").addEventListener("click", () => {
  const who = account();
  if (!who) return;
  const can = iconChoices(normal(who.stats));
  const host = $("icon-pick");
  host.innerHTML = "";
  const choose = (id, inside) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-choice" + (iconFor(who.icon) === id ? " on" : "");
    b.innerHTML = inside;
    b.addEventListener("click", async () => {
      noise(sound.page);
      picked = { id };
      saveProfile({ icon: id });
      show("profile");
      drawProfile(account());
    });
    host.append(b);
  };
  for (const id of can) choose(id, `${iconSvg(id)}<span>${byId.get(id).name}</span>`);
  if (can.length || who.icon) choose(null, `${iconSvg(null)}<span>None</span>`);
  noise(sound.page);
  show("icons");
});
$("btn-icons-back").addEventListener("click", () => { noise(sound.click); show("profile"); });

$("btn-logout").addEventListener("click", async () => {
  noise(sound.click);
  await logOut();
  show("start");
});

// Asked twice, on the button itself: there is no undoing it.
$("btn-delete").addEventListener("click", async () => {
  const b = $("btn-delete");
  noise(sound.click);
  if (!b.dataset.sure) {
    b.dataset.sure = "yes";
    b.textContent = "Tap again to delete everything";
    say($("delete-msg"), "Your username, record, scores and reviews will be gone for good.");
    return;
  }
  b.disabled = true;
  try {
    await deleteAccount();
    show("start");
  } catch (e) {
    say($("delete-msg"), e.message);
  } finally {
    b.disabled = false;
  }
});

/* ---------------- my pack doesn't have a code ---------------- */

$("btn-no-code")?.addEventListener("click", () => {
  noise(sound.page);
  $("pack-form").classList.remove("hidden");
  $("pack-thanks").classList.add("hidden");
  if (!$("pack-name").value) $("pack-name").value = $("player-name").value.trim();
  say($("pack-msg"), "");
  show("pack");
});
// Back to the name while it is being filled in; once it has gone, to the front door.
$("btn-pack-back").addEventListener("click", () => {
  noise(sound.click);
  show($("pack-thanks").classList.contains("hidden") ? "name" : "start");
});
$("btn-pack-send").addEventListener("click", async () => {
  if (!isSupabaseConfigured()) return say($("pack-msg"), "This copy of the game isn't connected.");
  $("btn-pack-send").disabled = true;
  try {
    await requestPackCode({ name: $("pack-name").value, email: $("pack-email").value, situation: $("pack-where").value });
    noise(sound.page);
    $("pack-form").classList.add("hidden");
    $("pack-thanks").classList.remove("hidden");
  } catch (e) {
    say($("pack-msg"), e.message);
  } finally {
    $("btn-pack-send").disabled = false;
  }
});

/* ---------------- kept on the phone ---------------- */

// Once the page is up, the phone is asked to keep the pictures and sounds for
// next time (sw.js). Not on somebody's own computer, where they are being
// changed, unless asked (?keep).
if (globalThis.navigator?.serviceWorker && (location.protocol === "https:" || /[?&]keep\b/.test(location.search))) {
  sound.onceUp(() => navigator.serviceWorker.register("sw.js").catch(() => { /* it only means a slower visit */ }));
}

/* ---------------- straight in from the end of a game ---------------- */

// Back from the link in a "forgot your password" email.
if (/[#&](type=recovery|error_code=)/.test(location.hash)) {
  want = "profile";
  const tooOld = location.hash.includes("error_code=");
  (tooOld ? Promise.resolve(false) : openReset().catch(() => false)).then((ok) => {
    history.replaceState(null, "", location.pathname);
    if (ok) return show("newPass");
    askWho();
    say($("who-msg"), "That link has run out. Please ask for a new one.");
  });
}

// "Sign up, to save your result".
if (location.hash === "#signup") {
  history.replaceState(null, "", location.pathname);
  want = "save";
  if (account()) {
    savePendingResult().then((saved) => showProfile(saved ? "Your result has been saved." : ""));
  } else {
    askSignUp();
  }
}

/* ---------------- the leaderboard, from the corner ---------------- */

// One board for everybody against the computer, as two pages side by side --
// this month and all time -- swiped between, or picked by the two words above
// them, whose underline follows the page.
const closeBoards = () => {
  $("boards-overlay")?.classList.add("hidden");
  document.body.classList.remove("at-boards");
};

(function boards() {
  const overlay = $("boards-overlay");
  const strip = $("board-swipe");
  const tabs = [...($("board-tabs")?.querySelectorAll("[data-page]") ?? [])];
  const bar = $("board-tabs")?.querySelector(".swipe-bar");
  const pages = [$("board-month"), $("board-all")];
  if (!overlay || !strip) return;

  let page = 0;
  const prev = $("board-prev");
  const next = $("board-next");
  const mark = (i) => {
    if (i !== page) noise(sound.page);
    page = i;
    tabs.forEach((t, k) => {
      t.classList.toggle("on", k === i);
      t.setAttribute("aria-selected", String(k === i));
    });
    // A bare arrow on whichever side there is another page.
    if (prev) prev.hidden = i === 0;
    if (next) next.hidden = i === pages.length - 1;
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
  prev?.addEventListener("click", () => go(page - 1));
  next?.addEventListener("click", () => go(page + 1));

  $("btn-boards")?.addEventListener("click", () => {
    noise(sound.page);
    overlay.classList.remove("hidden");
    document.body.classList.add("at-boards");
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
  $("btn-close-boards")?.addEventListener("click", () => { noise(sound.click); closeBoards(); });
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
      if (swiped) return;                      // the end of a swipe, not a tap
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

  // Start on a piece in the middle of the row, so there are cards either side.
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

  // Swiped, by a thumb or a mouse. Done here rather than left to the browser:
  // the strip lies over the page and only its cards can be touched, and some
  // phones won't scroll a strip like that by its cards. It follows the finger,
  // and stops with a card in the middle: the next one along after a flick.
  let held = null;
  let swiped = false;
  const area = track.parentElement;
  area.addEventListener("pointerdown", (e) => {
    swiped = false;
    if (e.button > 0 || !e.isPrimary || e.target.closest?.(".car-nav")) return;
    held = { id: e.pointerId, x: e.clientX, from: track.scrollLeft, at, last: e.clientX, when: e.timeStamp, speed: 0 };
  });
  area.addEventListener("pointermove", (e) => {
    if (held?.id !== e.pointerId) return;
    const gone = e.clientX - held.x;
    if (!swiped) {
      if (Math.abs(gone) < 8) return;
      swiped = true;
      stop();
      track.style.scrollSnapType = "none";
      try { area.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    }
    const dt = Math.max(1, e.timeStamp - held.when);
    held.speed = 0.6 * ((e.clientX - held.last) / dt) + 0.4 * held.speed;
    held.last = e.clientX;
    held.when = e.timeStamp;
    track.scrollLeft = held.from - gone;
  });
  const dropped = (e) => {
    if (held?.id !== e.pointerId) return;
    const { speed, at: was, when } = held;
    held = null;
    if (!swiped) return;
    mark();
    const flick = e.timeStamp - when < 80 && Math.abs(speed) > 0.3;
    const to = flick && at === was ? at - Math.sign(speed) : at;
    go(Math.min(items.length - 1, Math.max(0, to)));
    setTimeout(() => { if (!held) track.style.scrollSnapType = ""; }, 450);
    setTimeout(() => { swiped = false; }, 50);      // the click that follows has been and gone
  };
  area.addEventListener("pointerup", dropped);
  area.addEventListener("pointercancel", dropped);
  area.addEventListener("dragstart", (e) => e.preventDefault());

  $("car-prev")?.addEventListener("click", () => { stop(); go(at - 1); });
  $("car-next")?.addEventListener("click", () => { stop(); go(at + 1); });

  // Turned over where it lies, to the story on its back, and brought up to a
  // size the story can be read at. Tapped again, it turns back.
  function turn(item) {
    stop();
    const card = item.querySelector(".card");
    const shown = !item.classList.contains("turned");
    item.classList.toggle("turned", shown);
    track.classList.toggle("reading", shown);      // over the page, not pushing it down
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
