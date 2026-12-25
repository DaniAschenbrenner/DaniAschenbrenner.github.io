/**
 * The two leaderboards.
 *
 * Playing with friends: one board per room code. A room keeps its code from
 * one game to the next, and every game finished under it goes on its board,
 * one line per player, with the date. The same name can be on it any number
 * of times -- the date is what tells one evening's Theo from another's.
 *
 * Playing against the computer: one board for everybody per number of
 * computer players, because beating two is not beating four. Three bots is
 * the code BOTS (what the only board was called before there was a choice, so
 * its scores stay where they were made); two and four are BOT2 and BOT4. Only
 * the person goes on it, never the bots. Room codes are made from an alphabet
 * with no letter O in it, so no room can ever take one of these codes.
 *
 * Against the hard computer players the boards are kept apart again: HARD2,
 * HARD3 and HARD4. (Room codes are four letters, so HARD itself never clashes
 * with these five-letter ones.)
 *
 * They are all shown as one, though (SOLO): every game against the computer,
 * however many and however hard, on one board. Since Dani's December notes
 * every game is its own line -- the same player can be on it many times --
 * and new games are written under SOLO itself, with the account they belong
 * to (user_id) and how many sat at the table. The board is long, so it comes
 * a page at a time (supabase/accounts.sql, dani_board_page).
 *
 * Every board can be seen two ways: this month's games, which is what it
 * opens on, so a newcomer has a board they can get onto; and all time. The
 * month is the calendar month by this phone's clock.
 *
 * Both are kept in Supabase (dani_scores, see README.md).
 */

import { getSupabase } from "./supabaseClient.js";
import { T_SCORES } from "./config.js";
import { money } from "./engine/cards.js";
import { iconSvg } from "./generals.js";

export const BOTS = "BOTS";

/** The board for a game against `n` computer players, the hard ones if `hard`. */
export const botsCode = (n, hard = false) => (hard ? `HARD${n}` : n === 3 ? BOTS : `BOT${n}`);

/** How many computer players a board is for, or null for a room's board. */
export const botsIn = (code) => (code === BOTS ? 3
  : /^(BOT|HARD)[2-4]$/.test(code ?? "") ? Number(code.at(-1)) : null);

/** Whether a board is for games against the hard computer players. */
export const isHard = (code) => /^HARD[2-4]$/.test(code ?? "");

/** The one board everybody playing alone goes on: every one of the codes above. */
export const SOLO = "SOLO";
export const SOLO_CODES = ["SOLO", "BOTS", "BOT2", "BOT4", "HARD2", "HARD3", "HARD4"];

/** How many lines of a board come at a time. */
export const PAGE = 50;

/* ---------------- keeping them ---------------- */

/**
 * Put a finished game's scores on a board. Returns when it was played.
 * `userId` and `players`: whose account the line is (against the computer),
 * and how many were at the table.
 */
export async function saveScores(code, scores, { userId = null, players = null } = {}) {
  const when = new Date().toISOString();
  const rows = scores.map((sc) => ({
    room_code: code, name: sc.name, score: sc.total, played_at: when,
    ...(userId ? { user_id: userId } : {}),
    ...(players ? { players } : {}),
  }));
  if (!rows.length) return when;
  const sb = await getSupabase();
  const { data, error } = await sb.from(T_SCORES).insert(rows).select("played_at");
  if (error) throw new Error(error.message);
  return data?.[0]?.played_at ?? when;               // the database's own clock
}

/**
 * A page of the scores made under this code, best first, each with its place:
 * ever, or `since` a time. From `from`, `count` lines.
 */
export async function loadBoard(code, { since = null, from = 0, count = PAGE } = {}) {
  if (code === SOLO) return loadSoloPage({ since, from, count });
  const sb = await getSupabase();
  let q = sb
    .from(T_SCORES)
    .select("name, score, played_at")
    .eq("room_code", code);
  if (since) q = q.gte("played_at", since);
  const { data, error } = await q
    .order("score", { ascending: false })
    .order("played_at", { ascending: true })
    .order("name", { ascending: true })              // level lines keep one order from page to page
    .range(from, from + count - 1);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r, i) => ({ ...r, place: from + i + 1 }));
}

/**
 * A page of the board against the computer: every game its own line, best
 * first, with its place and the player's icon. From `from`, `count` lines.
 * If the database hasn't the paging function yet, the plain lines, no icons.
 */
export async function loadSoloPage({ since = null, from = 0, count = PAGE } = {}) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_board_page", { p_since: since, p_from: from, p_count: count });
  if (!error) return data ?? [];
  let q = sb.from(T_SCORES).select("name, score, played_at").in("room_code", SOLO_CODES);
  if (since) q = q.gte("played_at", since);
  const res = await q.order("score", { ascending: false }).order("played_at", { ascending: true }).range(from, from + count - 1);
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []).map((r, i) => ({ ...r, place: from + i + 1 }));
}

/**
 * The few lines the end of a game shows of this month's board: the top one,
 * the one above yours, and yours, each with `pos`, its line on the board.
 * Yours is marked `me`, and `kept` if it is on the board for everybody to
 * see (a player has their best eight). `at`: when it was written, if it was.
 */
async function shortSolo(score, at) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_board_end", { p_score: score, p_since: monthStart(), p_at: at });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** The same of a room's board, which is short enough to look through here. */
async function shortRoom(code, name, score, at) {
  const rows = (await loadBoard(code, { since: monthStart(), count: 1000 })).map((r, i) => ({ ...r, pos: i + 1 }));
  const mine = at && rows.find((r) => r.name === name && r.score === score
    && Math.abs(Date.parse(r.played_at) - Date.parse(at)) < 2000);
  if (!mine) return rows.slice(0, 3);
  Object.assign(mine, { me: true, kept: true });
  return rows.filter((r) => r.pos === 1 || r.pos === mine.pos - 1 || r === mine);
}

/* ---------------- showing them ---------------- */

const fmtDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

/** Which games the boards show: "month" (this one) or "all". One choice for every board on the page. */
let period = "month";

/**
 * Scores against the computer from before accounts were made with an earlier
 * version of the game, and say so. The last of them was played at 13:10 UTC
 * on 24 December 2026, and the first with an account that evening.
 */
const ACCOUNTS_FROM = Date.parse("2026-12-24T18:00:00Z");
const oldVersion = (iso) => Date.parse(iso) < ACCOUNTS_FROM;

/** The first moment of this month, by this phone's clock. */
export const monthStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
};

/** The latest ask for each host, so an answer that comes back late is dropped. */
const asks = new WeakMap();

/**
 * Fetch a board and draw it into `host`, with its This month · All time
 * switch. Lines from the game just played (`fresh`, their played_at) are
 * picked out. Never throws: a board that can't be fetched says so. A `code`
 * of null empties the host (or says `waiting`), and drops anything still on
 * its way to it. `guest`, a `{ name, score }`: somebody playing without an
 * account, shown to themselves where they would be, and kept nowhere.
 * `quietIfEmpty`: nothing at all until there is a score to show.
 */
export async function fillBoard(host, code, { fresh = null, only = null, guest = null, waiting = "", quietIfEmpty = false } = {}) {
  if (!host) return;
  const ask = {};
  asks.set(host, ask);
  if (!code) {
    host.innerHTML = "";
    if (waiting) host.append(quiet(waiting));
    return;
  }
  // `only`: one period, for a page of its own (the front page's board, which
  // is swiped between the two), drawn without a heading or a switch.
  const shown = only ?? period;
  let rows = null;
  try {
    rows = await loadBoard(code, { since: shown === "month" ? monthStart() : null });
  } catch (e) {
    console.error(e);
  }
  if (asks.get(host) !== ask) return;
  if (quietIfEmpty && rows && !rows.length) {
    // Nothing this month; but a room used before has older games to look back on.
    const older = shown === "month" ? await loadBoard(code, { since: null }).catch(() => []) : [];
    if (asks.get(host) !== ask) return;
    if (!older.length) { host.innerHTML = ""; return; }
  }
  drawBoard(host, rows, {
    code, fresh, guest, period: shown, bare: Boolean(only),
    onPeriod: (p) => { period = p; fillBoard(host, code, { fresh, guest }); },
  });
}

/** Draw `rows` (null: they couldn't be fetched) into `host`. */
function drawBoard(host, rows, { code, fresh, guest = null, period: shown, onPeriod, bare = false }) {
  host.innerHTML = "";
  const bots = botsIn(code);
  const solo = code === SOLO;
  if (!bare) {
    const h = document.createElement("h3");
    h.textContent = solo ? "Against the computer"
      : bots ? `Against ${bots} ${isHard(code) ? "hard " : ""}computer players` : "With friends";
    host.append(h);
  }

  if (!rows) {
    const p = document.createElement("p");
    p.className = "board-empty";
    p.textContent = "Couldn’t reach the leaderboard just now.";
    host.append(p);
    return;
  }

  // This month · All time: two words to tap, the one showing lit.
  if (!bare) {
    const when = document.createElement("div");
    when.className = "board-when";
    when.setAttribute("role", "group");
    when.setAttribute("aria-label", "Which games");
    for (const [p, label] of [["month", "This month"], ["all", "All time"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "board-when-btn" + (p === shown ? " on" : "");
      b.textContent = label;
      b.setAttribute("aria-pressed", String(p === shown));
      if (p !== shown) b.addEventListener("click", () => onPeriod(p));
      when.append(b);
    }
    host.append(when);
  }

  if (!rows.length && !guest) {
    const p = document.createElement("p");
    p.className = "board-empty";
    p.textContent = shown === "month" ? "No games this month yet."
      : solo ? "No games yet." : bots ? `No games against ${bots} yet.` : "No games finished under this code yet.";
    host.append(p);
    return;
  }

  // Three columns: where they came, who (with when, small, under the name),
  // and what they made, on the right where the eye runs down the scores.
  const list = document.createElement("div");
  list.className = "board-list";
  host.append(list);
  // A guest's line goes in above the first score it beats, and everybody
  // under it is a place lower. Level scores share a place.
  let waiting = guest;
  let last = { place: 0, score: null };
  let count = 0;
  const line = (r, me = false) => {
    list.append(boardRow(r, { fresh, solo, me }));
    last = r;
    count += 1;
  };
  const seat = () => {
    line({ ...waiting, played_at: null, place: last.score === waiting.score ? last.place : count + 1 }, true);
    waiting = null;
  };
  const add = (page) => {
    for (const r of page) {
      if (waiting && r.score < waiting.score) seat();
      line(guest && !waiting ? { ...r, place: Number(r.place) + 1 } : r);
    }
    if (waiting && page.length < PAGE) seat();
  };
  add(rows);

  // Every board goes on as far as anybody has played: a page at a time, and "See more" for the next.
  if (rows.length >= PAGE) {
    let from = rows.length;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "link-back board-more";
    more.textContent = "See more";
    more.addEventListener("click", async () => {
      more.disabled = true;
      more.textContent = "Fetching…";
      try {
        const next = await loadBoard(code, { since: shown === "month" ? monthStart() : null, from, count: PAGE });
        add(next);
        from += next.length;
        if (next.length < PAGE) more.remove();
      } catch (e) {
        console.error(e);
      }
      more.disabled = false;
      more.textContent = "See more";
    });
    host.append(more);
  }
}

/** A line of quiet words where a board would be. */
function quiet(text) {
  const p = document.createElement("p");
  p.className = "board-empty";
  p.textContent = text;
  return p;
}

/** One line of a board: place, the player (icon, name, date), and the score. */
export function boardRow(r, { fresh = null, solo = false, me = false } = {}) {
  const row = document.createElement("div");
  const mine = me || (fresh && r.played_at && Math.abs(Date.parse(r.played_at) - Date.parse(fresh)) < 2000);
  row.className = "board-row" + (mine ? " fresh" : "") + (r.place <= 3 ? " podium" : "") + (Number(r.place) === 1 ? " first" : "");
  const cell = (parent, cls, text) => {
    const c = document.createElement("span");
    c.className = cls;
    c.textContent = text;
    parent.append(c);
    return c;
  };
  cell(row, "board-rank", r.place == null ? "" : String(r.place));
  const who = cell(row, "board-who", "");
  if (solo) {
    const line = cell(who, "board-line", "");
    line.insertAdjacentHTML("beforeend", iconSvg(r.icon ?? null, "gen-icon board-icon"));
    const name = cell(line, "board-name", r.name);
    // A player with an account: tap the name for their profile.
    if (r.username_key) {
      name.classList.add("board-link");
      name.setAttribute("role", "button");
      name.tabIndex = 0;
      const open = () => showPlayer(r.username_key, r.name);
      name.addEventListener("click", open);
      name.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    }
  } else {
    cell(who, "board-name", r.name);
  }
  if (r.played_at) {
    const date = cell(who, "board-date", fmtDate(r.played_at));
    if (solo && oldVersion(r.played_at)) cell(date, "board-old", "old version");
  }
  cell(row, "board-score", money(r.score));
  return row;
}

/* ---------------- a player, from the board ---------------- */

/**
 * Somebody's name tapped on the board: a small card with their icon, their
 * best score, how many games they have played, and the day they joined.
 */
export async function showPlayer(usernameKey, shownName = "") {
  const doc = globalThis.document;
  if (!doc?.body) return;
  const box = doc.createElement("div");
  box.className = "overlay player-overlay";
  box.setAttribute("role", "dialog");
  box.innerHTML = `<div class="player-card"><p class="board-empty">Fetching…</p></div>
    <div class="overlay-foot btn-row"><button class="link-back" type="button">Back</button></div>`;
  doc.body.append(box);
  const close = () => box.remove();
  box.querySelector(".link-back").addEventListener("click", close);
  box.addEventListener("click", (e) => { if (!e.target.closest(".player-card > *, button")) close(); });
  const card = box.querySelector(".player-card");
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.from("dani_public_profiles").select("*").eq("username_key", usernameKey).maybeSingle();
    if (error || !data) throw error ?? new Error("no profile");
    card.innerHTML = "";
    card.insertAdjacentHTML("beforeend", iconSvg(data.icon ?? null, "gen-icon player-icon"));
    const h = doc.createElement("h2");
    h.className = "smallcaps player-name";
    h.textContent = data.username;
    card.append(h);
    const facts = doc.createElement("dl");
    facts.className = "player-facts";
    for (const [k, v] of [["Highest score", money(Number(data.best) || 0)], ["Games played", String(data.games ?? 0)], ["Joined", fmtDate(data.joined)]]) {
      const dt = doc.createElement("dt"); dt.textContent = k;
      const dd = doc.createElement("dd"); dd.textContent = v;
      facts.append(dt, dd);
    }
    card.append(facts);
  } catch (e) {
    console.error(e);
    card.innerHTML = "";
    const p = doc.createElement("p");
    p.className = "board-empty";
    p.textContent = `Couldn’t fetch ${shownName || "that player"} just now.`;
    card.append(p);
  }
}

/* ---------------- your place, at the end of a game ---------------- */

/**
 * This month's board in brief, at the end of a game: the top line, three dots
 * for however many are left out, the line above you, and you. `name` is
 * yours, or "Guest"; `at`, when your line was written, if it was.
 */
export async function fillShort(host, { code, name, score, at = null, icon = null }) {
  if (!host) return;
  const ask = {};
  asks.set(host, ask);
  const solo = code === SOLO;
  host.innerHTML = "";
  host.append(quiet("Finding your place…"));
  let rows = null;
  try {
    rows = solo ? await shortSolo(score, at) : await shortRoom(code, name, score, at);
  } catch (e) {
    console.error(e);
  }
  if (asks.get(host) !== ask) return;                // gone on to the full board
  host.innerHTML = "";
  const h = document.createElement("h3");
  h.textContent = "This month's leaderboard";
  host.append(h);
  if (!rows) { host.append(quiet("Couldn’t reach the leaderboard just now.")); return; }
  const list = document.createElement("div");
  list.className = "board-list";
  let before = 0;
  for (const r of rows) {
    if (before && r.pos > before + 1) {
      const dots = document.createElement("div");
      dots.className = "board-dots";
      dots.textContent = "...";
      list.append(dots);
    }
    before = Number(r.pos);
    list.append(boardRow(r.me ? { ...r, name, icon, played_at: null, username_key: null } : r, { solo, me: r.me }));
  }
  host.append(list);
  const mine = rows.find((r) => r.me);
  if (!mine) host.append(quiet("Your score couldn’t be saved this time."));
  else if (at && !mine.kept) host.append(quiet("Not one of your best 8 this month, so it isn’t on the board."));
}

/* ---------------- one person per name ---------------- */

/** Asked for a name somebody else's device already holds. */
export class NameTaken extends Error {}

/** This browser's own id, which is what holds a name (see supabase/names.sql). */
function deviceId() {
  const KEY = "dani_device";
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return null;                                  // private window: nothing to hold it with
  }
}

/**
 * Claim `name` for this device before it goes on the board against the
 * computer. Throws NameTaken if another device has it. Anything else that
 * goes wrong -- offline, the table not set up yet -- lets you through: the
 * game is never stopped for want of the leaderboard.
 */
export async function claimName(name) {
  const device = deviceId();
  if (!device) return;
  let error = null;
  try {
    const sb = await getSupabase();
    ({ error } = await sb.rpc("dani_claim_name", { p_name: name, p_device: device }));
  } catch (e) {
    console.error(e);
    return;
  }
  if (error && /name taken/i.test(error.message ?? "")) {
    throw new NameTaken("That name is already on the leaderboard. Please choose another.");
  }
  if (error) console.error(error);
}
