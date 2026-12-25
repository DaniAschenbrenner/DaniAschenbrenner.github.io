/**
 * Computer players. Used by the self-play tests and, later, the solo demo.
 *
 * These only ever see a `view` from viewFor(), so they cannot cheat -- which is
 * also what makes them a useful check that the view really does hide enough.
 */

import { UNIT, FAKE, VALUES, OVERDRAFT, INTEREST, MAX_BID } from "./cards.js?v=6e16a2a";
import { makeRng } from "./engine.js?v=6e16a2a";

const AVERAGE_VALUE = VALUES.reduce((a, b) => a + b, 0) / VALUES.length;

const round50 = (n) => Math.floor(n / UNIT) * UNIT;

/**
 * Plays legally but at random. Its job is to batter the engine into every
 * strange corner, not to play well.
 */
export function randomAgent(seed = 1) {
  const rng = makeRng(seed);
  const maybe = (p) => rng() < p;

  return {
    bid({ minBid, maxBid }) {
      if (maxBid < minBid) return null;
      if (maybe(0.45)) return null;                       // pass often
      const steps = Math.floor((maxBid - minBid) / UNIT) + 1;
      return minBid + Math.floor(rng() * Math.min(steps, 6)) * UNIT;
    },
    chooseCard({ isFirst }) {
      if (isFirst && maybe(0.3)) return "draw";
      if (maybe(0.08)) return "decline";
      return "play";
    },
    chooseOption({ options }) {
      return options[Math.floor(rng() * options.length)];
    },
    placeLock({ options }) {
      return maybe(0.8) ? options[Math.floor(rng() * options.length)] : null;
    },
  };
}

/**
 * Plays with a bit of sense: values what it can see, avoids obvious ruin,
 * protects its best piece with the Lock.
 */
export function basicAgent(seed = 1) {
  const rng = makeRng(seed);

  /** Rough worth of a piece being auctioned, from whatever is visible. */
  function estimate({ shownValues, hiddenValues }) {
    const known = [...(shownValues ?? []), ...(hiddenValues ?? [])];
    if (!known.length) return AVERAGE_VALUE;
    // Unseen cards are worth the average; seen ones are worth what they say.
    const seen = known.reduce((a, b) => a + b, 0);
    const unseen = Math.max(0, 3 - known.length) * AVERAGE_VALUE;
    return (seen + unseen) / 3;
  }

  return {
    bid(req) {
      const { minBid, maxBid, currentHigh, view } = req;
      if (maxBid < minBid) return null;
      // Never bid into deep debt chasing a piece.
      const comfort = view.you.money > 0 ? maxBid : round50(maxBid * 0.4);
      const worth = estimate(req) * (0.75 + rng() * 0.3);
      const cap = Math.min(comfort, round50(worth));
      if (cap < minBid) return null;

      const clamp = (n) => Math.min(cap, Math.max(minBid, round50(n)));

      // Opening. Nobody at a real table opens at the smallest cash card on a
      // piece they want, so come in somewhere under what it looks worth.
      if (!currentHigh) return clamp(cap * (0.35 + rng() * 0.3));

      // Raising: go most of the way to what you would actually pay, then stop.
      // Edging up one card at a time is how an auction turns into forty
      // answers and four minutes of somebody else's turn -- closing the gap
      // instead settles it in a handful, which is also how real bidding goes.
      return clamp(minBid + (cap - minBid) * (0.4 + rng() * 0.4));
    },

    chooseCard({ card, isFirst, playable, view }) {
      if (!playable) return isFirst ? "draw" : "decline";
      // In debt? Grab money, skip anything that spends.
      if (view.you.money < 0) {
        if (card.kind === "sell_bank" || card.kind === "sell_fixed") return "play";
        if (card.kind === "buy_bank" || card.kind === "buy_player") {
          return isFirst ? "draw" : "decline";
        }
      }
      return "play";
    },

    chooseOption({ card, options, view }) {
      const mine = new Map(view.you.pieces.map((p) => [p.id, p.value]));

      if (card.kind === "sell_bank") {
        // Sell the best one you hold -- cash now beats a value card at the end.
        return [...options].sort((a, b) => (mine.get(b.pieceId) ?? 0) - (mine.get(a.pieceId) ?? 0))[0];
      }
      if (card.kind === "sell_fixed") {
        // Dump the worst: a flat price beats a Fake every time.
        return [...options].sort((a, b) => (mine.get(a.pieceId) ?? 0) - (mine.get(b.pieceId) ?? 0))[0];
      }
      if (card.kind === "trade") {
        // Give away your worst.
        return [...options].sort((a, b) => (mine.get(a.givePieceId) ?? 0) - (mine.get(b.givePieceId) ?? 0))[0];
      }
      return options[Math.floor(rng() * options.length)];
    },

    placeLock({ view, options }) {
      const mine = new Map(view.you.pieces.map((p) => [p.id, p.value]));
      const best = [...options].sort((a, b) => (mine.get(b.pieceId) ?? 0) - (mine.get(a.pieceId) ?? 0))[0];
      // Not worth locking something worthless.
      return (mine.get(best.pieceId) ?? 0) > FAKE ? best : null;
    },
  };
}

/**
 * The hard computer player: the same moves as basicAgent, played with a memory.
 *
 * - Card counting. Every value card is used once, so it keeps track of where
 *   each one can no longer be -- its own pouches, what a Spy showed it, values
 *   it has seen leave the game -- and of every value laid out at an auction it
 *   watched. A face-down card is priced at the average of what can still be in
 *   the pool, not of the whole deck.
 * - A feel for other people's pieces: what was laid out when the piece was
 *   won, and what the winner paid for it -- more so if they held the Eye, or
 *   had spied on it, because then they knew.
 * - Reading the bidding. Somebody who can see what is face down (the Eye in a
 *   bank auction, a Spy's look in a private one) and drops out cheaply is
 *   saying it is worth little. Leading the bidding, they are saying it is worth
 *   more than the bid: chasing them is how you overpay.
 * - Interest: going under costs £50,000 a turn, so a bid that puts it in debt
 *   has to be worth that too.
 *
 * Like every agent it only ever sees viewFor(), so it cannot cheat: all of
 * this is what a sharp player at the real table could remember.
 */
export function hardAgent(seed = 1) {
  const rng = makeRng(seed);
  const MARGIN = 0;                     // pays up to what it reckons: letting a rival have it cheap costs more

  /* ---- memory, kept for the whole game ---- */
  const lots = new Map();     // pieceName -> what was laid out when it was last auctioned
  const known = new Map();    // pieceName -> value, for certain (own, spied, seen go)
  const retired = [];         // values known to have left the game
  const spiedBy = new Map();  // pieceName -> Set of player ids who have looked under it
  let mine = new Map();       // pieceName -> value, as of the last look
  let current = null;         // the lot being bid on now
  let lastLot = null;         // the one before, for the opening's carried values
  let seenSeq = 0;
  let freshLot = false;       // a lot has gone up since the last bid

  /** Everything new on the table since last time. */
  function observe(view) {
    for (const e of view.events ?? []) {
      if (!(e.seq > seenSeq)) continue;
      seenSeq = e.seq;
      if (e.kind === "lot") freshLot = true;
      if (e.kind === "spy" && e.pieceName) {
        if (!spiedBy.has(e.pieceName)) spiedBy.set(e.pieceName, new Set());
        spiedBy.get(e.pieceName).add(e.who);
      }
      if (e.kind === "won" && e.pieceName) {
        const lot = lots.get(e.pieceName);
        if (lot) { lot.price = e.amount; lot.winnerId = e.who; }
      }
    }
    // A Spy's look is for ever.
    const names = new Map();
    for (const o of view.others) for (const pc of o.pieces) names.set(pc.id, pc.name);
    for (const [id, v] of Object.entries(view.you.remembers ?? {})) {
      const name = names.get(id);
      if (name) known.set(name, v);
    }
    // Your own pieces: anything gone from you went to somebody (and you know
    // its value still) or out of the game (and that value is spent).
    const now = new Map(view.you.pieces.map((p) => [p.name, p.value]));
    const held = new Set(view.others.flatMap((o) => o.pieces.map((p) => p.name)));
    for (const [name, v] of mine) {
      if (now.has(name)) continue;
      if (held.has(name)) known.set(name, v);
      else { retired.push(v); known.delete(name); }
    }
    for (const [name, v] of now) known.set(name, v);
    mine = now;
    // A rival's piece that has gone out of the game takes its value with it.
    for (const [name, v] of [...known]) {
      if (!now.has(name) && !held.has(name)) { retired.push(v); known.delete(name); }
    }
  }

  /**
   * How likely each value is to still be in the pool, as weights. `except`:
   * values lying face up right now, which cannot be the face-down ones.
   */
  function poolWeights(view, except = []) {
    const w = new Map(VALUES.map((v) => [v, 1]));
    const drop = (v, by) => w.set(v, Math.max(0, (w.get(v) ?? 0) - by));
    for (const v of known.values()) drop(v, 1);
    for (const v of retired) drop(v, 1);
    for (const v of except) drop(v, 1);
    // A rival's piece took one of the values laid out for it.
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

  /** What a face-down value from the pool is worth on average. */
  function poolMean(view, except = []) {
    let sum = 0, n = 0;
    for (const [v, k] of poolWeights(view, except)) { sum += v * k; n += k; }
    return n > 0.25 ? sum / n : AVERAGE_VALUE;
  }

  /** A rival's piece: certain if seen, else read off its lot and its price. */
  function worthOf(view, name) {
    if (known.has(name)) return known.get(name);
    const lot = lots.get(name);
    const pool = poolMean(view);
    if (!lot) return pool;
    // What it could be: the values laid out for it that aren't known to be
    // somewhere else, and the pool for any that were face down.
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
    // What the winner paid says what they thought: a lot, if they could see.
    const informed = lot.informed?.has(lot.winnerId);
    const trust = informed ? 0.6 : 0.3;
    return (1 - trust) * fromLot + trust * Math.min(MAX_BID, lot.price * 1.1);
  }

  /** Own turns left, roughly: about three turns go by for each bank piece. */
  function turnsLeft(view) {
    const players = view.others.length + 1;
    return Math.max(1, Math.min(5, Math.round((view.bankCount * 3) / players)));
  }

  /** The most worth paying for something worth `worth`, interest counted. */
  function ceilingFor(view, worth, margin = MARGIN) {
    const money = view.you.money;
    const plain = worth - margin;
    if (plain <= money) return round50(plain);
    // Going under: every turn in debt costs £50,000 until the end, or until a
    // sale pulls it back -- call it half the turns left.
    const owed = INTEREST * Math.ceil(turnsLeft(view) / 2);
    return round50(Math.max(Math.min(plain, money), plain - (money >= 0 ? owed : 0)));
  }

  /** Pieces of other players it may go after (not under the Lock). */
  const targets = (view) => view.others.flatMap((o) => o.pieces.filter((pc) => !pc.locked).map((pc) => ({ ...pc, ownerId: o.id })));

  /** What a card is worth playing, in money, roughly. */
  function gainOf(card, view) {
    const myPieces = view.you.pieces;
    const money = view.you.money;
    switch (card.kind) {
      case "lock": case "eye": case "spy": return UNIT;
      case "steal": return view.others.some((o) => o.hasEye || o.holdsLock) ? UNIT : -1;
      case "bank_auction": return 0;
      case "buy_bank": {
        if (money + OVERDRAFT < card.price) return -1;
        const cost = card.price + (money - card.price < 0 && money >= 0 ? INTEREST * Math.ceil(turnsLeft(view) / 2) : 0);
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
        const best = Math.max(-Infinity, ...targets(view).map((pc) => worthOf(view, pc.name)));
        return best >= 500_000 ? UNIT / 2 : -1;
      }
      case "sell_fixed": {
        if (!myPieces.length) return -1;
        return card.price - Math.min(...myPieces.map((p) => p.value));
      }
      case "sell_bank": {
        if (!myPieces.length) return -1;
        // Cash for value is even, but it can't be bought, traded or auctioned
        // off you for less -- and it stops interest.
        if (money < 0) return UNIT;
        const exposed = myPieces.filter((p) => !p.locked).map((p) => p.value);
        return exposed.length && Math.max(...exposed) >= 600_000 ? UNIT / 2 : -1;
      }
      default: return 0;
    }
  }

  return {
    bid(req) {
      const { view, minBid, maxBid, currentHigh, kind, pieceName } = req;
      observe(view);
      const a = view.auction;

      // A new lot: write down what is laid out, and who can see under it.
      if (freshLot || !current || current.pieceName !== pieceName || current.kind !== kind) {
        freshLot = false;
        if (current) lastLot = current;
        const eyeId = view.hasEye ? view.youId : (view.others.find((o) => o.hasEye)?.id ?? null);
        let laid = [...(req.shownValues ?? []), ...(req.hiddenValues ?? [])];
        let unseen = kind === "bank" ? Math.max(0, (a?.hiddenCount ?? 0) - (req.hiddenValues?.length ?? 0)) : 0;
        // The opening's second lot is bid on what the first one left.
        if (kind === "bank" && a?.carried && !laid.length && lastLot?.laid?.length === 3 && !lastLot.unseen) {
          laid = lastLot.laid.slice();
          unseen = 0;
        }
        const informed = new Set();
        if (kind === "bank" && eyeId && (a?.hiddenCount ?? 0) > 0) informed.add(eyeId);
        if (kind === "private") for (const id of spiedBy.get(pieceName) ?? []) informed.add(id);
        current = { pieceName, kind, laid, unseen, informed, price: null, winnerId: null };
        if (kind === "bank") lots.set(pieceName, current);
        else if (lots.has(pieceName)) lots.get(pieceName).informed = new Set([...lots.get(pieceName).informed ?? [], ...informed]);
      }
      if (a) { current.price = a.high || null; current.winnerId = a.highId ?? null; }
      if (kind === "private" && lots.has(pieceName)) {
        const l = lots.get(pieceName);
        l.price = a?.high || l.price;
        l.winnerId = a?.highId ?? l.winnerId;
      }

      if (maxBid < minBid) return null;

      // What it is worth to me.
      let worth;
      if (kind === "bank") {
        const pool = poolMean(view, current.laid);
        const n = current.laid.length + current.unseen;
        // An odd carried lot: the values may have gone already; fall back.
        worth = n ? (current.laid.reduce((x, y) => x + y, 0) + current.unseen * pool) / n : pool;
      } else {
        worth = worthOf(view, pieceName);
      }

      // Reading the room: somebody who can see what I can't.
      if (a) {
        const leader = a.highId;
        for (const id of current.informed) {
          if (id === view.youId) continue;
          if (leader === id && currentHigh) worth = Math.max(worth, currentHigh);   // they think it's worth more
          else if (a.passed?.includes(id)) worth = Math.min(worth, Math.max(currentHigh, UNIT) + UNIT);
        }
      }

      const cap = Math.min(maxBid, ceilingFor(view, worth));
      if (cap < minBid) return null;
      // Never chase somebody who can see: let them have it at their price.
      if (a?.highId && current.informed.has(a.highId) && !current.informed.has(view.youId) && currentHigh >= worth - MARGIN) return null;

      const clamp = (n) => Math.min(cap, Math.max(minBid, round50(n)));
      if (!currentHigh) return clamp(cap * (0.4 + rng() * 0.2));
      return clamp(minBid + (cap - minBid) * (0.3 + rng() * 0.2));
    },

    chooseCard({ card, isFirst, playable, view }) {
      observe(view);
      if (!playable) return isFirst ? "draw" : "decline";
      const gain = gainOf(card, view);
      if (gain >= 0) return "play";
      return isFirst ? "draw" : "decline";
    },

    chooseOption({ card, options, view }) {
      observe(view);
      const myVal = new Map(view.you.pieces.map((p) => [p.id, p.value]));
      const theirs = new Map(targets(view).map((pc) => [pc.id, pc]));
      const worth = (id) => (theirs.has(id) ? worthOf(view, theirs.get(id).name) : 0);
      const best = (score) => [...options].sort((x, y) => score(y) - score(x))[0];

      switch (card.kind) {
        case "sell_bank": {
          // In debt: sell what clears it; otherwise the most exposed value.
          const unlocked = (o) => !view.you.pieces.find((p) => p.id === o.pieceId)?.locked;
          return best((o) => (myVal.get(o.pieceId) ?? 0) + (unlocked(o) ? 1 : 0));
        }
        case "sell_fixed":
          return best((o) => -(myVal.get(o.pieceId) ?? 0));
        case "trade":
          return best((o) => worth(o.takePieceId) - (myVal.get(o.givePieceId) ?? 0));
        case "buy_player":
        case "private_auction":
          return best((o) => worth(o.pieceId));
        case "spy":
          // Look where it would tell the most: pieces it is least sure of, and
          // the ones that may well be worth taking.
          return best((o) => {
            const pc = theirs.get(o.pieceId);
            if (!pc) return -Infinity;
            return (known.has(pc.name) ? -1e7 : 0) + worthOf(view, pc.name) + rng() * UNIT;
          });
        case "steal": {
          const eye = options.find((o) => o.what === "eye");
          const lock = options.find((o) => o.what === "lock");
          // The Eye is worth most while there are bank auctions still to come.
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
