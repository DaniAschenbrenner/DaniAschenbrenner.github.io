/**
 * Card data for Dani's Game.
 * Every count here comes straight from RULES.md and must stay in step with it.
 */

/* ---------------- Auction pieces (8) ---------------- */

export const PIECES = [
  "Napoleon's Sword",
  "R2D2 Screen Unit",
  "Shackleton's Compass",
  "Titanic's Violin",
  "Penny Lane Sign",
  "Ali's Gloves",
  "Da Vinci's Codex",
  "Antoinette's Shoe",
];

/** The printed art for each piece, in assets/cards/. */
const PIECE_ART = {
  "Napoleon's Sword": "piece-sword",
  "R2D2 Screen Unit": "piece-r2d2",
  "Shackleton's Compass": "piece-compass",
  "Titanic's Violin": "piece-violin",
  "Penny Lane Sign": "piece-penny-lane",
  "Ali's Gloves": "piece-gloves",
  "Da Vinci's Codex": "piece-codex",
  "Antoinette's Shoe": "piece-shoe",
};

/* ---------------- Value cards (8) ---------------- */
/** Fake is a real card worth nothing. */
export const FAKE = 0;

export const VALUES = [1_000_000, 750_000, 600_000, 500_000, 400_000, 300_000, 150_000, FAKE];

/**
 * How the amounts are written everywhere -- on the cards, in your hand and in
 * the log. Short, the way they get said out loud: £50k, £750k, £1m, £1.35m.
 *
 * Every amount in the game is a multiple of £50,000, so the thousands are
 * always whole and the millions never need more than two decimal places.
 */
export function money(n) {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a === 0) return "£0";
  if (a < 1_000_000) return `${sign}£${a / 1000}k`;
  return `${sign}£${Number((a / 1_000_000).toFixed(2))}m`;
}

export function valueLabel(v) {
  return v === FAKE ? "Fake" : money(v);
}

/* ---------------- Money ---------------- */

export const CASH = { 500_000: 8, 100_000: 16, 50_000: 8 };

/** Smallest unit of money, so also the smallest bid and smallest raise. */
export const UNIT = 50_000;

/** Each player's opening stake: 1x500k + 3x100k + 1x50k. */
export const STARTING_CASH = 850_000;

/** How far below zero a player may *choose* to go. Interest can push past it. */
export const OVERDRAFT = 1_000_000;

export const INTEREST = 50_000;

/** The most anybody may bid for one lot: the dearest value card there is. */
export const MAX_BID = 1_000_000;

/* ---------------- Action cards (24) ---------------- */

/**
 * `kind` drives the engine. `n` is how many of that card exist.
 * In Dani's original list "Auction" and "Wild Card" were group headings,
 * not cards -- the counts below add up to exactly 24 without them.
 */
export const ACTIONS = [
  { kind: "bank_auction", open: 1, n: 1, name: "Bank Auction 1/3 Open", img: "action-bank-1",
    help: "One piece comes up from the bank and everyone bids. Three values are dealt face down; one is turned face up. When the hammer falls, one of the three goes into the winner's pouch; the other two go back to the bank." },
  { kind: "bank_auction", open: 2, n: 2, name: "Bank Auction 2/3 Open", img: "action-bank-2",
    help: "One piece comes up from the bank and everyone bids. Three values are dealt face down; two are turned face up. When the hammer falls, one of the three goes into the winner's pouch; the other two go back to the bank." },
  { kind: "bank_auction", open: 3, n: 1, name: "Bank Auction 3/3 Open", img: "action-bank-3",
    help: "One piece comes up from the bank and everyone bids. All three values are turned face up, so its value is one of three known amounts. The winner gets one of them in the pouch." },

  { kind: "private_auction", n: 2, name: "Private Auction", img: "action-private",
    help: "Pick another player's piece and auction it. They can't refuse, and there is no reserve. Only the other players bid, and the money goes to the owner. If nobody bids, they keep it. Blocked by the Lock." },

  { kind: "spy", n: 1, name: "Spy", img: "action-spy",
    help: "Look at the value card under one other player's piece. Remember it: the app won't show it again. Blocked by the Lock." },
  { kind: "trade", n: 2, name: "Trade", img: "action-trade",
    help: "Swap one of your pieces for one of another player's. You choose both, and they can't say no. Each piece keeps its value card. Blocked by the Lock." },
  { kind: "lock", n: 1, name: "The Lock", img: "action-lock",
    help: "Put the Lock on one of your pieces. Nobody can spy on it, trade for it, buy it or auction it. It stays on that piece until the piece is sold or traded away, or someone plays Steal; then it comes back to you to place again." },
  { kind: "eye", n: 1, name: "The Eye", img: "action-eye",
    help: "Keep the Eye. In every bank auction you see the face-down values too, until somebody steals it." },
  { kind: "steal", n: 2, name: "Steal Eye or Lock", img: "action-steal",
    help: "Take the Eye or the Lock from another player. Stealing the Lock frees the piece under it, but you don't get the piece." },

  { kind: "buy_player", price: 500_000, n: 1, name: `Buy Piece from Player for ${money(500_000)}`, img: "action-buy-player-500000",
    help: "Buy one of another player's pieces for £500k, paid to them. They can't refuse. Blocked by the Lock." },
  { kind: "buy_player", price: 450_000, n: 1, name: `Buy Piece from Player for ${money(450_000)}`, img: "action-buy-player-450000",
    help: "Buy one of another player's pieces for £450k, paid to them. They can't refuse. Blocked by the Lock." },
  { kind: "buy_player", price: 400_000, n: 1, name: `Buy Piece from Player for ${money(400_000)}`, img: "action-buy-player-400000",
    help: "Buy one of another player's pieces for £400k, paid to them. They can't refuse. Blocked by the Lock." },

  { kind: "buy_bank", price: 400_000, n: 1, name: `Buy Piece from the Bank for ${money(400_000)}`, img: "action-buy-bank-400000",
    help: "Pay the bank £400k for the next piece. A value card goes straight into its pouch, unseen by anyone but you." },
  { kind: "buy_bank", price: 350_000, n: 1, name: `Buy Piece from the Bank for ${money(350_000)}`, img: "action-buy-bank-350000",
    help: "Pay the bank £350k for the next piece. A value card goes straight into its pouch, unseen by anyone but you." },
  { kind: "buy_bank", price: 300_000, n: 1, name: `Buy Piece from the Bank for ${money(300_000)}`, img: "action-buy-bank-300000",
    help: "Pay the bank £300k for the next piece. A value card goes straight into its pouch, unseen by anyone but you." },

  { kind: "sell_bank", n: 3, name: "Sell Piece to the Bank", img: "action-sell-bank",
    help: "Sell one of your pieces to the bank for the value in its pouch. A Fake raises nothing." },
  { kind: "sell_fixed", price: 300_000, n: 1, name: `Sell Piece for ${money(300_000)}`, img: "action-sell-300000",
    help: "Sell one of your pieces to the bank for £300k, whatever it is really worth. It leaves the game." },
  { kind: "sell_fixed", price: 400_000, n: 1, name: `Sell Piece for ${money(400_000)}`, img: "action-sell-400000",
    help: "Sell one of your pieces to the bank for £400k, whatever it is really worth. It leaves the game." },
];

/** The Lock and the Eye leave the deck for good once played. */
export const NEVER_RESHUFFLED = new Set(["lock", "eye"]);

/** Expand ACTIONS into one entry per physical card. */
export function buildActionDeck() {
  const deck = [];
  let id = 0;
  for (const a of ACTIONS) {
    for (let i = 0; i < a.n; i++) {
      const { n, help, ...rest } = a;   // the help text stays here, not in every saved game
      deck.push({ id: `a${id++}`, ...rest });
    }
  }
  return deck;
}

/* ---------------- Art ---------------- */

const ART = "assets/cards/";
export const cardArt = {
  piece: (name) => `${ART}${PIECE_ART[name] ?? "back-piece"}.png`,
  value: (v) => `${ART}value-${v === FAKE ? "fake" : v}.png`,
  action: (card) => `${ART}${card.img ?? "back-action"}.png`,
  // piece, value, action. Each back carries its deck's mark in the middle --
  // the play mark, the price tag, the sword off the sword piece (made by
  // tools/back-piece.mjs) -- rather than small in the corners.
  back: (what) => `${ART}back-${what}.svg`,
  // The other side of a piece: its story, in the deck's own lettering.
  story: (name) => `${ART}${PIECE_ART[name] ?? "back-piece"}${PIECE_ART[name] ? "-story" : ""}.png`,
};

/** The design for a card, by the name the table knows it by. */
export function actionByName(name) {
  return ACTIONS.find((a) => a.name === name) ?? null;
}

/** The instructions for an action card (a dealt card or an ACTIONS entry). */
export function actionHelp(card) {
  const name = typeof card === "string" ? card : card?.name;
  return ACTIONS.find((a) => a.name === name)?.help ?? "";
}

export const ACTION_DECK_SIZE = ACTIONS.reduce((s, a) => s + a.n, 0);
