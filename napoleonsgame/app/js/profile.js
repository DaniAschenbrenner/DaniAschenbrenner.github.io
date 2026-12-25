/**
 * A player's record against the computer, and what it earns them.
 *
 * One JSON document per account (dani_profiles.stats, kept by account.js):
 *
 *   games, wins, best         every game played to the end, or left late
 *   streak, bestStreak        first places in a row
 *   bigWins                   first places with £2,000,000 or more
 *   records[general]          { played, beat }: games together, and how many
 *                             of them you finished above that general
 *   unlocked, introduced      who has come to your table, and who Napoleon has
 *                             introduced (the rest are introduced next game)
 *   reads[general]            { risk, bluff }: your own read on how they play
 *   last                      [{ id, beat }]: the generals at your last game, for one to remember it
 *   flags                     the review prompts, asked once each
 *
 * A guest has a blank record every game, and keeps nothing but their reads.
 * Pure functions here; nothing touches the screen or the database.
 */

import { STARTERS, byId, earned } from "./generals.js?v=6e16a2a";

/**
 * Which list of generals a record was made with. In Dani's second (25 December
 * 2026) eight are new, and Zenobia and Boudica, who used to be at everybody's
 * first game, have to be earned.
 */
const ROSTER = 2;

export function blankStats() {
  return {
    games: 0, wins: 0, best: 0, streak: 0, bestStreak: 0, bigWins: 0,
    records: {}, unlocked: [...STARTERS], introduced: [], reads: {}, flags: {}, roster: ROSTER,
  };
}

/** A stored record, with anything missing filled in (old records, new fields). */
export function normal(stats) {
  const b = blankStats();
  const s = { ...b, ...(stats && typeof stats === "object" ? stats : {}) };
  for (const k of ["records", "reads", "flags"]) s[k] = { ...(s[k] ?? {}) };
  // Whoever was earned before stays; the rest of that list is let go, though
  // the games against them are kept in the record.
  const stays = (id) => byId.has(id) && (stats?.roster === ROSTER || !stats || !["zenobia", "boudica"].includes(id));
  s.unlocked = [...new Set([...(s.unlocked ?? []), ...STARTERS])].filter(stays);
  s.introduced = (s.introduced ?? []).filter(stays);
  s.roster = ROSTER;
  return s;
}

/**
 * Count one game. `game`:
 *   score        your total
 *   won          first place (a tie for first counts)
 *   lowest       the least money you had at any point (below 0: in debt)
 *   mostPieces   the most pieces you held at once
 *   fakeForMillion  you traded away a Fake for the £1,000,000 piece
 *   opponents    [{ id, score }] the generals at the table
 *   abandoned    left late: counted as a loss against everybody there
 * Returns the new record and the generals it has newly earned.
 */
export function countGame(stats, game) {
  const s = normal(structuredClone(stats ?? {}));
  const left = Boolean(game.abandoned);
  const won = !left && Boolean(game.won);
  s.games += 1;
  if (!left) s.best = Math.max(s.best, game.score ?? 0);
  if (won) {
    s.wins += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    if ((game.score ?? 0) >= 2_000_000) s.bigWins += 1;
  } else {
    s.streak = 0;
  }
  for (const o of game.opponents ?? []) {
    const r = s.records[o.id] ?? { played: 0, beat: 0 };
    r.played += 1;
    if (!left && (game.score ?? 0) > (o.score ?? 0)) r.beat += 1;
    s.records[o.id] = r;
  }
  s.last = (game.opponents ?? []).map((o) => ({ id: o.id, beat: !left && (game.score ?? 0) > (o.score ?? 0) }));
  const fresh = left ? [] : earned(s, { ...game, won });
  s.unlocked.push(...fresh);
  return { stats: s, fresh };
}

/** Generals who have come to the table but haven't yet been introduced. */
export const toIntroduce = (stats) =>
  (stats?.unlocked ?? []).filter((id) => !STARTERS.includes(id) && !(stats?.introduced ?? []).includes(id));

/* ---------------- your read on each general ---------------- */

const GUEST_READS = "dani_guest_reads";

/** A guest's reads, kept on this device (a signed-in player's are in their record). */
export function guestReads() {
  try { return JSON.parse(localStorage.getItem(GUEST_READS) ?? "{}") ?? {}; } catch { return {}; }
}

export function keepGuestReads(reads) {
  try { localStorage.setItem(GUEST_READS, JSON.stringify(reads ?? {})); } catch { /* private window */ }
}
