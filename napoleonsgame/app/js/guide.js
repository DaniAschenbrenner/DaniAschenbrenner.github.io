/**
 * Napoleon, showing a newcomer round the table.
 *
 * A first game against the computer (picked on the front page) has him at
 * your elbow: a small line drawing in the corner of the table, in the white
 * of the deck's own drawings, who says what you need to know at the moment
 * it matters -- the auction when the first lot comes up, the cards when the
 * first is drawn, each kind of card the first time it turns up -- in short
 * lines, one at a time. While he is talking the table waits (pause.js), and a
 * tap, a click, Space or Enter is "go on".
 *
 * Each thing is said once a game. Nothing here knows the rules: what he says
 * is written below, checked against RULES.md.
 */

import * as pause from "./pause.js";
import * as sound from "./sound.js";

let on = false;
const said = new Set();
let chain = Promise.resolve();

/** Whether this game is a guided one. */
export const active = () => on;

export function setup({ on: wanted = false } = {}) {
  on = Boolean(wanted) && !globalThis.__DANI_FAST__ && Boolean(globalThis.document?.body);
}

/** A guided game played to the end: the next one is not a first game. */
export function learned() {
  try { localStorage.setItem("dani_learn", "no"); } catch { /* private window */ }
}

/**
 * Say `lines`, one bubble each, unless `topic` has been said already this
 * game. The table is held from now until the last one has been tapped away,
 * so nothing moves on while they wait their turn. Resolves when they have.
 */
export function say(topic, lines) {
  if (!on || said.has(topic) || !lines?.length) return chain;
  said.add(topic);
  // In the one line everything to be read waits in (pause.js), so he never
  // talks over something done to you, or your Spy's look.
  chain = pause.turn(() => talk(lines));
  return chain;
}

/* ---------------- what he says ---------------- */

/** Before the pack is opened: what the evening is about, briefly. */
export const intro = () => say("intro", [
  "Bonjour! I'm Napoleon. Let me show you round the table.",
  "Pieces come up for auction. Bid to win them.",
  "Every piece hides a value card. Only its owner sees it.",
  "You may bid more than you have, up to £1m into debt. But debt costs interest.",
  "At the end, your money plus your pieces' values is your score. The highest wins.",
]);

/** After each chapter's title card. */
const STORY = {
  first: [
    "The first auction: a piece, and three values laid face up beside it.",
    "The piece will be worth one of the three, but nobody knows which.",
  ],
  second: [
    "Now a blind auction: the values left over stay face down.",
  ],
  begin: [
    "Now we take turns. On your go, you draw an action card.",
    "When the bank runs out of pieces, the game is over.",
  ],
  last: [
    "One piece left in the bank. Whoever takes it ends the game.",
  ],
  over: [
    "The reckoning: every value is turned over and added to its owner's money.",
  ],
};

export const story = (what) => say(`story:${what}`, STORY[what]);

/** Each kind of action card, the first time it is seen, yours or anybody's. */
const CARDS = {
  bank_auction: ["A Bank Auction: a piece from the bank, with three values beside it. Some face up, some down."],
  private_auction: ["A Private Auction sells another player's piece. Its owner can't bid, and the money goes to them."],
  spy: ["Spy: look at the value under someone else's piece. Remember it, it won't be shown again."],
  trade: ["Trade: swap one of your pieces for one of theirs. They can't say no."],
  lock: ["The Lock: put it on one of your pieces, and nobody can spy on it, trade, buy or auction it."],
  eye: ["The Eye: whoever holds it sees the face-down values in every bank auction."],
  steal: ["Steal takes the Eye or the Lock from another player."],
  buy_player: ["Buy a piece from another player for the price on the card. They can't refuse."],
  buy_bank: ["Buy the bank's next piece for the price on the card. Its value goes in the pouch, for your eyes only."],
  sell_bank: ["Sell one of your pieces to the bank, for the value under it. A Fake raises nothing."],
  sell_fixed: ["Sell one of your pieces to the bank for the price on the card, whatever it is really worth."],
};

export const card = (kind) => say(`card:${kind}`, CARDS[kind]);

/** Your first bid. */
export const bid = () => say("bid", [
  "Your bid. Drag the slider, then tap Bid.",
  "Not for you? Tap Pass. Bids go round until everyone else has passed.",
]);

/** Your first action card. */
export const yourCard = () => say("your-card", [
  "Your go. Tap the card to read it close up.",
  "Play it, or draw another. A second card must be played or let go.",
]);

/** Somebody else's first go. */
export const theirGo = () => say("their-go", [
  "Each player's card is held up in the middle while they decide.",
]);

/** Where to put the Lock. */
export const lockPlace = () => say("lock-place", [
  "Tap one of your pieces to put the Lock on it, or keep it back for later.",
]);

/** The first piece you win. */
export const won = () => say("won", [
  "It's yours! Its value is shown under it, to you alone.",
  "Tap any card on the table to see it close up.",
]);

/** The first time debt costs you. */
export const debt = () => say("debt", [
  "In debt at the end of your go? That costs £50k in interest, every go.",
  "Win money back, or sell a piece, to climb out.",
]);

/* ---------------- drawing him ---------------- */

/**
 * Napoleon, as one of the deck's own cards: a black silhouette on white,
 * in profile and facing the bubble he talks in. The hat worn side on, a wide
 * half-moon with a point fore and aft; the forelock under its brim; the
 * straight nose; the high collar up to the jaw; the bust cut off in a curve.
 */
const FIGURE = `
<svg class="guide-man" viewBox="0 0 100 140" aria-hidden="true">
  <rect width="100" height="140" rx="5" fill="#fff"/>
  <path fill="#111" transform="translate(1 -7)" d="M87.6 57.6
    C81 55.6 75 54.8 70.6 54.9
    C70.6 56 70.2 57.2 69.2 58
    C68.8 58.3 68.3 58.4 67.9 58.4
    L67.8 58.8
    C68.1 59.4 68.3 59.9 68.2 60.5
    C68 61.2 67.8 61.7 67.9 62.3
    C69.6 64.6 71.6 67 73.2 69.2
    C73.8 70 73.6 70.9 72.8 71.2
    C71.9 71.5 70.9 71.6 70.1 71.8
    C70.3 72.6 70.7 73.4 70.6 74
    C70.4 74.4 69.8 74.6 69.7 74.9
    C70.2 75.2 70.4 75.7 70.1 76.2
    C69.8 76.8 69.2 77.2 68.8 77.8
    C68.6 78.4 68.8 78.9 69.2 79.4
    C69.8 80.4 69.9 82 69.4 83.2
    C68.8 84.6 67.4 85.4 65.6 85.6
    C64.4 85.8 63.4 86.2 63 86.8
    L66.4 86.4
    L67.8 94
    C72.8 97.6 76.4 104 77.4 111.6
    C78.2 117 77.8 122.6 77 128
    C58 132.6 30 132.6 10 126
    C10.6 118 13 110.6 20 103.6
    C25 98.6 29.6 93 31.6 86.6
    C32.2 84.6 33 83.2 34.2 82
    C30.4 79.6 27.8 75.8 27 71
    C26.4 66.4 27.6 59.6 29.6 55.2
    C22.6 55.2 15.6 56.4 9.8 58.6
    C8.8 59 8.2 58.2 8.8 57.4
    C14 49 27 29.6 48 29
    C69 28.4 82 47 88.6 56.4
    C89 57.2 88.4 57.8 87.6 57.6Z"/>
</svg>`;

/** The lines, one bubble at a time, each waiting for its tap. */
function talk(lines) {
  return new Promise((resolve) => {
    const doc = globalThis.document;
    if (!doc?.body) { resolve(); return; }
    const layer = doc.createElement("div");
    layer.className = "guide";
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-live", "assertive");
    layer.setAttribute("aria-label", "Napoleon");
    const who = doc.createElement("div");
    who.className = "guide-who";
    who.innerHTML = FIGURE;
    const bubble = doc.createElement("div");
    bubble.className = "guide-bubble";
    const text = doc.createElement("p");
    text.className = "guide-text";
    const on_ = doc.createElement("p");
    on_.className = "tap-on";
    on_.textContent = "Tap to continue";
    bubble.append(text, on_);
    who.append(bubble);
    layer.append(who);
    doc.body.append(layer);

    let i = 0;
    const show = () => {
      text.textContent = lines[i];
      bubble.classList.remove("next");
      void bubble.offsetWidth;                  // so each line comes up afresh
      bubble.classList.add("next");
      pause.dismissible(layer, () => {
        sound.page();
        i += 1;
        if (i < lines.length) { show(); return; }
        layer.classList.add("out");
        setTimeout(() => { layer.remove(); resolve(); }, 320);
      }, { after: i === 0 ? 450 : 250 });
    };
    show();
  });
}
