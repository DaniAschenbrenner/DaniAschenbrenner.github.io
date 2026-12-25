/**
 * The generals' computer player: one way of playing, turned up or down.
 *
 * It grows out of hardAgent (agents.js) and keeps everything that does:
 * counting the value cards, a feel for other people's pieces from what was
 * laid out and what they paid, reading the bidding, minding the interest.
 * On top of that:
 *
 * - A whole memory. The engine tells it everything announced as it happens
 *   (`notice`), so nothing slips by between its own goes: every bid and pass,
 *   every piece sold back to the bank and what the bank paid for it.
 * - Card counting across the whole table (`countAll`). Eight values, none in
 *   two places: a value on the table is in nobody's pouch, and what one piece
 *   must be narrows down every other.
 * - Clues in what people do (`learn`): passing on a card that sells a piece for
 *   £400k says all of theirs are worth more; a piece swapped away was their
 *   worst; the Lock goes on their best.
 * - A read on each rival. How far above a lot's fair worth each one is
 *   prepared to bid, learnt as the game goes; what they paid for a piece,
 *   seen through that, says what they thought it was worth.
 * - The race, not just the money. It keeps a running guess at everybody's
 *   score. Behind the leader late on, it takes more risk; it will pay a
 *   little over the odds to keep a lot away from whoever is ahead; it sends
 *   the leader's best piece to a Private Auction, and steals from them.
 * - A bluff: now and then it pushes the price of a lot it doesn't want, to
 *   make whoever does want it pay.
 *
 * And it can be made worse on purpose -- noisy estimates, a memory that
 * slips, careless choices -- which is how sixteen generals of sixteen
 * strengths come out of one player (see `paramsFor`). Like every agent it
 * sees only viewFor() and the public events: all of this is what a sharp
 * player at the real table could do.
 */

import { UNIT, FAKE, VALUES, OVERDRAFT, INTEREST, MAX_BID, ACTIONS } from "./cards.js?v=6e16a2a";
import { makeRng } from "./engine.js?v=6e16a2a";

const AVERAGE_VALUE = VALUES.reduce((a, b) => a + b, 0) / VALUES.length;
const round50 = (n) => Math.floor(n / UNIT) * UNIT;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * What a player is made of. Every number is a dial the tournament
 * (test/tournament.js) tunes; BEST is what it found to score highest.
 */
export const BEST = {
  noise: 0,            // spread on every estimate of worth (0.3 = ±30%)
  forget: 0,           // chance of ignoring what it remembers, each decision
  careless: 0,         // chance of a careless card or choice
  margin: 0,           // kept back below what a lot is worth
  open: 0.37,          // an opening bid, as a share of what it would pay
  raise: 0.1,          // how much of the gap to its ceiling a raise closes
  debt: 1.4,           // how much the interest on a debt is minded (0: not at all)
  deny: 30_000,        // over the odds it will pay to keep a lot from the leader
  closer: 1,           // how much it plays for the end: ending the game when ahead, not when behind
  patience: 1,         // draws again when the next card should be better than this share of the first
  tokens: 1,           // values the Lock, the Eye and Spy by what they protect or show (0: a flat 50k)
  chase: 0.05,         // extra risk taken when behind late, as a share of worth
  bluff: 0,            // chance of pushing a lot it doesn't want
  bluffCap: 0.12,      // how far over its own worth a push may go
  readRivals: 0.6,     // how much it trusts its read on rivals' bidding
  informed: 0.6,       // how much a price paid with sight of the values counts
  count: 1,            // counts the value cards across the whole table at once (0: a piece at a time)
  clue: 1,             // reads what people do -- cards passed on, swaps, the Lock -- as clues to their pieces
  thrift: 0,           // holds money back early on, as a share of a lot's worth
  edge: 0.5,           // sends to a Private Auction what it knows and the others don't
  finish: 1,           // when ahead, how gladly it sends the bank's last piece to auction
};

/**
 * The weakest a general plays: a beginner who values what they see, forgets
 * what went before, and plays most cards that come along.
 */
export const WORST = {
  noise: 0.44, forget: 0.95, careless: 0.5, margin: 70_000, open: 0.55, raise: 0.6,
  debt: 0.4, deny: 0, closer: 0, patience: 0, tokens: 0, chase: 0, bluff: 0, bluffCap: 0, readRivals: 0, informed: 0.2,
  count: 0, clue: 0, thrift: 0, edge: 0, finish: 0,
};

/**
 * How much of the best each level has, from Montezuma (0) to Napoleon (15).
 * Set by playing them against each other, tens of thousands of games, so each
 * is a bit harder than the one below, all the way up (Dani, 25 December: the
 * bottom eight used to feel the same), with the widest step at the very top.
 * Their characters count too, so a change to anybody's risk or bluff means
 * looking at these again (test/ladder.js).
 */
const STEPS = [0, 0.031, 0.118, 0.176, 0.235, 0.326, 0.423, 0.479, 0.561, 0.655, 0.733, 0.758, 0.815, 0.863, 0.868, 1];

/**
 * A general's dials from their strength (`level`, 0 for Montezuma to 15 for
 * Napoleon) and their character: `risk` (0 cautious .. 1 reckless) and
 * `bluff` (0 honest .. 1 a bluffer), as in generals.js.
 */
export function paramsFor({ level = 15, risk = 0.5, bluff = 0.5, best = BEST } = {}) {
  const t = STEPS[Math.max(0, Math.min(15, Math.round(level)))];
  const mix = (k) => WORST[k] + (best[k] - WORST[k]) * t;
  const p = Object.fromEntries(Object.keys(best).map((k) => [k, mix(k)]));
  // Counting the whole table and reading what people do is what the very best
  // have over the rest, so it falls away fastest: Napoleon has all of it,
  // Genghis some, the middle of the ladder next to none.
  p.count *= t ** 4;
  p.clue *= t ** 4;
  // Character, on top of strength. Risk: minds the interest less, goes
  // further after a lot when behind. Bluff: pushes lots more often.
  p.debt = Math.max(0.15, p.debt * (1.4 - risk * 0.8));
  p.chase = p.chase * (0.5 + risk);
  p.margin = Math.max(0, p.margin + (0.5 - risk) * 40_000);
  p.bluff = clamp01(p.bluff * (0.3 + bluff * 1.4) + (bluff - 0.5) * 0.08 * t);
  p.bluffCap = p.bluffCap * (0.5 + bluff);
  return p;
}

export function generalAgent(params = BEST, seed = 1) {
  const P = { ...BEST, ...params };
  const rng = makeRng(seed);
  const gauss = () => {
    const u = Math.max(1e-9, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  };
  const fuzz = (x) => (P.noise ? x * (1 + P.noise * gauss() * 0.5) : x);
  const slip = () => rng() < P.forget;

  /* ---- memory ---- */
  const lots = new Map();     // pieceName -> { laid, unseen, informed, price, winnerId, worthThen }
  const known = new Map();    // pieceName -> value, for certain
  const retired = [];         // values gone out of the game
  const spiedBy = new Map();  // pieceName -> Set of ids who have looked under it
  const style = new Map();    // rivalId -> { n, ratio }: how far over fair worth they bid
  // The action deck: which cards are still in it (it is shuffled again from
  // the discards when it runs out, and then everything is back in).
  const deckSeen = new Map();
  let lastDeck = Infinity;
  // Card counting: for each rival's piece, how likely what has been seen is if
  // it holds each value (in VALUES order). `ghosts` are pieces that left the
  // game without anybody saying what was in them.
  const seen = new Map();     // pieceName -> eight likelihoods
  const ghosts = [];
  const holders = new Map();  // pieceName -> ownerId, as announced
  let counted = null;         // the last count, until something changes
  let mine = new Map();
  let current = null;
  let lastLot = null;
  let freshLot = false;
  let youId = null;
  let lastPlayed = null;

  const likely = (name) => {
    if (!seen.has(name)) seen.set(name, VALUES.map(() => 1));
    return seen.get(name);
  };

  /** Something learnt about a piece: each value made `by(value)` times as likely. */
  function hint(name, by, weight = P.clue) {
    if (!weight || !name || name === undefined) return;
    const l = likely(name);
    VALUES.forEach((v, i) => { l[i] *= by(v) ** weight; });
  }

  /** What an announcement says about what is in people's pouches. */
  function learn(e) {
    counted = null;
    const theirs = (id) => [...holders].filter(([, o]) => o === id).map(([n]) => n);
    if (e.kind === "won" && e.pieceName) {
      holders.set(e.pieceName, e.who);
      if (current?.pieceName !== e.pieceName) return;
      const { laid, unseen, informed, kind } = current;
      if (kind === "bank") {
        // One of the values laid out: each as likely, the unseen ones shared
        // among everything that wasn't showing.
        const n = laid.length + unseen;
        if (!n) return;
        const spare = Math.max(1, VALUES.length - laid.length - known.size - retired.length);
        seen.set(e.pieceName, VALUES.map((v) => (laid.includes(v) ? 1 / n : unseen / n / spare)));
        // The Eye saw what was face down, and still paid this.
        if (unseen && informed.has(e.who)) {
          const least = (e.amount * n - laid.reduce((a, b) => a + b, 0)) / unseen - 100_000;
          hint(e.pieceName, (v) => (laid.includes(v) || v >= least ? 1 : unseen === 1 ? 0.3 : 0.6));
        }
      } else if (informed.has(e.who)) hint(e.pieceName, (v) => (v >= e.amount ? 1 : 0.15));
    }
    if (e.kind === "piece" && e.pieceName) {
      const looked = spiedBy.get(e.pieceName)?.has(e.by ?? e.to);
      if (e.why === "sell") {
        // Sold flat, and nobody says what it was: likely a poor one.
        if (e.value == null && e.from !== youId && !known.has(e.pieceName)) {
          const price = lastPlayed?.price ?? 400_000;
          hint(e.pieceName, (v) => (v <= price ? 1 : 0.1));
          ghosts.push(likely(e.pieceName).slice());
        }
        holders.delete(e.pieceName);
        seen.delete(e.pieceName);
        return;
      }
      holders.set(e.pieceName, e.to);
      if (e.why === "bank") seen.set(e.pieceName, VALUES.map(() => 1));
      // Swapped away: their worst. Taken, or bought: they thought it good.
      if (e.why === "trade" && e.from === e.by) hint(e.pieceName, (v) => (v <= 400_000 ? 1 : v <= 600_000 ? 0.4 : 0.15));
      if (e.why === "trade" && e.to === e.by) hint(e.pieceName, (v) => (v > 150_000 ? 1 : looked ? 0.1 : 0.6));
      if (e.why === "buy") hint(e.pieceName, (v) => (v >= e.price ? 1 : looked ? 0.1 : 0.6));
    }
    // A card let go: selling for less than any of theirs is worth, or a swap
    // when they have nothing they want rid of.
    if (e.kind === "skip" && !e.dead && e.who !== youId) {
      const card = ACTIONS.find((a) => a.name === e.name);
      const sure = e.again ? 0.4 : 0.12;
      if (card?.kind === "sell_fixed") for (const n of theirs(e.who)) hint(n, (v) => (v >= card.price ? 1 : sure));
      if (card?.kind === "trade") for (const n of theirs(e.who)) hint(n, (v) => (v > 150_000 ? 1 : e.again ? 0.7 : 0.35));
    }
    // The Lock goes on their best.
    if (e.kind === "lockOn" && e.who !== youId) {
      const all = theirs(e.who);
      hint(e.pieceName, (v) => (v === FAKE ? 0.2 : 1));
      if (all.length > 1) {
        hint(e.pieceName, (v) => 0.3 + v / 1_000_000);
        for (const n of all) if (n !== e.pieceName) hint(n, (v) => 1.2 - 0.7 * (v / 1_000_000));
      }
    }
  }

  /**
   * The whole table counted at once. No value is in two places, so every
   * piece narrows down every other: this goes through all the ways the values
   * could lie, each weighed by how well it fits what has been seen, and gives
   * each piece's chances and what is left in the pool.
   */
  function countAll(view) {
    if (counted) return counted;
    const names = view.others.flatMap((o) => o.pieces.map((p) => p.name)).filter((n) => !known.has(n));
    const rows = [...names.map(likely), ...ghosts];
    let gone = 0;
    for (const v of [...known.values(), ...retired]) gone |= 1 << VALUES.indexOf(v);
    const V = VALUES.length, ALL = 1 << V, k = rows.length;
    const go = (ls) => {
      const f = [new Float64Array(ALL)];
      f[0][gone] = 1;
      for (let i = 0; i < k; i++) {
        const next = new Float64Array(ALL);
        for (let m = 0; m < ALL; m++) {
          if (!f[i][m]) continue;
          for (let v = 0; v < V; v++) if (!(m & (1 << v))) next[m | (1 << v)] += f[i][m] * ls[i][v];
        }
        f.push(next);
      }
      let b = Float64Array.from(f[k], (x) => (x ? 1 : 0));
      const total = f[k].reduce((a, x) => a + x, 0);
      if (!(total > 0)) return null;
      const pool = VALUES.map((_, v) => f[k].reduce((a, x, m) => a + (m & (1 << v) ? 0 : x), 0) / total);
      const odds = [];
      for (let i = k - 1; i >= 0; i--) {
        const row = new Array(V).fill(0), prev = new Float64Array(ALL);
        for (let m = 0; m < ALL; m++) {
          if (!f[i][m]) continue;
          for (let v = 0; v < V; v++) {
            if (m & (1 << v)) continue;
            const w = ls[i][v] * b[m | (1 << v)];
            prev[m] += w;
            row[v] += f[i][m] * w;
          }
        }
        odds[i] = row.map((x) => x / total);
        b = prev;
      }
      return { pool, odds };
    };
    // Clues that can't all be true (somebody played oddly): count without them.
    const got = go(rows) ?? go(rows.map(() => VALUES.map(() => 1))) ?? { pool: VALUES.map(() => 1), odds: rows.map(() => VALUES.map(() => 1 / V)) };
    counted = {
      pool: got.pool,
      worth: new Map(names.map((n, i) => [n, got.odds[i].reduce((a, p, v) => a + p * VALUES[v], 0)])),
    };
    return counted;
  }

  /** Everything announced, as it happens (the engine calls this). */
  function notice(e) {
    if (P.count) {
      if (e.kind === "card") lastPlayed = ACTIONS.find((a) => a.name === e.name);
      learn(e);
    }
    if (e.kind === "lot") freshLot = true;
    if ((e.kind === "card" || (e.kind === "skip" && !e.again)) && e.name) deckSeen.set(e.name, (deckSeen.get(e.name) ?? 0) + 1);
    if (e.kind === "skip" && e.again && e.name) deckSeen.set(e.name, (deckSeen.get(e.name) ?? 0) + 1);
    if (e.kind === "spy" && e.pieceName) {
      if (!spiedBy.has(e.pieceName)) spiedBy.set(e.pieceName, new Set());
      spiedBy.get(e.pieceName).add(e.who);
    }
    if (e.kind === "won" && e.pieceName) {
      const lot = lots.get(e.pieceName);
      if (lot) {
        lot.price = e.amount;
        lot.winnerId = e.who;
        // How far over what the lot looked worth the winner went.
        if (e.who !== youId && lot.worthThen > 0 && !lot.informed?.has(e.who)) {
          const st = style.get(e.who) ?? { n: 0, ratio: 1 };
          const r = Math.min(2, Math.max(0.3, e.amount / lot.worthThen));
          st.ratio = (st.ratio * st.n + r) / (st.n + 1);
          st.n += 1;
          style.set(e.who, st);
        }
      }
    }
    // Sold back to the bank for its value: that value is out of the game.
    if (e.kind === "piece" && e.why === "sell" && e.value != null && e.from !== youId) {
      retired.push(e.value);
      known.delete(e.pieceName);
    } else if (e.kind === "piece" && e.why === "sell" && e.from !== youId && known.has(e.pieceName)) {
      // Sold flat, but I know what was in it.
      retired.push(known.get(e.pieceName));
      known.delete(e.pieceName);
    }
  }

  function observe(view) {
    youId = view.youId;
    counted = null;
    for (const o of view.others) for (const pc of o.pieces) holders.set(pc.name, o.id);
    for (const pc of view.you.pieces) holders.set(pc.name, view.youId);
    if (view.deckCount > lastDeck) deckSeen.clear();      // shuffled again
    lastDeck = view.deckCount;
    const names = new Map();
    for (const o of view.others) for (const pc of o.pieces) names.set(pc.id, pc.name);
    for (const [id, v] of Object.entries(view.you.remembers ?? {})) {
      const name = names.get(id);
      if (name) known.set(name, v);
    }
    const now = new Map(view.you.pieces.map((p) => [p.name, p.value]));
    const held = new Set(view.others.flatMap((o) => o.pieces.map((p) => p.name)));
    for (const [name, v] of mine) {
      if (now.has(name)) continue;
      // Gone to a rival (and I still know its value), or out of the game.
      if (held.has(name)) known.set(name, v);
      else { retired.push(v); known.delete(name); }
    }
    for (const [name, v] of now) known.set(name, v);
    mine = now;
    for (const [name] of [...known]) {
      if (!now.has(name) && !held.has(name)) known.delete(name);
    }
  }

  function poolWeights(view, except = []) {
    const w = new Map(VALUES.map((v) => [v, 1]));
    const drop = (v, by) => w.set(v, Math.max(0, (w.get(v) ?? 0) - by));
    for (const v of known.values()) drop(v, 1);
    for (const v of retired) drop(v, 1);
    for (const v of except) drop(v, 1);
    for (const o of view.others) {
      for (const pc of o.pieces) {
        if (known.has(pc.name)) continue;
        const lot = lots.get(pc.name);
        if (!lot?.laid?.length) continue;
        const share = 1 / (lot.laid.length + lot.unseen);
        for (const v of lot.laid) drop(v, share);
      }
    }
    return w;
  }

  function poolMean(view, except = []) {
    if (slip()) return AVERAGE_VALUE;
    const plain = plainPoolMean(view, except);
    if (!P.count) return plain;
    let sum = 0, n = 0;
    countAll(view).pool.forEach((k, i) => {
      if (except.includes(VALUES[i])) return;
      sum += VALUES[i] * k; n += k;
    });
    return n > 0.05 ? (1 - P.count) * plain + P.count * (sum / n) : plain;
  }

  function plainPoolMean(view, except) {
    let sum = 0, n = 0;
    for (const [v, k] of poolWeights(view, except)) { sum += v * k; n += k; }
    return n > 0.25 ? sum / n : AVERAGE_VALUE;
  }

  /** A rival's piece: certain if seen, else read off its lot, its price and its buyer. */
  function worthOf(view, name) {
    if (known.has(name) && !slip()) return known.get(name);
    if (P.count && !slip()) {
      const w = countAll(view).worth.get(name);
      if (w != null) return P.count >= 1 ? w : P.count * w + (1 - P.count) * plainWorth(view, name);
    }
    return plainWorth(view, name);
  }

  /** What the others would say a piece is worth, going only by how it was sold. */
  function publicWorth(name) {
    const lot = lots.get(name);
    const n = lot ? lot.laid.length + lot.unseen : 0;
    return n ? (lot.laid.reduce((a, b) => a + b, 0) + lot.unseen * AVERAGE_VALUE) / n : AVERAGE_VALUE;
  }

  function plainWorth(view, name) {
    const lot = lots.get(name);
    const pool = poolMean(view);
    if (!lot || slip()) return pool;
    const elsewhere = [...known.values(), ...retired];
    const cand = lot.laid.filter((v) => {
      const i = elsewhere.indexOf(v);
      if (i < 0) return true;
      elsewhere.splice(i, 1);
      return false;
    });
    const slots = cand.length + lot.unseen;
    const fromLot = slots ? (cand.reduce((a, b) => a + b, 0) + lot.unseen * pool) / slots : pool;
    if (lot.price == null) return fromLot;
    // What they paid, seen through how they bid: a rival who always overpays
    // says less by paying a lot than one who never does.
    const ratio = P.readRivals ? (style.get(lot.winnerId)?.ratio ?? 1) : 1;
    const theyThought = Math.min(MAX_BID, lot.price / (1 + (ratio - 1) * P.readRivals));
    const informed = lot.informed?.has(lot.winnerId);
    const trust = informed ? P.informed : P.informed * 0.5;
    return (1 - trust) * fromLot + trust * Math.max(theyThought, fromLot * 0.5);
  }

  /** Everybody's score as best it can tell: money and what their pieces seem worth. */
  function standings(view) {
    const out = [{ id: view.youId, score: view.you.money + view.you.pieces.reduce((a, p) => a + (p.value ?? 0), 0) }];
    for (const o of view.others) {
      out.push({ id: o.id, score: o.money + o.pieces.reduce((a, pc) => a + worthOf(view, pc.name), 0) });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** The leader if it isn't me, and how far behind them I am (≤ 0: I lead). */
  function race(view) {
    const st = standings(view);
    const leader = st[0];
    const meNow = st.find((x) => x.id === view.youId);
    return { leaderId: leader.id === view.youId ? null : leader.id, behind: leader.score - meNow.score, st };
  }

  /** How far into the game, 0 at the start to 1 at the last piece. */
  const lateness = (view) => clamp01(1 - (view.bankCount - 1) / 7);

  function turnsLeft(view) {
    const players = view.others.length + 1;
    return Math.max(1, Math.min(5, Math.round((view.bankCount * 3) / players)));
  }

  function ceilingFor(view, worth) {
    const money = view.you.money;
    const plain = worth * (1 - P.thrift * clamp01((view.bankCount - 1) / 7)) - P.margin;
    if (plain <= money) return round50(plain);
    const owed = INTEREST * Math.ceil(turnsLeft(view) / 2) * P.debt;
    return round50(Math.max(Math.min(plain, money), plain - (money >= 0 ? owed : owed * 0.5)));
  }

  const targets = (view) => view.others.flatMap((o) => o.pieces.filter((pc) => !pc.locked).map((pc) => ({ ...pc, ownerId: o.id })));

  /**
   * The bank's last piece ends the game, whoever takes it. Ahead, that is
   * worth a great deal; behind, it is the last thing wanted. How much ahead
   * (+) or behind (−) it reckons it is, if this would end it; else 0.
   */
  function endingIt(view) {
    if (!P.closer || view.bankCount !== 1) return 0;
    const { behind, st } = race(view);
    if (behind > 0) return -behind;
    const second = st.find((x) => x.id !== view.youId)?.score ?? 0;
    return st.find((x) => x.id === view.youId).score - second;
  }

  function gainOf(card, view) {
    const myPieces = view.you.pieces;
    const money = view.you.money;
    // Taking the last piece out of the bank ends the game.
    if (card.kind === "buy_bank" || card.kind === "bank_auction") {
      const lead = endingIt(view);
      if (lead < 0) return -1;
      if (lead > 0 && card.kind === "buy_bank" && money + OVERDRAFT >= card.price) {
        const after = lead - Math.max(0, card.price - poolMean(view)) * (1 + 1 / Math.max(1, view.others.length));
        if (after > 0) return UNIT * P.closer;
      }
    }
    switch (card.kind) {
      case "lock": case "eye": case "spy": {
        if (!P.tokens) return UNIT;
        const t = P.tokens;
        if (card.kind === "lock") {
          // What it protects: my best piece, from a Trade or a Buy.
          const best = Math.max(0, ...myPieces.filter((p) => !p.locked).map((p) => p.value));
          return Math.max(UNIT * 0.5, best * 0.25 * t);
        }
        if (card.kind === "eye") return Math.max(UNIT * 0.5, view.bankCount * 30_000 * t);
        // Spy: worth most when rivals hold pieces I can't place.
        const unsure = targets(view).filter((pc) => !known.has(pc.name)).length;
        return unsure ? Math.max(UNIT * 0.5, (40_000 + unsure * 15_000) * t) : -1;
      }
      case "steal": return view.others.some((o) => o.hasEye || o.holdsLock) ? UNIT : -1;
      case "bank_auction": return P.finish && endingIt(view) > 0 ? UNIT * P.finish : 0;
      case "buy_bank": {
        if (money + OVERDRAFT < card.price) return -1;
        const cost = card.price + (money - card.price < 0 && money >= 0 ? INTEREST * Math.ceil(turnsLeft(view) / 2) * P.debt : 0);
        return poolMean(view) - cost;
      }
      case "buy_player": {
        if (money + OVERDRAFT < card.price) return -1;
        const best = Math.max(-Infinity, ...targets(view).map((pc) => worthOf(view, pc.name)));
        return best - card.price;
      }
      case "trade": {
        if (!myPieces.length) return -1;
        const best = Math.max(-Infinity, ...targets(view).map((pc) => worthOf(view, pc.name)));
        const worst = Math.min(...myPieces.map((p) => p.value));
        return best - worst;
      }
      case "private_auction": {
        // Worth it to make the leader's best piece go to auction, or a rich
        // piece anybody holds that I might win.
        const { leaderId } = race(view);
        const pcs = targets(view);
        const best = Math.max(-Infinity, ...pcs.map((pc) => worthOf(view, pc.name)));
        const leaders = pcs.filter((pc) => pc.ownerId === leaderId);
        if (P.edge) {
          const know = Math.max(-Infinity, ...pcs.map((pc) => worthOf(view, pc.name) - publicWorth(pc.name)));
          if (know > 100_000) return know * 0.5 * P.edge;
        }
        return best >= 500_000 || leaders.length ? UNIT / 2 : -1;
      }
      case "sell_fixed": {
        if (!myPieces.length) return -1;
        return card.price - Math.min(...myPieces.map((p) => p.value));
      }
      case "sell_bank": {
        if (!myPieces.length) return -1;
        if (money < 0) return UNIT;
        const exposed = myPieces.filter((p) => !p.locked).map((p) => p.value);
        return exposed.length && Math.max(...exposed) >= 600_000 ? UNIT / 2 : -1;
      }
      default: return 0;
    }
  }

  /** What a card off the top of the deck is likely to be worth, played or let go. */
  function nextCardWorth(view) {
    let sum = 0, n = 0;
    for (const a of ACTIONS) {
      const left = Math.max(0, a.n - (deckSeen.get(a.name) ?? 0));
      if (!left) continue;
      sum += left * Math.max(0, gainOf(a, view));
      n += left;
    }
    return n ? sum / n : 0;
  }

  return {
    notice,

    bid(req) {
      const { view, minBid, maxBid, currentHigh, kind, pieceName } = req;
      observe(view);
      const a = view.auction;

      if (freshLot || !current || current.pieceName !== pieceName || current.kind !== kind) {
        freshLot = false;
        if (current) lastLot = current;
        const eyeId = view.hasEye ? view.youId : (view.others.find((o) => o.hasEye)?.id ?? null);
        let laid = [...(req.shownValues ?? []), ...(req.hiddenValues ?? [])];
        let unseen = kind === "bank" ? Math.max(0, (a?.hiddenCount ?? 0) - (req.hiddenValues?.length ?? 0)) : 0;
        if (kind === "bank" && a?.carried && !laid.length && lastLot?.laid?.length === 3 && !lastLot.unseen) {
          laid = lastLot.laid.slice();
          unseen = 0;
        }
        const informed = new Set();
        if (kind === "bank" && eyeId && (a?.hiddenCount ?? 0) > 0) informed.add(eyeId);
        if (kind === "private") for (const id of spiedBy.get(pieceName) ?? []) informed.add(id);
        current = { pieceName, kind, laid, unseen, informed, price: null, winnerId: null, worthThen: 0 };
        // A value lying on the table is in nobody's pouch.
        if (P.count && kind === "bank" && !a?.carried) {
          for (const o of view.others) for (const pc of o.pieces) {
            const l = likely(pc.name);
            VALUES.forEach((v, i) => { if (laid.includes(v)) l[i] = 0; });
          }
          for (const l of ghosts) VALUES.forEach((v, i) => { if (laid.includes(v)) l[i] = 0; });
          counted = null;
        }
        if (kind === "bank") lots.set(pieceName, current);
        else if (lots.has(pieceName)) lots.get(pieceName).informed = new Set([...lots.get(pieceName).informed ?? [], ...informed]);
      }

      if (maxBid < minBid) return null;

      let worth;
      if (kind === "bank") {
        const pool = poolMean(view, current.laid);
        const n = current.laid.length + current.unseen;
        worth = n ? (current.laid.reduce((x, y) => x + y, 0) + current.unseen * pool) / n : pool;
        current.worthThen = worth;
      } else {
        worth = worthOf(view, pieceName);
      }
      worth = fuzz(worth);

      // Somebody who can see what I can't.
      if (a && P.readRivals) {
        const leader = a.highId;
        for (const id of current.informed) {
          if (id === view.youId) continue;
          if (leader === id && currentHigh) worth = Math.max(worth, currentHigh * (0.5 + 0.5 * P.readRivals));
          else if (a.passed?.includes(id)) worth = Math.min(worth, Math.max(currentHigh, UNIT) + UNIT);
        }
      }

      // The race: behind late on, reach further; keep lots from the leader.
      const { leaderId, behind } = race(view);
      // The bank's last piece: whoever wins it ends the game. Ahead, win it
      // (a little over the odds is cheap for the game); behind, let it go
      // unless winning it would put me in front.
      if (kind === "bank" && view.bankCount === 1 && P.closer) {
        const lead = endingIt(view);
        if (lead > 0) worth += Math.min(lead * 0.5, 150_000) * P.closer;
      }
      const late = lateness(view);
      if (behind > 0 && late > 0.5) worth += worth * P.chase * (late - 0.5) * 2 * Math.min(1, behind / 600_000);
      if (a?.highId && a.highId === leaderId && behind > -200_000) worth += P.deny;

      let cap = Math.min(maxBid, ceilingFor(view, worth));
      if (kind === "private" && a?.ownerId === view.youId) cap = Math.min(cap, 0);

      // Never chase somebody who can see, past what it is worth.
      const chasingSight = a?.highId && current.informed.has(a.highId) && !current.informed.has(view.youId);
      if (cap < minBid || (chasingSight && currentHigh >= worth - P.margin)) {
        // Not for me -- but now and then make whoever wants it pay more.
        if (P.bluff && a?.highId && a.highId !== view.youId && rng() < P.bluff
            && minBid <= worth * (1 + P.bluffCap) && minBid <= view.you.money && !chasingSight) {
          return minBid;
        }
        return null;
      }

      const clampBid = (n) => Math.min(cap, Math.max(minBid, round50(n)));
      if (!currentHigh) return clampBid(cap * (P.open + (rng() - 0.5) * 0.15));
      return clampBid(minBid + (cap - minBid) * (P.raise + (rng() - 0.5) * 0.15));
    },

    chooseCard({ card, isFirst, playable, view }) {
      observe(view);
      if (!playable) return isFirst ? "draw" : "decline";
      if (rng() < P.careless) return "play";
      const gain = gainOf(card, view);
      // The first card may be passed for another, which must then be played
      // or let go: worth it when the next card is likely to do better.
      if (isFirst && P.patience && gain >= 0 && gain < P.patience * nextCardWorth(view)) return "draw";
      if (gain >= 0) return "play";
      return isFirst ? "draw" : "decline";
    },

    chooseOption({ card, options, view }) {
      observe(view);
      if (rng() < P.careless) return options[Math.floor(rng() * options.length)];
      const myVal = new Map(view.you.pieces.map((p) => [p.id, p.value]));
      const theirs = new Map(targets(view).map((pc) => [pc.id, pc]));
      const worth = (id) => (theirs.has(id) ? worthOf(view, theirs.get(id).name) : 0);
      const best = (score) => [...options].sort((x, y) => score(y) - score(x))[0];
      const { leaderId } = race(view);
      const leaderBonus = (ownerId) => (ownerId && ownerId === leaderId ? 120_000 : 0);

      switch (card.kind) {
        case "sell_bank": {
          const unlocked = (o) => !view.you.pieces.find((p) => p.id === o.pieceId)?.locked;
          return best((o) => (myVal.get(o.pieceId) ?? 0) + (unlocked(o) ? 1 : 0));
        }
        case "sell_fixed":
          return best((o) => -(myVal.get(o.pieceId) ?? 0));
        case "trade":
          return best((o) => worth(o.takePieceId) - (myVal.get(o.givePieceId) ?? 0) + leaderBonus(theirs.get(o.takePieceId)?.ownerId) * 0.5);
        case "buy_player":
          return best((o) => worth(o.pieceId) + leaderBonus(theirs.get(o.pieceId)?.ownerId) * 0.5);
        case "private_auction":
          return best((o) => worth(o.pieceId) - (theirs.has(o.pieceId) ? P.edge * publicWorth(theirs.get(o.pieceId).name) : 0) + leaderBonus(theirs.get(o.pieceId)?.ownerId));
        case "spy":
          return best((o) => {
            const pc = theirs.get(o.pieceId);
            if (!pc) return -Infinity;
            return (known.has(pc.name) ? -1e7 : 0) + worthOf(view, pc.name) + leaderBonus(pc.ownerId) + rng() * UNIT;
          });
        case "steal": {
          const eye = options.find((o) => o.what === "eye");
          const lock = options.find((o) => o.what === "lock");
          if (eye && (view.bankCount >= 2 || !lock)) return eye;
          return lock ?? options[0];
        }
        default:
          return options[Math.floor(rng() * options.length)];
      }
    },

    placeLock({ view, options }) {
      observe(view);
      const mineV = new Map(view.you.pieces.map((p) => [p.id, p.value]));
      const top = [...options].sort((a, b) => (mineV.get(b.pieceId) ?? 0) - (mineV.get(a.pieceId) ?? 0))[0];
      return (mineV.get(top.pieceId) ?? 0) > FAKE ? top : null;
    },
  };
}
