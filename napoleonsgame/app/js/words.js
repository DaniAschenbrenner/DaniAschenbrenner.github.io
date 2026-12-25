/**
 * The odd word from Napoleon before a game, and what is said after one.
 *
 * One thing at most before any game, and most games nothing: that the table
 * has a band, once; that somebody at the table remembers your last game; or
 * something about a general you have yet to meet, never saying plainly what
 * brings them (Dani: "don't make it obvious"). Pure, but for the one flag.
 */
import { GENERALS, byId, iconChoices, levelOf } from "./generals.js?v=a8bbc89";

/** Said now and then of somebody who hasn't come to the table yet. */
export const HINTS = {
  washington: "I know a general who never once spent a coin he did not have. He would enjoy watching a game played like that.",
  joan: "Some people only show their courage once they owe money.",
  boudica: "There is a queen who is not impressed by one rival beaten. She asks how many.",
  tomyris: "The best names of the month are read out much further away than you would think.",
  peter: "Anybody can win once. It is winning again, and again, that they talk about in Saint Petersburg.",
  pingyang: "Somebody is counting your victories. She is in no hurry.",
  artemisia: "A win is a win. But a rich one is heard of across the sea.",
  hannibal: "The finest trade I ever saw was something worthless for something priceless. One man would cross mountains to see it done.",
  alexander: "Most players are content with two or three pieces. I knew a young man who never was.",
  zenobia: "I once saw a player lose almost everything, and still leave the table first. They speak of it in the desert.",
  genghis: "Out on the steppe, somebody is waiting until you have mastered all the others.",
  napoleon: "I always look to see whose name is at the top when a month ends.",
};

const MUSIC = "This table has a band, should you want one. Touch the note at the top.";

/** Something to say before this game, or null. `last`: [{ id, beat }], from the game before. */
export function beforeGame({ stats, table, musicOn, musicTold, rng = Math.random }) {
  if (!musicTold && !musicOn && stats.games >= 1) return { what: "music", line: MUSIC };
  const roll = rng();
  if (roll < 0.22) {
    const known = (stats.last ?? []).filter((x) => table.includes(x.id) && byId.has(x.id));
    if (!known.length) return null;
    const x = known[Math.floor(rng() * known.length)];
    const name = byId.get(x.id).name;
    return { what: "remembers", line: x.beat
      ? `${name} has not forgotten your last game, and would like another chance at you.`
      : `${name} finished above you last time, and is looking forward to doing it again.` };
  }
  if (roll < 0.36 && stats.games >= 3) {
    // Somebody among the next few up, not always the very next.
    const next = [...GENERALS].reverse().filter((g) => HINTS[g.id] && !stats.unlocked.includes(g.id)
      && (g.id !== "genghis" || stats.unlocked.length >= 12)).slice(0, 4);
    if (next.length) return { what: "hint", line: HINTS[next[Math.floor(rng() * next.length)].id] };
  }
  return null;
}

/**
 * What a finished game deserves a word about: `best`, a new highest score;
 * `noticed`, a general earned; and `icon`, a general you are now ahead of who
 * is stronger than the one you wear, asked about once each.
 */
export function afterGame({ before, after, game, fresh, icon }) {
  const had = new Set(iconChoices(before));
  const asked = after.flags.iconAsked ?? [];
  const wears = icon && byId.has(icon) ? levelOf(icon) : -1;
  const now = iconChoices(after).filter((id) => !had.has(id) && !asked.includes(id) && levelOf(id) > wears);
  return {
    best: before.games > 0 && game.score > (before.best ?? 0),
    noticed: fresh.length > 0,
    icon: now[0] ?? null,                    // strongest first, as GENERALS is
  };
}
