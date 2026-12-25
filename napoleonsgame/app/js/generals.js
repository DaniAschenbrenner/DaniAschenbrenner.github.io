/**
 * The sixteen generals who play against you on your own.
 *
 * Ranked roughly by how much they won in life, Napoleon first and Montezuma last.
 * The bottom four sit down at anybody's first game; every other one comes to
 * the table only once you have done something that general respects -- and
 * what that is stays a secret until the day they turn up, when Napoleon
 * introduces them and says why they came.
 *
 * Each has an icon (their head, side on, in plain white: heads.js) and two
 * traits that shape how they play (general-agent.js): how far they will risk going
 * into debt, and how much they bluff. Their strength is their rank.
 *
 * Nothing here touches the screen or the database: profile.js keeps the
 * record, and asks this file what it has earned.
 */

import { head } from "./heads.js";

/* ---------------- who they are ---------------- */

/**
 * Highest first. `risk` and `bluff` are Dani's marks out of five. `why` is
 * Napoleon's introduction, a few bubbles; `earn` is what brings them to the
 * table, given the profile after a game and that game (see `earned`).
 */
export const GENERALS = [
  {
    id: "napoleon", name: "Napoleon", risk: 4 / 5, bluff: 4 / 5,
    why: [
      "Enough. I have watched this table from the corner for long enough.",
      "You finished a whole month at the top of the leaderboard. You have become far too good to be left to the others.",
      "So at last it is my turn. Pull up a chair for the Emperor.",
      "Bonne chance, mon ami. You will need every bit of it.",
    ],
  },
  {
    id: "genghis", name: "Genghis", risk: 4 / 5, bluff: 5 / 5,
    why: [
      "Genghis Khan has ridden to the table.",
      "You have the better of every general who sits below him. He is ruthless, and he has decided you are worth conquering.",
    ],
  },
  {
    id: "zenobia", name: "Zenobia", risk: 3 / 5, bluff: 4 / 5,
    why: [
      "Zenobia, Queen of Palmyra, takes a seat.",
      "You were a million in debt, and you still came first. She once saw an empire where others saw only sand, and she knows a visionary when she meets one.",
    ],
  },
  {
    id: "alexander", name: "Alexander", risk: 5 / 5, bluff: 3 / 5,
    why: [
      "Alexander of Macedon asks for a seat.",
      "You held five pieces at once, and won with them. He wanted the whole world, and he sees the same ambition in you.",
    ],
  },
  {
    id: "hannibal", name: "Hannibal", risk: 5 / 5, bluff: 4 / 5,
    why: [
      "Hannibal Barca has crossed the mountains to reach this table.",
      "You traded a Fake for a piece worth a million. He won his greatest battles by cunning, and he admires yours.",
    ],
  },
  {
    id: "artemisia", name: "Artemisia", risk: 3 / 5, bluff: 3 / 5,
    why: [
      "Artemisia, Queen of Caria, has come to the table.",
      "Three victories of two million or more. She has always known how a fortune is built, and she has come to see how you build yours.",
    ],
  },
  {
    id: "pingyang", name: "Pingyang", risk: 3 / 5, bluff: 3 / 5,
    why: [
      "Princess Pingyang joins the table.",
      "Twenty-five victories. She raised an army of her own and never turned back, and she respects determination above all.",
    ],
  },
  {
    id: "peter", name: "Peter", risk: 4 / 5, bluff: 2 / 5,
    why: [
      "Peter the Great has arrived.",
      "Ten victories in a row. He is used to winning, and he would like to see how long you can keep it up.",
    ],
  },
  {
    id: "tomyris", name: "Tomyris", risk: 3 / 5, bluff: 4 / 5,
    why: [
      "Tomyris, Queen of the Massagetae, asks for a seat.",
      "Your name stands among the ten best of the month. She held her ground against the greatest king of her age, and she means to hold it against you.",
    ],
  },
  {
    id: "boudica", name: "Boudica", risk: 5 / 5, bluff: 2 / 5,
    why: [
      "Boudica, Queen of the Iceni, has come to the table.",
      "You have the better of six different generals. She never bowed to anyone either.",
    ],
  },
  {
    id: "joan", name: "Joan", risk: 4 / 5, bluff: 1 / 5,
    why: [
      "Joan of Arc asks for a seat.",
      "She saw you fall into debt and fight your way out of it to win. She knows what that courage costs.",
    ],
  },
  {
    id: "washington", name: "Washington", risk: 1 / 5, bluff: 2 / 5,
    why: [
      "General Washington approaches the table.",
      "You won without spending a penny you did not have. A careful man respects nothing more.",
      "He will play as he fought: patiently, and never beyond his means.",
    ],
  },
  { id: "cid", name: "El Cid", risk: 4 / 5, bluff: 3 / 5, why: [] },
  { id: "amina", name: "Amina", risk: 4 / 5, bluff: 2 / 5, why: [] },
  { id: "teuta", name: "Teuta", risk: 3 / 5, bluff: 4 / 5, why: [] },
  { id: "montezuma", name: "Montezuma", risk: 2 / 5, bluff: 2 / 5, why: [] },
];

export const byId = new Map(GENERALS.map((g) => [g.id, g]));
export const byName = new Map(GENERALS.map((g) => [g.name.toLowerCase(), g]));

/** Strength, 0 (Montezuma) to 15 (Napoleon). */
export const levelOf = (id) => GENERALS.length - 1 - GENERALS.findIndex((g) => g.id === id);

/** Who sits down at anybody's first game: the bottom four. */
export const STARTERS = ["cid", "amina", "teuta", "montezuma"];

/* ---------------- a record against them ---------------- */

/** How often you have finished above `id`, from 0 to 1, or null if never met. */
export function rate(stats, id) {
  const r = stats?.records?.[id];
  return r?.played ? r.beat / r.played : null;
}

/** "Over 50%": finished above them in more than half your games together. */
export const ahead = (stats, id) => (rate(stats, id) ?? 0) > 0.5;

/** Generals whose icon you may choose: those you are ahead of right now. */
export const iconChoices = (stats) => GENERALS.filter((g) => ahead(stats, g.id)).map((g) => g.id);

/**
 * The icon a player shows: the one they chose, and nothing until they have.
 * It stays theirs even if they have since fallen behind that general.
 */
export const iconFor = (chosen) => (chosen && byId.has(chosen) ? chosen : null);

/** How many generals somebody has sat down and played against. */
export const metCount = (stats) => GENERALS.filter((g) => stats?.records?.[g.id]?.played > 0).length;

/* ---------------- what brings them to the table ---------------- */

/**
 * What each general needs, as a test of the profile after a game (`stats`,
 * with this game already counted) and the game itself (`game`: won, score,
 * lowest money, most pieces held at once, a Fake traded for the £1m...).
 * Napoleon and Tomyris are not here: theirs is the month's leaderboard, which
 * only the server can say: game.js asks at the start of a game.
 */
const EARN = {
  washington: (_s, g) => g.won && g.lowest >= 0,
  joan: (_s, g) => g.won && g.lowest < 0,
  boudica: (s) => GENERALS.filter((x) => ahead(s, x.id)).length >= 6,
  peter: (s) => (s.bestStreak ?? 0) >= 10,
  pingyang: (s) => (s.wins ?? 0) >= 25,
  artemisia: (s) => (s.bigWins ?? 0) >= 3,
  hannibal: (_s, g) => g.fakeForMillion,
  alexander: (_s, g) => g.won && g.mostPieces >= 5,
  zenobia: (_s, g) => g.won && g.lowest <= -1_000_000,
  // Ahead of every general below him -- so every one of them must have come
  // to the table first.
  genghis: (s) => GENERALS.slice(2).every((x) => (s.unlocked ?? []).includes(x.id) && ahead(s, x.id)),
};

/** The generals this game has newly earned, highest last. */
export function earned(stats, game) {
  const have = new Set(stats.unlocked ?? []);
  const out = [];
  // Lowest first, so Genghis is judged after anybody this same game brought.
  for (const g of [...GENERALS].reverse()) {
    if (have.has(g.id) || !EARN[g.id]) continue;
    if (EARN[g.id]({ ...stats, unlocked: [...have] }, game)) {
      have.add(g.id);
      out.push(g.id);
    }
  }
  return out;
}

/* ---------------- who sits down ---------------- */

/**
 * The generals at your table, `seats` of them (players − 1). A first game
 * has the very lowest. After that, a draw from everybody who has come to the
 * table, the stronger ones more likely (by rank, to the power 1.3) so you
 * mostly meet the best you have earned and now and then the gentler ones.
 * Anybody being introduced this game is always there.
 */
export function chooseTable(stats, seats, { fresh = [], rng = Math.random } = {}) {
  const unlocked = GENERALS.filter((g) => (stats?.unlocked ?? STARTERS).includes(g.id));
  const strongestFirst = (ids) => ids.sort((a, b) => levelOf(b) - levelOf(a));
  if (!(stats?.games > 0)) {
    return strongestFirst([...unlocked].reverse().slice(0, seats).map((g) => g.id));
  }
  const chosen = fresh.filter((id) => unlocked.some((g) => g.id === id)).slice(0, seats);
  const pool = unlocked.filter((g) => !chosen.includes(g.id));
  while (chosen.length < seats && pool.length) {
    const w = pool.map((g) => 1 + (levelOf(g.id) + 1) ** 1.3);
    let r = rng() * w.reduce((a, b) => a + b, 0);
    let k = 0;
    while (k < pool.length - 1 && (r -= w[k]) > 0) k++;
    chosen.push(pool.splice(k, 1)[0].id);
  }
  // Seated strongest first, so the table reads like the ranking.
  return strongestFirst(chosen);
}

/* ---------------- their heads ---------------- */

/**
 * A general's icon as an SVG string: their head in plain white (heads.js), or
 * with `line`, its outline alone. Nobody chosen: the same room, left empty.
 */
export function iconSvg(id, cls = "", { line = false } = {}) {
  if (id && byId.has(id)) return head(id, { cls: `gen-icon ${cls}`.trim(), label: byId.get(id).name, line });
  return `<span class="gen-icon gen-none${cls ? ` ${cls}` : ""}" aria-hidden="true"></span>`;
}
