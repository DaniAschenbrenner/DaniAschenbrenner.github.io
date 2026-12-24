/**
 * The sixteen generals who play against you on your own.
 *
 * Ranked roughly by how much they won in life, Napoleon first and Yi last.
 * The bottom four sit down at anybody's first game; every other one comes to
 * the table only once you have done something that general respects -- and
 * what that is stays a secret until the day they turn up, when Napoleon
 * introduces them and says why they came.
 *
 * Each has an icon (their head, a black silhouette side on, on a white disc:
 * heads.js) and two traits
 * that shape how they play (general-agent.js): how far they will risk going
 * into debt, and how much they bluff. Their strength is their rank.
 *
 * Nothing here touches the screen or the database: profile.js keeps the
 * record, and asks this file what it has earned.
 */

import { badge } from "./heads.js";

/* ---------------- who they are ---------------- */

/**
 * Highest first. `risk` and `bluff` run 0 to 1 (0.5 is middling). `why` is
 * Napoleon's introduction, a few bubbles; `earn` is what brings them to the
 * table, given the profile after a game and that game (see `earned`).
 */
export const GENERALS = [
  {
    id: "napoleon", name: "Napoleon", risk: 0.6, bluff: 0.7,
    why: [
      "Enough. I have watched this table from the corner for long enough.",
      "You finished a whole month at the top of the leaderboard. You have become far too good to be left to the others.",
      "So at last it is my turn. Pull up a chair for the Emperor.",
      "Bonne chance, mon ami. You will need every bit of it.",
    ],
  },
  {
    id: "genghis", name: "Genghis", risk: 0.7, bluff: 0.5,
    why: [
      "Genghis Khan has ridden to the table.",
      "You have the better of every general who sits below him. He is ruthless, and he has decided you are worth conquering.",
    ],
  },
  {
    id: "alexander", name: "Alexander", risk: 0.65, bluff: 0.45,
    why: [
      "Alexander of Macedon asks for a seat.",
      "You held five pieces at once, and won with them. He wanted the whole world, and he sees the same ambition in you.",
    ],
  },
  {
    id: "subutai", name: "Subutai", risk: 0.4, bluff: 0.35,
    why: [
      "Subutai, the most methodical mind of the Mongol armies, joins us.",
      "Ten victories in a row, and not one of them by chance. Method recognises method.",
    ],
  },
  {
    id: "julius", name: "Julius", risk: 0.5, bluff: 0.55,
    why: [
      "Gaius Julius Caesar has arrived.",
      "Three victories of two million or more. He built an empire on wealth, and he has come to see who else knows how.",
    ],
  },
  {
    id: "nzinga", name: "Nzinga", risk: 0.45, bluff: 0.75,
    why: [
      "Queen Nzinga of Ndongo takes a seat.",
      "You traded a Fake for a piece worth a million. She, of all people, admires a negotiation done well.",
    ],
  },
  {
    id: "hannibal", name: "Hannibal", risk: 0.7, bluff: 0.6,
    why: [
      "Hannibal Barca has crossed the mountains to reach this table.",
      "You have beaten Scipio ten times. Whoever can humble his old enemy has earned his attention.",
    ],
  },
  {
    id: "scipio", name: "Scipio", risk: 0.5, bluff: 0.4,
    why: [
      "Scipio Africanus joins the table.",
      "Twenty-five victories. He never cared for anything less than winning, and he believes you understand that.",
    ],
  },
  {
    id: "khalid", name: "Khalid", risk: 0.95, bluff: 0.5,
    why: [
      "Khalid ibn al-Walid, the Sword of God, wishes to play.",
      "You went three quarters of a million into debt, and still came out on top. One who takes risks knows another when he sees one.",
    ],
  },
  {
    id: "artemisia", name: "Artemisia", risk: 0.55, bluff: 0.45,
    why: [
      "Artemisia, Queen of Caria, has come to the table.",
      "A fortune of more than one and a half million caught her eye. She has always followed the wealth.",
    ],
  },
  {
    id: "joan", name: "Joan", risk: 0.6, bluff: 0.25,
    why: [
      "Joan of Arc asks for a seat.",
      "She saw you fall into debt and fight your way out of it to win. Determination is the one thing she cannot ignore.",
    ],
  },
  {
    id: "wellington", name: "Wellington", risk: 0.1, bluff: 0.2,
    why: [
      "The Duke of Wellington approaches the table.",
      "You won without spending a penny you did not have. A conservative man respects nothing more.",
      "He will play as he fought: patiently, and never beyond his means.",
    ],
  },
  { id: "gustavus", name: "Gustavus", risk: 0.5, bluff: 0.35, why: [] },
  { id: "zenobia", name: "Zenobia", risk: 0.55, bluff: 0.5, why: [] },
  { id: "boudica", name: "Boudica", risk: 0.75, bluff: 0.3, why: [] },
  { id: "yi", name: "Yi", risk: 0.3, bluff: 0.2, why: [] },
];

export const byId = new Map(GENERALS.map((g) => [g.id, g]));
export const byName = new Map(GENERALS.map((g) => [g.name.toLowerCase(), g]));

/** Strength, 0 (Yi) to 15 (Napoleon). */
export const levelOf = (id) => GENERALS.length - 1 - GENERALS.findIndex((g) => g.id === id);

/** Who sits down at anybody's first game: the bottom four. */
export const STARTERS = ["gustavus", "zenobia", "boudica", "yi"];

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
 * The icon a player shows: the one they chose (kept even if they have since
 * fallen behind that general), or else one of the generals they are ahead of,
 * the same one every time for the same player, or none (an empty circle).
 */
export function iconFor(stats, chosen, seed = "") {
  if (chosen && byId.has(chosen)) return chosen;
  const can = iconChoices(stats);
  if (!can.length) return null;
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return can[h % can.length];
}

/* ---------------- what brings them to the table ---------------- */

/**
 * What each general needs, as a test of the profile after a game (`stats`,
 * with this game already counted) and the game itself (`game`: won, score,
 * lowest money, most pieces held at once, a Fake traded for the £1m...).
 * Napoleon is not here: his is the month's leaderboard, which only the
 * server can say (profile.js asks at the start of a game).
 */
const EARN = {
  wellington: (_s, g) => g.won && g.lowest >= 0,
  joan: (_s, g) => g.won && g.lowest < 0,
  artemisia: (_s, g) => g.won && g.score > 1_500_000,
  khalid: (_s, g) => g.won && g.lowest <= -750_000,
  scipio: (s) => (s.wins ?? 0) >= 25,
  hannibal: (s) => (s.records?.scipio?.beat ?? 0) >= 10,
  nzinga: (_s, g) => g.fakeForMillion,
  julius: (s) => (s.bigWins ?? 0) >= 3,
  subutai: (s) => (s.bestStreak ?? 0) >= 10,
  alexander: (_s, g) => g.won && g.mostPieces >= 5,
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
 * A general's icon as an SVG string: their head, side on, on a white disc
 * (heads.js). `id` null (nobody chosen, nobody beaten) is the empty circle
 * Dani asked for.
 */
export function iconSvg(id, cls = "gen-icon") {
  if (id && byId.has(id)) return badge(id, cls, byId.get(id).name);
  return `<svg class="${cls} gen-none" viewBox="0 0 28 28" aria-hidden="true">`
    + `<circle cx="14" cy="14" r="12.5" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.6"/></svg>`;
}
