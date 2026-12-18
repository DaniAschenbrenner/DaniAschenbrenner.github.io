/**
 * Computer players. Used by the self-play tests and, later, the solo demo.
 *
 * These only ever see a `view` from viewFor(), so they cannot cheat -- which is
 * also what makes them a useful check that the view really does hide enough.
 */

import { UNIT, FAKE, VALUES } from "./cards.js";
import { makeRng } from "./engine.js";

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
