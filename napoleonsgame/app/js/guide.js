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

import * as pause from "./pause.js?v=a8bbc89";
import * as sound from "./sound.js?v=a8bbc89";
import { head } from "./heads.js?v=a8bbc89";

let on = false;
const said = new Set();
let chain = Promise.resolve();

/** Whether this game is a guided one. */
export const active = () => on;

export function setup({ on: wanted = false } = {}) {
  on = Boolean(wanted) && !globalThis.__DANI_FAST__ && Boolean(globalThis.document?.body);
}

/** A guided game played to the end, or skipped: the next one is not a first game. */
export function learned() {
  try { localStorage.setItem("dani_learn", "no"); } catch { /* private window */ }
}

/**
 * Say `lines`, one bubble each, unless `topic` has been said already this
 * game. The table is held from now until the last one has been tapped away,
 * so nothing moves on while they wait their turn. Resolves when they have.
 */
export function say(topic, lines, opts) {
  if (!on || said.has(topic) || !lines?.length) return chain;
  said.add(topic);
  // In the one line everything to be read waits in (pause.js), so he never
  // talks over something done to you, or your Spy's look.
  chain = pause.turn(() => (on ? talk(lines, opts) : null));
  return chain;
}

/**
 * Napoleon with something to say whether or not this is a guided game: a
 * general come to the table, or a word about a review. `opts.action`, a
 * `{ label, run }`, puts a button under the last line. `guest`, a general,
 * is drawn large on the table under him while he introduces them.
 */
export function announce(lines, opts) {
  if (!lines?.length || globalThis.__DANI_FAST__ || !globalThis.document?.body) return Promise.resolve();
  return pause.turn(() => talk(lines, opts));
}

/** What he has said so far and whether he is still talking, for a game picked up again (resume.js). */
export const state = () => ({ on, said: [...said] });
export function restore(was) {
  if (!was) return;
  setOn(was.on);
  for (const topic of was.said ?? []) said.add(topic);
}

/** Turned on or off in the middle of a game, from the table's settings. */
export function setOn(wanted) {
  on = Boolean(wanted) && !globalThis.__DANI_FAST__ && Boolean(globalThis.document?.body);
}

/* ---------------- what he says ---------------- */

/** Before the pack is opened: what the evening is about, briefly. */
export const intro = () => say("intro", [
  "Welcome to Napoleon's Game. Let me show you around the table.",
  "Pieces come up for auction. Bid to win them.",
  "Every piece hides a value card. Only its owner sees it.",
  "At the end, your money plus your pieces' values is your score. The highest wins.",
], { skip: true });

/** After each chapter's title card. */
const STORY = {
  first: [
    "The first auction: a piece, and three values laid face up beside it.",
    "The piece will be worth one of the three, but nobody knows which.",
  ],
  second: [
    "The second auction now. The 2 remaining values from the first auction are used.",
  ],
  begin: [
    "Now we take turns. On your go, you draw an action card.",
    "When the bank has sold all 8 pieces, the game is over.",
  ],
  last: [
    "One piece left in the bank. Whoever takes it ends the game.",
  ],
  over: [
    "The reckoning: every value is turned over and added to its owner's money.",
  ],
};

export const story = (what) => say(`story:${what}`, STORY[what]);


/** Your first bid. */
export const bid = () => say("bid", [
  "Your bid. Drag the slider, then tap Bid.",
]);

/** Your first action card. */
export const yourCard = () => say("your-card", [
  "Tap a card to find out how it works.",
  "If you choose to draw another card, you won't be able to play the first one anymore.",
]);

/** Where to put the Lock. */
export const lockPlace = () => say("lock-place", [
  "Tap one of your pieces to put the Lock on it, or keep it back for later.",
]);

/** The first piece you win. */
export const won = () => say("won", [
  "It's yours! Its value is shown under it, to you alone.",
]);

/** The first piece somebody else wins: your own notes on it. */
export const markers = () => say("markers", [
  "If you suspect the value of someone's piece, tap it to add a marker.",
]);

/**
 * The overdraft, said when it starts to matter: a lot coming up while you
 * are under £500k, or the moment you go into debt, whichever comes first.
 */
export const overdraft = () => say("overdraft", [
  "You may bid more than you have, up to £1m into debt. But debt costs interest.",
]);

/** The first time debt costs you. */
export const debt = () => say("debt", [
  "In debt at the end of your go? That costs £50k in interest, every go.",
  "Win money back, or sell a piece, to climb out.",
]);

/* ---------------- drawing him ---------------- */

/** Napoleon himself: his head in plain white, facing the bubble he talks in. */
export const FIGURE = head("napoleon", { cls: "guide-man" });

/**
 * The lines, one bubble at a time. A tap (anywhere), Space or Enter goes on;
 * a discreet "Back", or a swipe to the right, goes back a line, and a swipe
 * to the left goes on. With `skip`, the first bubble also offers "Skip
 * instructions", which quiets him for the rest of the game.
 */
function talk(lines, { skip = false, action = null, guest = null } = {}) {
  return new Promise((resolve) => {
    const doc = globalThis.document;
    if (!doc?.body) { resolve(); return; }
    const layer = doc.createElement("div");
    layer.className = "guide" + (guest || action ? " announcing" : skip ? " opening" : "");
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
    const foot = doc.createElement("div");
    foot.className = "guide-foot";
    const back = doc.createElement("button");
    back.type = "button";
    back.className = "guide-link guide-back";
    back.textContent = "‹ Back";
    const skipBtn = doc.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "guide-link guide-skip";
    skipBtn.textContent = "Skip instructions";
    const on_ = doc.createElement("p");
    on_.className = "tap-on";
    on_.textContent = "Tap to continue";
    // Something to do once he has said it (a review): a button on the last line.
    const act = doc.createElement("button");
    act.type = "button";
    act.className = "btn guide-act";
    act.textContent = action?.label ?? "";
    foot.append(back, skipBtn, on_);
    bubble.append(text);
    if (action) bubble.append(act);
    // Him, what he says, and under it, on the table itself, the ways on.
    who.append(bubble, foot);
    // Somebody he is introducing: their head, large, in outline, in the lower middle.
    if (guest) {
      const them = doc.createElement("div");
      them.className = "guide-guest";
      them.innerHTML = head(guest.id, { label: guest.name, line: true });
      layer.append(them);
    }
    layer.append(who);
    doc.body.append(layer);

    let i = 0;
    let off = null;
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      off?.();
      layer.classList.add("out");
      setTimeout(() => { layer.remove(); resolve(); }, 320);
    };
    const go = (to) => {
      if (over || to < 0) return;
      sound.page();
      if (to >= lines.length) { finish(); return; }
      i = to;
      show();
    };
    const show = () => {
      off?.();
      text.textContent = lines[i];
      back.hidden = i === 0;
      skipBtn.hidden = !(skip && i === 0);
      act.hidden = !action || i !== lines.length - 1;
      bubble.classList.remove("next");
      void bubble.offsetWidth;                  // so each line comes up afresh
      bubble.classList.add("next");
      off = pause.dismissible(layer, () => go(i + 1), {
        after: i === 0 ? 450 : 250,
        // A swipe ends in a click too: that one is not a tap.
        ignore: () => Date.now() - swiped < 400,
      });
    };

    back.addEventListener("click", (ev) => { ev?.stopPropagation?.(); go(i - 1); });
    act.addEventListener("click", (ev) => {
      ev?.stopPropagation?.();
      sound.page();
      finish();
      setTimeout(() => action?.run?.(), 340);
    });
    skipBtn.addEventListener("click", (ev) => {
      ev?.stopPropagation?.();
      sound.page();
      on = false;                               // nothing more from him this game
      learned();                                // nor by himself in the next
      finish();
    });

    // Swiped: right for the line before, left for the next.
    let x0 = null;
    let swiped = 0;
    layer.addEventListener("pointerdown", (ev) => { x0 = ev.clientX; });
    layer.addEventListener("pointerup", (ev) => {
      if (x0 == null) return;
      const dx = ev.clientX - x0;
      x0 = null;
      if (Math.abs(dx) < 40) return;
      swiped = Date.now();
      go(dx > 0 ? i - 1 : i + 1);
    });

    show();
  });
}
