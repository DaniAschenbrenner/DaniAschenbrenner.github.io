/**
 * Dani's Game -- rules engine.
 *
 * Pure logic, no screens, no network. Everything here mirrors RULES.md.
 * Players are driven by an `agent` object (see AGENT API at the bottom), so the
 * same engine runs the self-play tests, a solo demo, and the real online game.
 *
 * HIDDEN INFORMATION: every piece value a player is allowed to see goes through
 * `viewFor()` and nowhere else. Agents are handed a view, never the raw state.
 * That is the single choke point to lock down later.
 */

import {
  PIECES, VALUES, FAKE, valueLabel, money,
  UNIT, STARTING_CASH, OVERDRAFT, INTEREST, MAX_BID,
  buildActionDeck, NEVER_RESHUFFLED,
} from "./cards.js?v=6e16a2a";

/* ===================== random ===================== */

/** Seeded RNG so a failing game can be replayed exactly. */
export function makeRng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;  s >>>= 0;
    return s / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function shuffle(rng, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Remove one random element and return it. */
function take(rng, arr) {
  if (!arr.length) return undefined;
  return arr.splice(Math.floor(rng() * arr.length), 1)[0];
}

/* ===================== state ===================== */

export function createGame(opts) {
  const { names, agents, seed = 1 } = opts;
  if (names.length < 3 || names.length > 5) {
    throw new Error("Dani's Game is for 3 to 5 players");
  }
  const rng = makeRng(seed);

  const state = {
    rng,
    seed,
    phase: "opening",
    players: names.map((name, i) => ({
      id: `p${i}`,
      name,
      money: STARTING_CASH,
      pile: [],            // action cards played or passed over, face up
      knowledge: {},       // pieceId -> value, from Spy. Memory only.
      // The one look a Spy gives, handed to this player's screen once and
      // never again: cleared when their own next turn starts.
      spied: null,
      // Left a friends' game (`leave`): "skip", their goes are passed over, or
      // "out", they and their pieces are out of it. Null: at the table.
      away: null,
      agent: agents[i],
    })),
    // Every piece. status: "bank" | "owned" | "out"
    pieces: shuffle(rng, PIECES).map((name, i) => ({
      id: `pc${i}`, name, status: "bank", ownerId: null, value: null,
    })),
    pool: VALUES.slice(),              // value cards not attached to a piece
    // Value cards that left the game with a piece sold back to the bank. Each
    // value is used once: it is never laid out again.
    gone: [],
    deck: shuffle(rng, buildActionDeck()),
    lock: { ownerId: null, pieceId: null, inDeck: true },
    eye:  { ownerId: null, inDeck: true },
    turnIndex: 0,
    round: 0,
    // What is under the hammer right now, so every screen can follow the
    // bidding as it happens. Null between auctions.
    auction: null,
    inPlayCard: null,                  // the same card by identity; see topOfPile
    // The action card the player whose go it is has in their hand this moment:
    // what it is, whose it is, and whether they are still looking at it. The
    // table draws it in the middle, which is the only way anybody but its
    // owner ever gets to read it. Null between turns.
    inPlay: null,
    // A short tail of money that has just changed hands, for the table to show.
    transfers: [],
    transferSeq: 0,
    // A short tail of what people have just DONE. The same idea as the money,
    // for the same reason: the board says what the table looks like now, and
    // this says what it looked like happening -- which is the half a player
    // sitting through somebody else's turn never got to see.
    events: [],
    eventSeq: 0,
    log: [],
    over: false,
    hooks: opts.hooks ?? {},     // { onLog, onStep } -- the UI redraws from these
  };

  state.roomCreatorId = state.players[0].id;
  return state;
}

const player = (s, id) => s.players.find((p) => p.id === id);
const piece = (s, id) => s.pieces.find((p) => p.id === id);
const piecesOf = (s, id) => s.pieces.filter((p) => p.status === "owned" && p.ownerId === id);
const bankPieces = (s) => s.pieces.filter((p) => p.status === "bank");

/** Whoever is still playing: neither gone nor passed over. */
const here = (p) => !p.away;

/**
 * Somebody has left a friends' game, and the host has said what happens:
 * "skip", their goes are passed over but what they have still counts at the
 * end; "out", they and their pieces are out of the game. Null brings back
 * somebody who was only being skipped. Whatever they were being asked must be
 * answered by whoever runs their seat: the answer is thrown away.
 */
export function leave(s, id, how) {
  const p = player(s, id);
  if (!p || s.over || p.away === "out" || p.away === how) return;
  p.away = how;
  log(s, how === "out" ? `${p.name} has left the game` : how ? `${p.name}'s turns are skipped` : `${p.name} is back`);
}

/**
 * The pieces of anybody who is out leave the game, their value cards with
 * them, and so do the Lock and the Eye. Only between turns, so nothing goes
 * from under a card that is being played.
 */
function clearAway(s) {
  for (const p of s.players) {
    if (p.away !== "out") continue;
    for (const pc of piecesOf(s, p.id)) {
      if (s.lock.pieceId === pc.id) s.lock.pieceId = null;
      retireValue(s, pc);
      pc.status = "out"; pc.ownerId = null;
    }
    if (s.lock.ownerId === p.id) { s.lock.ownerId = null; s.lock.pieceId = null; }
    if (s.eye.ownerId === p.id) s.eye.ownerId = null;
  }
}

function log(s, msg) {
  s.log.push(msg);
  s.hooks?.onLog?.(msg, s);
}

/**
 * Redraw without writing a line. The board has changed -- it is somebody
 * else's turn to bid -- but nothing has been said yet, and every screen needs
 * to show that before the next answer comes back.
 */
function ping(s) {
  s.hooks?.onLog?.(null, s);
}

/**
 * The card in somebody's hand, held up for the table.
 *
 * A player's turn used to happen entirely inside their own head: a card came
 * off the deck, something occurred, and everybody else saw a two-word summary
 * in a log nobody reads mid-game. This puts the card itself in the middle of
 * the table while it is being decided over, which is what a card table does.
 *
 * It pings rather than logs, because none of this is a new line of history --
 * it is the same turn, still going on.
 */
function showing(s, p, card, state) {
  s.inPlay = card
    ? { who: p.id, whoName: p.name, name: card.name, cardKind: card.kind, state }
    : null;
  // The card itself, by identity, which the published view cannot carry and
  // `topOfPile` needs: two cards in this deck can have the same name.
  s.inPlayCard = card ?? null;
  ping(s);
}

/**
 * The card on top of somebody's played pile -- not counting one still in
 * their hand.
 *
 * `deal` puts a card straight into the pile it will end up in, so the top of
 * that pile is whatever they are holding right now. Their seat was therefore
 * showing a card they had not yet decided a single thing about, which was
 * wrong before anybody could see it and is obvious now that the same card is
 * also being held up in the middle of the table. A card belongs in one place
 * at a time: the middle while it is live, their pile once the turn moves on.
 *
 * The table no longer draws any of this: a played card is held up in the
 * middle for the move it belongs to and is then gone, rather than left lying
 * at that player's place underneath whatever it started. The pile itself
 * stays -- it is the discard `reshuffle` feeds back into the action deck --
 * and so does this, which a screen can pick up again if one ever wants it.
 */
function topOfPile(s, p) {
  const top = p.pile.at(-1);
  if (!top) return null;
  if (s.inPlayCard && s.inPlay?.who === p.id && top === s.inPlayCard) {
    return p.pile.at(-2)?.name ?? null;
  }
  return top.name;
}

/**
 * Something happened that is worth seeing and hearing.
 *
 * The log says what happened in words, which nobody reads mid-game. This says
 * it in a form the table can act on -- who did it, to whom, with which piece --
 * so a screen can fly the card across and make the right noise. Every event
 * carries a sequence number and only the last few are kept, so a phone that
 * joins late, or catches up after a dropped connection, shows the last thing
 * that happened rather than replaying the whole evening at you.
 */
function emit(s, kind, data = {}) {
  const ev = { seq: ++s.eventSeq, kind, ...data };
  s.events.push(ev);
  if (s.events.length > 12) s.events.shift();
  // Everybody at the table sees everything announced, as it happens -- not
  // only the last few things by the time they are next asked. Computer
  // players who keep a memory listen here. Nothing secret is ever in an event
  // (they are on every screen already).
  for (const p of s.players ?? []) {
    try { p.agent?.notice?.(ev); } catch { /* a player's memory is its own affair */ }
  }
}

/**
 * A chapter of the evening, said to the whole table: the pack opened, the
 * first auction, the second, the game proper beginning, the last piece left in
 * the bank. An event like any other, so every phone hears it -- and then the
 * game waits for whoever is running it to finish saying it, so nobody's first
 * bid lands under a title card. With no hook (the tests, self-play) it is
 * only the event, and nothing waits.
 */
async function story(s, what, data = {}) {
  emit(s, "story", { what, ...data });
  ping(s);
  await s.hooks?.onStory?.(s.events.at(-1));
}

/* ===================== money ===================== */

/** Most a player may *choose* to spend. Interest ignores this. */
const spendCeiling = (p) => p.money + OVERDRAFT;
const canAfford = (p, price) => price <= spendCeiling(p);

/** The bank is a party to most of this, but it isn't a player. */
export const BANK = "bank";

/**
 * The only place money moves, so the table can show it.
 *
 * Notes going across to somebody is the whole of what buying, selling, winning
 * an auction and being charged interest look like at a real table, and none of
 * that was visible before: the numbers simply changed. Every move is written
 * down here with a sequence number, the view carries the last few, and the
 * screen animates any it hasn't shown yet.
 */
function move(s, fromId, toId, amount, why) {
  if (!(amount > 0)) return;
  if (fromId !== BANK) player(s, fromId).money -= amount;
  if (toId !== BANK) player(s, toId).money += amount;

  s.transfers.push({ seq: ++s.transferSeq, from: fromId, to: toId, amount, why });
  // Only ever a short tail: this is a list of what to animate, not a ledger.
  if (s.transfers.length > 8) s.transfers.shift();
}

function pay(s, p, amount, toId = null, why = "pays") {
  move(s, p.id, toId ?? BANK, amount, why);
}

function receive(s, p, amount, why = "sells") {
  move(s, BANK, p.id, amount, why);
}

/* ===================== value pool ===================== */

/** Lay out up to three values for an auction. Fewer late in the game. */
function layOut(s) {
  const out = [];
  for (let i = 0; i < 3 && s.pool.length; i++) out.push(take(s.rng, s.pool));
  return out;
}

/**
 * At the hammer the laid-out values are turned face down, shuffled and dealt
 * back into a row, and the piece goes onto the card at `at` in that row: the
 * 3rd for an ordinary auction or the opening's first, the 2nd for the opening's
 * second. The shuffle is where the luck is; the position is just where the
 * piece lands, which is what the table shows.
 *
 * The leftovers are RETURNED, not filed away -- the caller decides whether they
 * go back to the pool or carry over, because the opening's two auctions share
 * one set of three.
 */
function attachAt(s, pc, layout, at) {
  const row = shuffle(s.rng, layout);
  if (!row.length) { pc.value = FAKE; return { leftovers: [], row: 0, at: 0 }; }
  const i = Math.min(at, row.length - 1);
  pc.value = row.splice(i, 1)[0];
  return { leftovers: row, row: row.length + 1, at: i };
}

/**
 * A piece sold back to the bank is out of the game, and its value card goes
 * with it -- it is never laid out again, so each value turns up once. That
 * keeps the pool exactly as big as the bank: one value per piece still there,
 * and only one left when one piece is.
 */
function retireValue(s, pc) {
  if (pc.value !== null) s.gone.push(pc.value);
  pc.value = null;
}

/* ===================== lock ===================== */

const isLocked = (s, pc) => s.lock.pieceId === pc.id;

/** Pieces of other players that this player may act on. */
function targetablePieces(s, actorId) {
  return s.pieces.filter(
    (pc) => pc.status === "owned" && pc.ownerId !== actorId && !isLocked(s, pc)
  );
}

/** A Lock whose piece has left its owner comes back to that owner's hand. */
function lockFollows(s, pc, backToId) {
  if (s.lock.pieceId === pc.id) {
    s.lock.pieceId = null;
    s.lock.ownerId = backToId;
  }
}

/* ===================== views (hidden info choke point) ===================== */

/**
 * Whether the Eye shows this player the face-down values of the lot: bank
 * auctions only, and all of them -- the very last value included, which
 * nobody else ever sees.
 */
function eyeSees(s, lot, playerId) {
  return Boolean(lot && lot.kind === "bank" && s.eye.ownerId === playerId);
}

/**
 * THE one place hidden values are handed out. Everything an agent sees comes
 * from here. To make the game genuinely cheat-proof later, this is the function
 * that moves to the server.
 */
export function viewFor(s, playerId) {
  const me = player(s, playerId);
  return {
    youId: playerId,
    phase: s.phase,
    round: s.round,
    // Nobody's go, during the opening. The two opening auctions happen before
    // the first round does, and `turnIndex` is only sitting at zero waiting to
    // be set -- so reporting it as somebody's turn tells every screen that the
    // first player is up, all through an auction everybody is bidding in.
    activeId: s.phase === "opening" ? null : (s.players[s.turnIndex]?.id ?? null),
    activeName: s.phase === "opening" ? null : (s.players[s.turnIndex]?.name ?? null),
    bankCount: bankPieces(s).length,
    poolCount: s.pool.length,
    deckCount: s.deck.length,
    hasEye: s.eye.ownerId === playerId,
    holdsLock: s.lock.ownerId === playerId,
    lockedPieceId: s.lock.pieceId,
    // The lot under the hammer, as this player is allowed to see it. Guests
    // get it the same way they get everything else, so the bidding shows up on
    // every phone without any separate message.
    auction: s.auction ? {
      kind: s.auction.kind,
      pieceName: s.auction.pieceName,
      ownerId: s.auction.ownerId,
      ownerName: s.auction.ownerId ? player(s, s.auction.ownerId).name : null,
      shown: s.auction.shown.slice(),
      // Face-down values go to the Eye and nobody else.
      peeked: eyeSees(s, s.auction, playerId) ? s.auction.hidden.slice() : null,
      hiddenCount: s.auction.hidden.length,
      carried: s.auction.carried || false,
      high: s.auction.high,
      highName: s.auction.highName,
      highId: s.auction.highId,
      // Who is being waited on, by id as well as by name, so their seat can be
      // marked rather than only mentioned under the lot.
      turnId: s.auction.turnId,
      turnName: s.auction.turnName,
      said: s.auction.said,
      // Who has passed and not been asked again since, so their seat can be
      // greyed out rather than the pass going unseen.
      passed: s.auction.passed.slice(),
    } : null,
    // The card whoever's go it is has in their hand, so the table can hold it
    // up in the middle. Everybody sees the same one: there is nothing secret
    // about a card that is about to be played on them.
    inPlay: s.inPlay ? { ...s.inPlay } : null,
    // The last few movements of money, so the screen can show the notes going
    // across rather than a total quietly changing.
    transfers: s.transfers.slice(-4),
    // And the last few things anybody did, so it can show those too.
    events: s.events.slice(-8),
    you: {
      name: me.name,
      away: me.away,
      money: me.money,
      // your own pouches: always visible to you
      pieces: piecesOf(s, playerId).map((pc) => ({
        id: pc.id, name: pc.name, value: pc.value, locked: isLocked(s, pc),
      })),
      pileTop: topOfPile(s, me),
      // what Spy has shown you. Memory in the real game; the app never redisplays it.
      remembers: { ...me.knowledge },
      // The value a Spy has just shown you, for the screen to turn over once.
      spied: me.spied ? { ...me.spied } : null,
    },
    others: s.players.filter((p) => p.id !== playerId).map((p) => ({
      id: p.id,
      name: p.name,
      money: p.money,
      pileTop: topOfPile(s, p),
      away: p.away,
      hasEye: s.eye.ownerId === p.id,
      holdsLock: s.lock.ownerId === p.id,
      // piece NAMES only -- never values
      pieces: piecesOf(s, p.id).map((pc) => ({
        id: pc.id, name: pc.name, locked: isLocked(s, pc),
      })),
    })),
  };
}

/* ===================== auctions ===================== */

/**
 * Open-outcry bidding. The first bid may be any multiple of £50,000; every
 * raise after that is at least £50,000 more. Loops the bidders until everyone
 * except the leader has passed.
 */
async function runAuction(s, { bidders, pieceName, shown, hidden, kind, ownerId = null, carried = false, by = null }) {
  let high = 0;
  let winner = null;
  // Everybody who has passed since the last bid. It is over once that is
  // everybody still at the table but the leader.
  const passed = new Set();
  const settled = () => bidders.every((p) => p === winner || !here(p) || passed.has(p.id));
  let i = 0;
  let guard = 0;

  // Put the lot on the table. Everything here is public except `hidden`, which
  // viewFor only hands to whoever holds the Eye.
  s.auction = {
    kind, pieceName,
    // Whose piece is being sold out from under them, in a private auction.
    ownerId,
    // Values that were already on the table, left over from the opening's
    // first auction, rather than dealt fresh off the value deck.
    carried,
    shown: shown.slice(),
    hidden: hidden.slice(),
    high: 0,
    highName: null,
    highId: null,
    turnId: null,
    turnName: null,
    said: null,          // the last thing anybody did, for everyone to read
    passed: [],          // ids whose last answer was a pass, until they are asked again
  };

  // `kind` is taken on an event, so the sort of auction travels as its own name.
  // `by`: who put it up, in a private auction.
  emit(s, "lot", { auctionKind: kind, pieceName, ownerId, by });

  try {
    while (bidders.length) {
      if (guard++ > 2000) throw new Error("auction did not settle");
      // The leader has left the game, and their bid with them: from the start.
      if (winner?.away === "out") {
        log(s, `    ${winner.name} has left, so the bidding starts again`);
        high = 0;
        winner = null;
        passed.clear();
        Object.assign(s.auction, { high: 0, highName: null, highId: null, said: null, passed: [] });
      }
      if (settled()) break;
      const p = bidders[i % bidders.length];
      i++;
      if (p === winner || !here(p)) continue;              // never outbid yourself

      const minBid = high === 0 ? UNIT : high + UNIT;
      // What you can spend, and never more than £1,000,000 for one lot.
      const ceiling = Math.min(spendCeiling(p), MAX_BID);
      let amount = null;

      // Say whose turn it is before asking them, so the other screens show it
      // while they think rather than only once they have answered.
      s.auction.turnId = p.id;
      s.auction.turnName = p.name;
      s.auction.passed = s.auction.passed.filter((id) => id !== p.id);
      ping(s);

      if (ceiling >= minBid) {
        amount = (await p.agent.bid?.({
          view: viewFor(s, p.id),
          kind, pieceName,
          shownValues: shown,
          // the Eye sees what is face down in a bank auction
          hiddenValues: eyeSees(s, s.auction, p.id) ? hidden : null,
          currentHigh: high,
          minBid,
          maxBid: Math.floor(ceiling / UNIT) * UNIT,
        })) ?? null;
      }

      if (!here(p)) continue;                              // left while they were being asked

      if (amount != null) {
        if (amount < minBid || amount > ceiling || amount % UNIT !== 0) {
          throw new Error(`illegal bid ${amount} (min ${minBid}, ceiling ${ceiling})`);
        }
        high = amount;
        winner = p;
        passed.clear();
        s.auction.high = high;
        s.auction.highName = p.name;
        s.auction.highId = p.id;
        s.auction.said = { id: p.id, name: p.name, amount };
        emit(s, "bid", { who: p.id, amount });
        log(s, `    ${p.name} bids ${money(amount)}`);
      } else {
        passed.add(p.id);
        s.auction.said = { id: p.id, name: p.name, amount: null };
        s.auction.passed.push(p.id);
        emit(s, "pass", { who: p.id, able: ceiling >= minBid });
        log(s, `    ${p.name} ${ceiling >= minBid ? "passes" : "cannot bid"}`);
      }
    }
  } finally {
    s.auction = null;                     // the lot comes off the table
  }

  return { winner, high };
}

/** A bank auction: one random piece, up to three values, `open` of them face up. */
async function bankAuction(s, open, carriedLayout = null, at = 2, carries = false, carriedHow = "won") {
  const bankList = bankPieces(s);
  if (!bankList.length) return null;

  const pc = pick(s.rng, bankList);
  const layout = carriedLayout ?? layOut(s);
  const laidOut = layout.slice();
  // The last value of all is never turned up, whatever the card says (though
  // the Eye still sees it).
  const faceUpCount = layout.length === 1 ? 0 : Math.min(open, layout.length);
  const shown = layout.slice(0, faceUpCount);
  const hidden = layout.slice(faceUpCount);

  log(s, `Bank auction: ${pc.name} -- showing ${shown.map(valueLabel).join(", ") || "nothing"}` +
         (hidden.length ? ` (${hidden.length} face down)` : ""));

  const { winner, high } = await runAuction(s, {
    bidders: s.players.slice(),
        // How the values came to still be lying there: under a hammer ("won"),
    // or left exactly where they were because nobody bid ("nobid").
    pieceName: pc.name, shown, hidden, kind: "bank", carried: carriedLayout ? carriedHow : false,
  });

  if (!winner) {
    // In the opening's first auction the values stay on the table for the
    // second, so the screen turns them face down where they lie.
    emit(s, "nobid", { pieceName: pc.name, carries, count: layout.length });
    log(s, `  nobody bid -- ${pc.name} goes back to the bank`);
    return { pc, winner: null, leftovers: layout, laidOut };   // all of them are still spare
  }

  pay(s, winner, high, null, "wins");
  pc.status = "owned";
  pc.ownerId = winner.id;
  const { leftovers, row, at: landed } = attachAt(s, pc, layout, at);
  // `row` and `at` are face-down positions only: where the piece is laid.
  emit(s, "won", {
    who: winner.id, from: BANK, amount: high, pieceId: pc.id, pieceName: pc.name,
    row, at: landed,
    // The leftovers stay on the table for the next auction (the opening's).
    carries: carries && leftovers.length > 0,
  });
  log(s, `  ${winner.name} wins ${pc.name} for ${money(high)}`);
  return { pc, winner, leftovers, laidOut };
}

/* ===================== the opening ===================== */

export async function runOpening(s) {
  log(s, "--- Opening ---");

  // The pack is opened and the three decks laid out.
  await story(s, "deal");

  // One set of three values covers BOTH opening auctions.
  // Auction 1: all three face up. The piece takes the 3rd in the row.
  await story(s, "first");
  const first = await bankAuction(s, 3, null, 2, true);

  // Auction 2: nothing shown at all. It bids on whatever Auction 1 left --
  // two values if the piece sold, all three if nobody bid.
  const carried = first?.leftovers ?? null;
  const carriedCount = carried ? carried.length : 0;   // measure before it is drawn from
  // The piece takes the 2nd of what is left; the last goes back to the deck.
  await story(s, "second");
  const second = await bankAuction(s, 0, carried, 1, false, first?.winner ? "won" : "nobid");
  if (second?.leftovers) s.pool.push(...second.leftovers);   // the last one goes home

  // Recorded so the tests can prove the two auctions really did share one set.
  s.opening = {
    soldFirst: Boolean(first?.winner),
    soldSecond: Boolean(second?.winner),
    carriedCount,
    firstLaid: first?.laidOut ?? [],
    firstValue: first?.winner ? first.pc.value : null,
    secondLaid: second?.laidOut ?? [],
    secondValue: second?.winner ? second.pc.value : null,
    secondWinnerId: second?.winner?.id ?? null,
  };

  const starter = second?.winner ?? player(s, s.roomCreatorId);
  s.turnIndex = s.players.indexOf(starter);
  log(s, `${starter.name} starts the first round` +
         (second?.winner ? "" : " (nobody won the second auction)"));
  s.phase = "playing";
  await story(s, "begin", { who: starter.id });
}

/* ===================== the action deck ===================== */

function reshuffle(s) {
  const back = [];
  for (const p of s.players) {
    for (const card of p.pile) {
      if (!NEVER_RESHUFFLED.has(card.kind)) back.push(card);
    }
    p.pile = [];
  }
  s.deck = shuffle(s.rng, back);
  log(s, `Action deck reshuffled (${s.deck.length} cards -- Lock and Eye stay out)`);
}

function deal(s, p) {
  if (!s.deck.length) reshuffle(s);           // can happen mid-turn
  if (!s.deck.length) return null;            // nothing left anywhere
  const card = s.deck.pop();
  p.pile.push(card);
  return card;
}

/* ===================== playability ===================== */

/** Legal targets for a card, or [] if it cannot be played at all. */
function optionsFor(s, p, card) {
  switch (card.kind) {
    case "spy":
      return targetablePieces(s, p.id).map((pc) => ({ pieceId: pc.id, label: `spy ${pc.name}` }));

    case "trade": {
      const mine = piecesOf(s, p.id);
      if (!mine.length) return [];
      const out = [];
      for (const a of mine) {
        if (isLocked(s, a)) { /* you may still give away your own locked piece */ }
        for (const b of targetablePieces(s, p.id)) {
          out.push({ givePieceId: a.id, takePieceId: b.id, label: `give ${a.name}, take ${b.name}` });
        }
      }
      return out;
    }

    case "private_auction":
      return targetablePieces(s, p.id).map((pc) => ({ pieceId: pc.id, label: `auction ${pc.name}` }));

    case "buy_player":
      if (!canAfford(p, card.price)) return [];      // too deep in debt: the card is dead
      return targetablePieces(s, p.id).map((pc) => ({ pieceId: pc.id, label: `buy ${pc.name}` }));

    case "buy_bank":
      if (!canAfford(p, card.price)) return [];
      return bankPieces(s).length ? [{ label: "buy from the bank" }] : [];

    case "bank_auction":
      return bankPieces(s).length ? [{ label: "run the auction" }] : [];

    case "sell_bank":
    case "sell_fixed":
      return piecesOf(s, p.id).map((pc) => ({ pieceId: pc.id, label: `sell ${pc.name}` }));

    case "lock":
      return [{ label: "take the Lock" }];      // always playable: with no piece you hold it

    case "eye":
      return [{ label: "take the Eye" }];

    case "steal": {
      const out = [];
      if (s.lock.ownerId && s.lock.ownerId !== p.id) out.push({ what: "lock", label: "steal the Lock" });
      if (s.eye.ownerId && s.eye.ownerId !== p.id) out.push({ what: "eye", label: "steal the Eye" });
      return out;
    }

    default:
      return [];
  }
}

const canPlay = (s, p, card) => optionsFor(s, p, card).length > 0;

/* ===================== playing a card ===================== */

async function playCard(s, p, card) {
  const options = optionsFor(s, p, card);
  if (!options.length) {
    showing(s, p, card, "dead");
    emit(s, "skip", { who: p.id, name: card.name, dead: true });
    log(s, `  ${p.name}: ${card.name} cannot be played`);
    return;
  }

  // Which target? Asked once, before anything happens.
  const o = options.length === 1
    ? options[0]
    : (await p.agent.chooseOption?.({ view: viewFor(s, p.id), card, options })) ?? options[0];

  if (!here(p)) return;                     // left before saying

  // The card going down on the table, for everybody else's screen. `kind` is
  // the event's own word, so the card's kind travels under another name.
  emit(s, "card", { who: p.id, name: card.name, cardKind: card.kind });
  showing(s, p, card, "played");

  switch (card.kind) {
    case "spy": {
      const pc = piece(s, o.pieceId);
      p.knowledge[pc.id] = pc.value;
      emit(s, "spy", { who: p.id, from: pc.ownerId, pieceId: pc.id, pieceName: pc.name });
      // Only the spy's own screen gets the value, once, tied to this event.
      p.spied = { seq: s.eventSeq, pieceId: pc.id, pieceName: pc.name, value: pc.value };
      log(s, `  ${p.name} spies on ${player(s, pc.ownerId).name}'s ${pc.name}`);
      break;
    }

    case "trade": {
      const mine = piece(s, o.givePieceId);
      const theirs = piece(s, o.takePieceId);
      const otherId = theirs.ownerId;
      lockFollows(s, mine, p.id);          // your Lock never leaves you
      mine.ownerId = otherId;              // pieces move with their value cards
      theirs.ownerId = p.id;
      emit(s, "piece", { pieceId: mine.id, pieceName: mine.name, from: p.id, to: otherId, why: "trade", by: p.id, swapName: theirs.name });
      emit(s, "piece", { pieceId: theirs.id, pieceName: theirs.name, from: otherId, to: p.id, why: "trade", by: p.id, swapName: mine.name });
      log(s, `  ${p.name} trades ${mine.name} for ${theirs.name} with ${player(s, otherId).name}`);
      break;
    }

    case "private_auction": {
      const pc = piece(s, o.pieceId);
      const owner = player(s, pc.ownerId);
      log(s, `  ${p.name} forces a private auction of ${owner.name}'s ${pc.name}`);
      const { winner, high } = await runAuction(s, {
        bidders: s.players.filter((x) => x.id !== owner.id),   // the owner cannot bid
        pieceName: pc.name, shown: [], hidden: [], kind: "private",
        ownerId: owner.id, by: p.id,
      });
      if (!winner) { log(s, `    nobody bid -- ${owner.name} keeps it`); break; }
      pay(s, winner, high, owner.id, "wins");                          // money goes to the owner
      lockFollows(s, pc, owner.id);
      pc.ownerId = winner.id;
      emit(s, "won", {
        who: winner.id, from: owner.id, amount: high, pieceId: pc.id, pieceName: pc.name,
      });
      log(s, `    ${winner.name} takes it for ${money(high)}`);
      break;
    }

    case "bank_auction": {
      const r = await bankAuction(s, card.open);
      if (r?.leftovers) s.pool.push(...r.leftovers);   // every later auction stands alone
      break;
    }

    case "buy_player": {
      const pc = piece(s, o.pieceId);
      const owner = player(s, pc.ownerId);
      pay(s, p, card.price, owner.id, "buys");
      pc.ownerId = p.id;
      emit(s, "piece", { pieceId: pc.id, pieceName: pc.name, from: owner.id, to: p.id, why: "buy", price: card.price });
      log(s, `  ${p.name} buys ${pc.name} from ${owner.name} for ${money(card.price)}`);
      break;
    }

    case "buy_bank": {
      const pc = pick(s.rng, bankPieces(s));
      pay(s, p, card.price, null, "buys");
      pc.status = "owned";
      pc.ownerId = p.id;
      pc.value = s.pool.length ? take(s.rng, s.pool) : FAKE;   // blind: nothing laid out
      emit(s, "piece", { pieceId: pc.id, pieceName: pc.name, from: BANK, to: p.id, why: "bank" });
      log(s, `  ${p.name} buys ${pc.name} from the bank for ${money(card.price)}`);
      break;
    }

    case "sell_bank": {
      const pc = piece(s, o.pieceId);
      const amount = pc.value;
      receive(s, p, amount, "sells");
      // What the bank paid is what was under it: everybody sees the money.
      emit(s, "piece", { pieceId: pc.id, pieceName: pc.name, from: p.id, to: BANK, why: "sell", value: amount });
      lockFollows(s, pc, p.id);
      retireValue(s, pc);
      pc.status = "out"; pc.ownerId = null;
      log(s, `  ${p.name} sells ${pc.name} to the bank for ${valueLabel(amount)}`);
      break;
    }

    case "sell_fixed": {
      const pc = piece(s, o.pieceId);
      receive(s, p, card.price, "sells");
      emit(s, "piece", { pieceId: pc.id, pieceName: pc.name, from: p.id, to: BANK, why: "sell" });
      lockFollows(s, pc, p.id);
      retireValue(s, pc);
      pc.status = "out"; pc.ownerId = null;
      log(s, `  ${p.name} sells ${pc.name} for a flat ${money(card.price)}`);
      break;
    }

    case "lock":
      s.lock.inDeck = false;
      s.lock.ownerId = p.id;
      emit(s, "token", { who: p.id, what: "lock" });
      log(s, `  ${p.name} takes the Lock`);
      break;

    case "eye":
      s.eye.inDeck = false;
      s.eye.ownerId = p.id;
      emit(s, "token", { who: p.id, what: "eye" });
      log(s, `  ${p.name} takes the Eye`);
      break;

    case "steal": {
      if (o.what === "lock") {
        const from = player(s, s.lock.ownerId);
        s.lock.ownerId = p.id;
        s.lock.pieceId = null;              // comes off the piece; the piece stays put
        emit(s, "token", { who: p.id, what: "lock", from: from.id });
        log(s, `  ${p.name} steals the Lock from ${from.name}`);
      } else {
        const from = player(s, s.eye.ownerId);
        s.eye.ownerId = p.id;
        emit(s, "token", { who: p.id, what: "eye", from: from.id });
        log(s, `  ${p.name} steals the Eye from ${from.name}`);
      }
      break;
    }
  }
}

/**
 * Free action, own turn only: place the Lock on one of your pieces. Once it is
 * on a piece it stays there -- it only comes back to your hand when that piece
 * leaves you (sold or traded away) or the Lock is stolen, and then you may put
 * it straight down again on another piece, in the same turn.
 */
async function lockStep(s, p) {
  if (!here(p) || s.lock.ownerId !== p.id) return;
  if (s.lock.pieceId) return;                        // placed for good
  const mine = piecesOf(s, p.id);
  if (!mine.length) return;
  const options = mine.map((pc) => ({ pieceId: pc.id, label: pc.name }));
  const choice = (await p.agent.placeLock?.({ view: viewFor(s, p.id), options })) ?? null;
  if (!choice) return;
  const pc = piece(s, choice.pieceId);
  if (!pc || pc.ownerId !== p.id) return;
  s.lock.pieceId = pc.id;
  emit(s, "lockOn", { who: p.id, pieceId: pc.id, pieceName: pc.name });
  log(s, `  ${p.name} puts the Lock on ${pc.name}`);
}

/* ===================== turns ===================== */

/**
 * A card for `p`. A Steal with nobody else holding the Eye or the Lock is no
 * use to anybody, so it doesn't count: they see it, and are dealt another,
 * with whatever chance they had still to come.
 */
async function dealUseful(s, p) {
  let card = deal(s, p);
  while (card?.kind === "steal" && !canPlay(s, p, card)) {
    showing(s, p, card, "looking");
    // Asked as a first card that can't be played is: all they can do is draw.
    await p.agent.chooseCard?.({ view: viewFor(s, p.id), card, isFirst: true, playable: false });
    if (!here(p)) return card;
    showing(s, p, card, "skipped");
    emit(s, "skip", { who: p.id, name: card.name, again: true });
    log(s, `  ${p.name} has nobody to use ${card.name} on, and is dealt another`);
    card = deal(s, p);
  }
  return card;
}

export async function takeTurn(s) {
  // The screen may want the table to wait before the next go begins -- for
  // something done to you to be read -- so the next card is not drawn behind it.
  await s.hooks?.beforeTurn?.(s);
  clearAway(s);
  if (s.players.filter(here).length < 2) { finish(s, "everybody else has left"); return; }
  while (!here(s.players[s.turnIndex])) s.turnIndex = (s.turnIndex + 1) % s.players.length;
  const p = s.players[s.turnIndex];
  const next = () => { s.turnIndex = (s.turnIndex + 1) % s.players.length; };

  // The bank down to its last piece: whoever takes it ends the game. Said
  // once each time it comes to that -- a piece sold back to the bank makes it
  // two again, and then it can come down to one again.
  const left = bankPieces(s).length;
  if (left !== 1) s.lastTold = false;
  else if (!s.lastTold) {
    s.lastTold = true;
    await story(s, "last");
  }

  s.round++;
  // Said before anything else happens, so a phone can chime at its owner the
  // moment the table comes round to them.
  emit(s, "turn", { who: p.id, round: s.round });
  s.inPlay = null;                          // last turn's card is done with
  p.spied = null;                           // the look a Spy gave is over
  s.inPlayCard = null;
  log(s, `Round ${s.round}: ${p.name} (${money(p.money)})`);
  // Interest is only for a debt you began the turn with: the turn you go
  // under is not charged.
  const owedAtStart = p.money < 0;

  const first = await dealUseful(s, p);
  if (!here(p)) return next();
  let chosen = first;

  if (first) {
    // Up on the table before they are asked, so it is readable for exactly as
    // long as they take over it rather than for the instant afterwards.
    showing(s, p, first, "looking");
    let want = (await p.agent.chooseCard?.({
      view: viewFor(s, p.id), card: first, isFirst: true,
      playable: canPlay(s, p, first),
    })) ?? "play";
    if (!here(p)) return next();            // left with the card in their hand
    // The first card cannot be let go: play it or draw another.
    if (want === "decline") want = "draw";

    if (want === "draw") {
      showing(s, p, first, "skipped");
      emit(s, "skip", { who: p.id, name: first.name, again: true });
      log(s, `  ${p.name} passes on ${first.name} and draws again`);
      chosen = await dealUseful(s, p);      // no going back to the first
      if (!here(p)) return next();
    }
  }

  if (chosen && chosen !== first) {
    showing(s, p, chosen, "looking");
    const want2 = (await p.agent.chooseCard?.({
      view: viewFor(s, p.id), card: chosen, isFirst: false,
      playable: canPlay(s, p, chosen),
    })) ?? "play";
    if (!here(p)) return next();
    if (want2 !== "play") {
      showing(s, p, chosen, "skipped");
      emit(s, "skip", { who: p.id, name: chosen.name, again: false });
      log(s, `  ${p.name} declines ${chosen.name}`);
      chosen = null;
    }
  }

  if (chosen) await playCard(s, p, chosen);

  await lockStep(s, p);

  // The game stops the moment the bank empties -- no interest on that turn.
  if (!bankPieces(s).length) { finish(s, "the bank's last piece has gone"); return; }

  if (owedAtStart && p.money < 0 && here(p)) {
    move(s, p.id, BANK, INTEREST, "interest");
    emit(s, "interest", { who: p.id, amount: INTEREST });
    log(s, `  interest: ${p.name} is now ${money(p.money)}`);
  }

  if (isDeadlocked(s)) { finish(s, "everybody is bust -- no piece can ever leave the bank"); return; }

  next();
}

/**
 * Everybody bust.
 *
 * A piece can only leave the bank by being won at auction or bought, and both
 * need money. A player below -£450,000 cannot even bid the minimum £50,000, and
 * a player who owns no piece has no way left to earn. So if every player is in
 * that state at once, the bank can never empty, the game can never end, and
 * interest just grinds on for ever. Dani's rules don't cover this, because they
 * assume somebody can always still buy something.
 */
function isDeadlocked(s) {
  if (!bankPieces(s).length) return false;
  if (s.pieces.some((pc) => pc.status === "owned")) return false;   // a piece could still be sold
  return s.players.filter(here).every((p) => spendCeiling(p) < UNIT);
}

/* ===================== end ===================== */

function finish(s, why) {
  clearAway(s);
  s.phase = "finished";
  s.over = true;
  emit(s, "over", { why });
  log(s, `--- Game over: ${why} ---`);
  // Anybody out of it has no score.
  s.scores = s.players
    .filter((p) => p.away !== "out")
    .map((p) => {
      const held = piecesOf(s, p.id);
      const pieceTotal = held.reduce((t, pc) => t + pc.value, 0);
      return {
        id: p.id, name: p.name, cash: p.money, pieceTotal,
        total: p.money + pieceTotal,
        pieces: held.map((pc) => `${pc.name} (${valueLabel(pc.value)})`),
        // The same, for the table to turn over one by one at the reckoning.
        held: held.map((pc) => ({ id: pc.id, name: pc.name, value: pc.value })),
      };
    })
    .sort((a, b) => a.total - b.total);          // last place first, for the reveal
  const top = s.scores.at(-1).total;
  s.winners = s.scores.filter((x) => x.total === top).map((x) => x.name);
  for (const sc of s.scores) log(s, `  ${sc.name}: ${money(sc.total)}`);
  log(s, `Winner: ${s.winners.join(" & ")}`);
}

/* ===================== driver ===================== */

export async function playGame(opts) {
  const s = createGame(opts);
  await runOpening(s);
  let guard = 0;
  while (!s.over) {
    if (guard++ > 5000) throw new Error("game did not end");
    await takeTurn(s);
  }
  return s;
}

export { bankPieces, piecesOf, player, piece, spendCeiling, money };

/* ===================== AGENT API =====================

  bid({ view, kind, pieceName, shownValues, hiddenValues, currentHigh, minBid, maxBid })
      -> a multiple of £50,000 between minBid and maxBid, or null to pass.
         hiddenValues is null unless this player holds the Eye (bank auctions only).

  chooseCard({ view, card, isFirst, playable })
      -> "play" | "draw" (first card only) | "decline" (second card only;
         a first card turned down is drawn past, never let go)

  chooseOption({ view, card, options })  -> one of options

  placeLock({ view, options })           -> one of options, or null to hold it back

====================================================== */
