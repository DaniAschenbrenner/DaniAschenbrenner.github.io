/**
 * A game on your own, kept as it is played, so a page that goes away in the
 * middle -- a phone short of memory closes it and loads it again -- comes
 * back to the same moment rather than to a new game.
 *
 * What is kept is small: the number the game was shuffled from, who is at the
 * table, and every answer you have given. The engine and the generals do the
 * same thing every time from the same start, so playing those answers through
 * again, with nothing shown and nobody pausing to think, arrives at the same
 * table. Nothing can be won by it: the cards still to come are the same.
 */

import { byId } from "./generals.js?v=a8bbc89";

const KEY = "dani_solo_game";
const LASTS = 6 * 3600_000;
// Up by one whenever the generals or the rules play differently: the same answers
// would no longer lead to the same table. A finished game is only shown, so any will do.
const VERSION = 3;

/** What is kept, if it is this player's, not an old one, and makes sense. */
function read(userId) {
  try {
    const g = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return (g?.v === VERSION || g?.over) && g.userId === (userId ?? null) && Date.now() - g.at < LASTS
      && Number.isFinite(g.seed) && Array.isArray(g.table) && g.table.every((id) => byId.has(id)) ? g : null;
  } catch {
    return null;
  }
}

/** The game to go on with, if there is one. */
export function kept(userId) {
  const g = read(userId);
  return g && !g.over && Array.isArray(g.answers) && g.answers.length > 0 ? g : null;
}

/** A game that was played to the end and whose ending is still to be seen, or saved. */
export function ended(userId) {
  const g = read(userId);
  return g?.over?.view && g.over.scores?.length ? g : null;
}

export function forget() {
  try { localStorage.removeItem(KEY); } catch { /* private window */ }
}

/** What the table looks like, in one line: a replay that ends anywhere else is not the same game. */
export const markOf = (s) => JSON.stringify([s.log.length, s.log.at(-1) ?? "", s.players.map((p) => p.money), s.pieces.map((p) => p.ownerId)]);

/** Kept from here on. `answered` for every answer of yours, `moved` for everything that happens. */
export function keeper(start, answers = []) {
  const game = { v: VERSION, ...start, answers: [...answers], steps: 0, mark: "" };
  let off = false;
  const save = () => {
    if (off) return;
    try { localStorage.setItem(KEY, JSON.stringify({ ...game, at: Date.now() })); } catch { off = true; }
  };
  return {
    answered(value) { game.answers.push(value ?? null); save(); },
    // Marked at the first sight of each new line, the one moment a replay is sure to see too.
    moved(s, said, live = true) {
      if (s.log.length > game.steps) { game.steps = s.log.length; game.mark = markOf(s); }
      game.said = said;
      if (live) save();
    },
    /** Over: how it ended is kept instead, and what has been saved of it, until you go on from there. */
    over(result) {
      off = true;
      const put = () => {
        try { localStorage.setItem(KEY, JSON.stringify({ v: VERSION, ...start, over: result, at: Date.now() })); } catch { /* private window */ }
      };
      put();
      return (change) => {
        Object.assign(result, change);
        // Gone on to another game since: that one's place is not taken.
        if (read(start.userId)?.over && read(start.userId).seed === start.seed) put();
      };
    },
    stop() { off = true; forget(); },
  };
}

/** Thrown when what was kept does not play through to where it was: a new game is dealt instead. */
export class CannotResume extends Error {}
