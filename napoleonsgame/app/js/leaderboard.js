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

import { getSupabase } from "./supabaseClient.js?v=a8bbc89";
import { T_SCORES } from "./config.js?v=a8bbc89";
import { money } from "./engine/cards.js?v=a8bbc89";
import { GENERALS, iconSvg } from "./generals.js?v=a8bbc89";
import { popup, facts } from "./popup.js?v=a8bbc89";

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

/** When this score was put on the board, if it was: within an hour of `end`, by either clock. */
export async function savedAt(code, name, score, end) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(T_SCORES).select("played_at")
    .eq("room_code", code).eq("name", name).eq("score", score)
    .gte("played_at", new Date(end - 3600_000).toISOString())
    .order("played_at", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0]?.played_at ?? null;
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
 * Where a score comes on the board against the computer: `{ pos, place, kept }`,
 * its line, its place (level scores share one), and whether it is there for
 * everybody to see (a player has their best few). `at`: when it was
 * written, if it was; `since`: this month's board, or all time (null).
 */
async function standing(score, at, since) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_board_end", { p_score: score, p_since: since, p_at: at });
  if (error) throw new Error(error.message);
  const me = data?.find((r) => r.me);
  return me ? { pos: Number(me.pos), place: Number(me.place), kept: me.kept } : null;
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
 * `quietIfEmpty`: nothing at all until there is a score to show. `mine`, a
 * `{ name, score, at }`: the end of a game, where the board is a list of its own
 * that opens with your line in the middle and goes on above and below it.
 */
export async function fillBoard(host, code, { fresh = null, only = null, guest = null, mine = null, waiting = "", quietIfEmpty = false } = {}) {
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
  const since = shown === "month" ? monthStart() : null;
  let rows = null;
  let from = 0;
  let stand = null;
  // The whole board, asked for at the end of a game: say it is on its way.
  if (mine) {
    const old = host.querySelector?.(".board-scroll");
    if (old) old.classList.add("fetching");
    else { host.innerHTML = ""; host.append(quiet("Fetching…")); }
  }
  try {
    // Opened round your own line: half a page above it, half below.
    if (mine && code === SOLO) stand = await standing(mine.score, mine.at, since).catch(() => null);
    if (stand) from = Math.max(0, stand.pos - 1 - PAGE / 2);
    rows = await loadBoard(code, { since, from, count: mine && code !== SOLO ? 1000 : PAGE });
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
    code, fresh, guest, period: shown, bare: Boolean(only), mine, stand, from, since,
    onPeriod: (p) => { period = p; fillBoard(host, code, { fresh, guest, mine }); },
  });
}

/** Draw `rows` (null: they couldn't be fetched) into `host`. */
function drawBoard(host, rows, { code, fresh, guest = null, period: shown, onPeriod, bare = false, mine = null, stand = null, from = 0, since = null }) {
  host.innerHTML = "";
  const bots = botsIn(code);
  const solo = code === SOLO;
  if (!bare && !mine) {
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

  // Where they came, who (their icon, their name, and when, small, under it),
  // and what they made, on the right where the eye runs down the scores.
  const list = document.createElement("div");
  list.className = "board-list";
  // At the end of a game the list moves by itself, under the two words.
  const box = mine ? document.createElement("div") : host;
  if (mine) {
    box.className = "board-scroll";
    box.tabIndex = 0;
    host.append(box);
  }
  box.append(list);
  // A guest's line goes in above the first score it beats, and everybody
  // under it is a place lower. Level scores share a place.
  let waiting = guest;
  let last = { place: 0, score: null };
  let count = from;
  const line = (r, me = false) => {
    list.append(boardRow(r, { fresh, own: mine, solo, me, guest: me && Boolean(guest) }));
    last = r;
    count += 1;
  };
  const seat = () => {
    line({ ...waiting, played_at: null, place: last.score === waiting.score ? last.place : stand?.place ?? count + 1 }, true);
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

  let next = from + rows.length;
  const page = (at, n = PAGE) => loadBoard(code, { since, from: at, count: n });
  if (mine) {
    openRound(box, list, {
      top: from,
      // Not on the board itself (not one of their best): where it would be.
      at: stand && Math.min(stand.pos - 1 - from, list.children.length - 1),
      above: async (start, n) => (await page(start, n)).map((r) => boardRow(r, { fresh, own: mine, solo })),
      below: solo && rows.length >= PAGE ? async () => {
        const got = await page(next);
        next += got.length;
        add(got);
        return got.length >= PAGE;
      } : null,
    });
    return;
  }

  // Every board goes on as far as anybody has played: a page at a time, and "See more" for the next.
  if (rows.length >= PAGE) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "link-back board-more";
    more.textContent = "See more";
    more.addEventListener("click", async () => {
      more.disabled = true;
      more.textContent = "Fetching…";
      try {
        const got = await page(next);
        add(got);
        next += got.length;
        if (got.length < PAGE) more.remove();
      } catch (e) {
        console.error(e);
      }
      more.disabled = false;
      more.textContent = "See more";
    });
    host.append(more);
  }
}

/**
 * A long board opened in the middle: your line half way down, and more of it
 * fetched as either end comes near. `top`: how many lines there are above the
 * first one here. `above(start, n)` gives lines to put before it; `below()`
 * adds its own, and says whether there are still more.
 */
function openRound(box, list, { top, at, above, below }) {
  const row = list.querySelector(".fresh") ?? list.children[at ?? -1];
  if (row) box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
  let busy = false;
  const look = async () => {
    if (busy || !box.isConnected) return;
    const near = box.clientHeight;
    busy = true;
    try {
      if (top > 0 && box.scrollTop < near) {
        const n = Math.min(PAGE, top);
        const rows = await above(top - n, n);
        const was = box.scrollHeight;
        const y = box.scrollTop;
        list.prepend(...rows);
        box.scrollTop = y + box.scrollHeight - was;       // what you were reading stays put
        top -= n;
      } else if (below && box.scrollHeight - box.scrollTop - box.clientHeight < near) {
        if (!await below()) below = null;
      }
    } catch (e) {
      console.error(e);                                   // tried again at the next scroll
    }
    busy = false;
  };
  box.addEventListener("scroll", look, { passive: true });
  look();
}

/** A line of quiet words where a board would be. */
function quiet(text) {
  const p = document.createElement("p");
  p.className = "board-empty";
  p.textContent = text;
  return p;
}

/**
 * One line of a board: place, the player (icon, name, date), and the score.
 * `me`: it is yours, whatever its date says; `guest`: and you have no account.
 */
export function boardRow(r, { fresh = null, own = null, solo = false, me = false, guest = false } = {}) {
  const row = document.createElement("div");
  const mine = me || (fresh && r.played_at && Math.abs(Date.parse(r.played_at) - Date.parse(fresh)) < 2000
    // Everybody at a table is written at the same moment: `own` says which of them is you.
    && (!own?.name || (r.name === own.name && Number(r.score) === own.score)));
  row.className = "board-row" + (solo ? " with-icon" : "") + (mine ? " fresh" : "") + (Number(r.place) === 1 ? " first" : "");
  const cell = (parent, cls, text) => {
    const c = document.createElement("span");
    c.className = cls;
    c.textContent = text;
    parent.append(c);
    return c;
  };
  cell(row, "board-rank", r.place == null ? "" : String(r.place));
  // No icon chosen: its room is left empty, so the names still line up.
  if (solo) row.insertAdjacentHTML("beforeend", iconSvg(r.icon ?? null, "board-icon"));
  const who = cell(row, "board-who", "");
  const name = cell(who, "board-name", r.name);
  // A player with an account: tap them for their profile. Yourself, as a
  // guest: the way to be on the board at all.
  const open = guest ? askToSave : solo && r.username_key ? () => showPlayer(r.username_key, r.name) : null;
  if (open) {
    row.classList.add("board-link");
    name.setAttribute?.("role", "button");
    name.tabIndex = 0;
    row.addEventListener("click", open);
    name.addEventListener?.("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  }
  if (r.played_at) {
    cell(who, "board-date", fmtDate(r.played_at));
  }
  cell(row, "board-score", scoreText(r.score));
  return row;
}

/** A score as the leaderboard writes it: millions always to two places, £1.90m. */
export function scoreText(n) {
  const v = Number(n) || 0;
  return Math.abs(v) < 1_000_000 ? money(v) : `${v < 0 ? "-" : ""}£${(Math.abs(v) / 1_000_000).toFixed(2)}m`;
}

/* ---------------- a player, from the board ---------------- */

/** A guest's own line, tapped: nothing to show yet, but it can be kept. */
function askToSave() {
  const pop = popup("Save your result");
  if (!pop) return;
  pop.body.innerHTML = '<h2 class="smallcaps player-name">Guest</h2><p class="board-empty">Sign up to save your result.</p>'
    + '<button class="btn btn-go" type="button">Sign up</button>';
  pop.body.querySelector?.(".btn")?.addEventListener("click", () => { location.href = "index.html#signup"; });
}

/**
 * Somebody tapped on the board: a small card with their icon, their best
 * score, how many games they have played, how many of the generals they have
 * met, and the day they joined.
 */
export async function showPlayer(usernameKey, shownName = "") {
  const pop = popup(shownName);
  if (!pop) return;
  const { body } = pop;
  body.append(quiet("Fetching…"));
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.from("dani_public_profiles").select("*").eq("username_key", usernameKey).maybeSingle();
    if (error || !data) throw error ?? new Error("no profile");
    body.innerHTML = data.icon ? iconSvg(data.icon, "player-icon") : "";
    const h = document.createElement("h2");
    h.className = "smallcaps player-name";
    h.textContent = data.username;
    body.append(h, facts([
      ["Highest score", scoreText(Number(data.best) || 0).toUpperCase()],
      ["Games played", String(data.games ?? 0)],
      // A database without this yet says nothing about it.
      ...(data.met == null ? [] : [["Generals met", `${data.met} of ${GENERALS.length}`]]),
      ["Joined", fmtDate(data.joined)],
    ]));
    await listScores(body, usernameKey, 8, "8 best scores");
  } catch (e) {
    console.error(e);
    body.innerHTML = "";
    body.append(quiet(`Couldn’t fetch ${shownName || "that player"} just now.`));
  }
}

/** Somebody's best scores, under `title`, best first. Nothing at all if they can't be had. */
async function listScores(host, usernameKey, count, title) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_player_best", { p_username_key: usernameKey, p_count: count });
  if (error) { console.error(error); return false; }
  if (!data?.length) return true;
  const h = document.createElement("h3");
  h.className = "smallcaps player-sub";
  h.textContent = title;
  const list = document.createElement("ol");
  list.className = "player-scores";
  for (const r of data) {
    const li = document.createElement("li");
    for (const [cls, text] of [["ps-rank", String(r.place)], ["ps-date", fmtDate(r.played_at)], ["ps-score", scoreText(Number(r.score))]]) {
      const c = document.createElement("span");
      c.className = cls;
      c.textContent = text;
      li.append(c);
    }
    list.append(li);
  }
  host.append(h, list);
  return true;
}

/** Your own highest score, tapped on your profile: every score you have made, best first. */
export async function showMyScores(usernameKey) {
  const pop = popup("Your scores");
  if (!pop) return;
  const wait = quiet("Fetching…");
  pop.body.append(wait);
  let ok = false;
  try { ok = await listScores(pop.body, usernameKey, 500, "Your scores"); } catch (e) { console.error(e); }
  if (!ok) wait.textContent = "Couldn’t fetch your scores just now.";
  else if (pop.body.children.length > 1) wait.remove();
  else wait.textContent = "No scores yet.";
}

/* ---------------- your place, at the end of a game ---------------- */

/**
 * The end of a game, in brief. On your own: your line of this month's board
 * and nobody else's. With friends (`table`, the game's scores): everybody who
 * was at the table, in the order they came. `name` is yours, or "Guest"; `at`,
 * when your line was written, if it was.
 */
export async function fillShort(host, { name, score, at = null, icon = null, table = null, guest = false }) {
  if (!host) return;
  const ask = {};
  asks.set(host, ask);
  host.innerHTML = "";
  const list = document.createElement("div");
  list.className = "board-list";
  if (table) {
    const best = [...table].sort((a, b) => b.total - a.total);
    for (const sc of best) {
      const place = 1 + best.filter((x) => x.total > sc.total).length;
      list.append(boardRow({ place, name: sc.name, score: sc.total }, { me: sc.name === name }));
    }
    host.append(list);
    return;
  }
  host.append(quiet("Finding your place…"));
  let mine = null;
  let lost = false;
  try {
    mine = await standing(score, at, monthStart());
  } catch (e) {
    console.error(e);
    lost = true;
  }
  if (asks.get(host) !== ask) return;                // gone on to the full board
  host.innerHTML = "";
  list.append(boardRow({ place: mine?.place, name, icon, score }, { solo: true, me: true, guest }));
  host.append(list);
  if (lost) host.append(quiet("Couldn’t reach the leaderboard just now."));
  else if (at && mine && !mine.kept) host.append(quiet("Your best scores this month are higher, so this one isn’t on the board."));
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
