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
export async function fillBoard(host, code, { fresh = null } = {}) {
  if (!host) return;
  const ask = {};
  asks.set(host, ask);
  if (!code) { host.innerHTML = ""; return; }
  const shown = period;
  let rows = null;
  try {
    rows = await loadBoard(code, { since: shown === "month" ? monthStart() : null });
  } catch (e) {
    console.error(e);
  }
  if (asks.get(host) !== ask) return;
  drawBoard(host, rows, {
    code, fresh, period: shown,
    onPeriod: (p) => { period = p; fillBoard(host, code, { fresh }); },
  });
}

/** Draw `rows` (null: they couldn't be fetched) into `host`. */
function drawBoard(host, rows, { code, fresh, period: shown, onPeriod }) {
  host.innerHTML = "";
  const h = document.createElement("h3");
  const bots = botsIn(code);
  h.textContent = bots ? `Against ${bots} ${isHard(code) ? "hard " : ""}computer players` : `With friends · room ${code}`;
  host.append(h);

  if (!rows) {
    const p = document.createElement("p");
    p.className = "board-empty";
    p.textContent = "Couldn’t reach the leaderboard just now.";
    host.append(p);
    return;
  }

  // This month · All time: two words to tap, the one showing lit.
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

  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "board-empty";
    p.textContent = shown === "month" ? "No games this month yet."
      : bots ? `No games against ${bots} yet.` : "No games finished under this code yet.";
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
