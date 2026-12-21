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
 * however many and however hard, on one board, one line per player with
 * their best. Each game is still written under its own code, so the boards
 * could be pulled apart again without losing anything.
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
export const SOLO_CODES = ["BOTS", "BOT2", "BOT4", "HARD2", "HARD3", "HARD4"];

const SHOWN = 10;

/* ---------------- keeping them ---------------- */

/** Put a finished game's scores on a board. Returns when it was played. */
export async function saveScores(code, scores) {
  const when = new Date().toISOString();
  const rows = scores.map((sc) => ({ room_code: code, name: sc.name, score: sc.total, played_at: when }));
  if (!rows.length) return when;
  const sb = await getSupabase();
  const { error } = await sb.from(T_SCORES).insert(rows);
  if (error) throw new Error(error.message);
  return when;
}

/** The best scores made under this code, highest first: ever, or `since` a time. */
export async function loadBoard(code, { since = null } = {}) {
  if (code === SOLO) return loadSoloBoard({ since });
  const sb = await getSupabase();
  let q = sb
    .from(T_SCORES)
    .select("name, score, played_at")
    .eq("room_code", code);
  if (since) q = q.gte("played_at", since);
  const { data, error } = await q
    .order("score", { ascending: false })
    .order("played_at", { ascending: true })
    .limit(SHOWN);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * Everybody's best against the computer, highest first: one line a player,
 * however many games they have played. Names are told apart without minding
 * capitals or spaces, as the names on the board are kept (see lobby.js).
 */
async function loadSoloBoard({ since = null } = {}) {
  const sb = await getSupabase();
  let q = sb
    .from(T_SCORES)
    .select("name, score, played_at")
    .in("room_code", SOLO_CODES);
  if (since) q = q.gte("played_at", since);
  const { data, error } = await q
    .order("score", { ascending: false })
    .order("played_at", { ascending: true })
    .limit(400);
  if (error) throw new Error(error.message);
  const seen = new Set();
  const out = [];
  for (const r of data ?? []) {
    const key = String(r.name ?? "").trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length >= SHOWN) break;
  }
  return out;
}

/* ---------------- showing them ---------------- */

const fmtDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

/** Which games the boards show: "month" (this one) or "all". One choice for every board on the page. */
let period = "month";

/** The first moment of this month, by this phone's clock. */
const monthStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
};

/** The latest ask for each host, so an answer that comes back late is dropped. */
const asks = new WeakMap();

/**
 * Fetch a board and draw it into `host`, with its This month · All time
 * switch. Lines from the game just played (`fresh`, their played_at) are
 * picked out. Never throws: a board that can't be fetched says so. A `code`
 * of null empties the host, and drops anything still on its way to it.
 */
export async function fillBoard(host, code, { fresh = null, only = null } = {}) {
  if (!host) return;
  const ask = {};
  asks.set(host, ask);
  if (!code) { host.innerHTML = ""; return; }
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
  drawBoard(host, rows, {
    code, fresh, period: shown, bare: Boolean(only),
    onPeriod: (p) => { period = p; fillBoard(host, code, { fresh }); },
  });
}

/** Draw `rows` (null: they couldn't be fetched) into `host`. */
function drawBoard(host, rows, { code, fresh, period: shown, onPeriod, bare = false }) {
  host.innerHTML = "";
  const bots = botsIn(code);
  const solo = code === SOLO;
  if (!bare) {
    const h = document.createElement("h3");
    h.textContent = solo ? "Against the computer"
      : bots ? `Against ${bots} ${isHard(code) ? "hard " : ""}computer players` : `With friends · room ${code}`;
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

  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "board-empty";
    p.textContent = shown === "month" ? "No games this month yet."
      : solo ? "No games yet." : bots ? `No games against ${bots} yet.` : "No games finished under this code yet.";
    host.append(p);
    return;
  }

  // Three columns: where they came, who (with when, small, under the name),
  // and what they made, on the right where the eye runs down the scores.
  rows.forEach((r, i) => {
    const row = document.createElement("div");
    const mine = fresh && Math.abs(Date.parse(r.played_at) - Date.parse(fresh)) < 2000;
    row.className = "board-row" + (mine ? " fresh" : "") + (i < 3 ? " podium" : "");
    const cell = (parent, cls, text) => {
      const c = document.createElement("span");
      c.className = cls;
      c.textContent = text;
      parent.append(c);
      return c;
    };
    cell(row, "board-rank", String(i + 1));
    const who = cell(row, "board-who", "");
    cell(who, "board-name", r.name);
    cell(who, "board-date", fmtDate(r.played_at));
    cell(row, "board-score", money(r.score));
    host.append(row);
  });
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
