/**
 * The cards themselves, as the printed deck draws them.
 *
 * Every card is a picture from assets/cards/ (made from the designer's PDF by
 * tools/cards-from-pdf.mjs), drawn at the picture's own shape and never
 * stretched. Every card has two sides, so any of them can be turned over: a
 * `.card` holds a `.card-inner` that turns, with the face on one side of it
 * and the back on the other.
 *
 * Cash and values are the exceptions to "every card is a picture": each is a
 * plain card with its amount lettered on, short and large, so it can be read
 * across the table -- £850k, £1m.
 */

import { cardArt, actionByName, money, FAKE, PIECES, ACTIONS } from "./engine/cards.js?v=a8bbc89";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

const div = (cls, text) => el("div", cls, text);

/**
 * An amount said the short way, lettered into `node` with a little air either
 * side of the figures: £ 850 k. The figures are drawn close together so they
 * read as one number (see --num-track), which pulls the £ and the k or m in
 * against them too; the stylesheet spaces those back out (.m-cur, .m-unit).
 * Anything that is not an amount -- FAKE -- is lettered as it is.
 */
export function amountInto(node, text) {
  const m = /^(-?£)([\d.]+)([km]?)$/.exec(String(text));
  node.textContent = m ? "" : text;
  if (!m) return node;
  node.append(el("span", "m-cur", m[1]), m[2]);
  if (m[3]) node.append(el("span", "m-unit", m[3]));
  return node;
}

function picture(src, cls = "") {
  const img = el("img", cls);
  img.src = src;
  img.alt = "";
  img.draggable = false;
  img.decoding = "async";
  return img;
}

/**
 * A card with two sides. `front` may be null for a card nobody here is allowed
 * to see the face of: then there is no face in the page at all, only the back
 * twice, so a face-down value cannot be read out of the page by anybody.
 */
function twoSided(front, back, cls, { down = false, label = "" } = {}) {
  const card = div("card " + cls + (down ? " down" : ""));
  const inner = div("card-inner");
  const face = div("side side-face");
  // A face is a picture, or (a value card) something already drawn.
  if (front && typeof front === "object") {
    face.className += " " + (front.className ?? "");
    face.append(...front.children);
  } else {
    face.append(picture(front ?? back));
  }
  const rear = div("side side-back");
  rear.append(picture(back));
  inner.append(face, rear);
  card.append(inner);
  // What it says, for anything that cannot see the picture.
  if (label) card.append(el("span", "sr-only", label));
  return card;
}

const join = (...parts) => parts.filter(Boolean).join(" ");

/**
 * What a card is, written on it, so a tap anywhere on the table can show it
 * close up without being told: `look` is piece, value, action or cash.
 */
function tag(card, data) {
  if (card.dataset) for (const [k, v] of Object.entries(data)) if (v != null) card.dataset[k] = String(v);
  return card;
}

/**
 * A piece. With `story`, its back is the story the printed card tells on its
 * other side, rather than the plain back the table shows: for a close look.
 */
export function pieceCard(name, { size = "card-piece", locked = false, extra = "", down = false, story = false } = {}) {
  const back = story ? cardArt.story(name) : cardArt.back("piece");
  const c = twoSided(cardArt.piece(name), back, join("card-item", size, extra),
    { down, label: name });
  if (locked) c.append(div("mark-lock"));
  return tag(c, { look: "piece", name, locked: locked ? "1" : null });
}



/**
 * The words on an action card. The printed cards are lettering on white and
 * nothing else, in the deck's own face -- which is so wide that, kept to the
 * printed lines, it could never be drawn larger than fine print. So the game
 * letters them itself, in short lines of ten letters at most, all at one
 * size, with any amount said the short way (FOR £300K). The Eye and the Lock
 * are the two with a picture as well, and keep their printed faces.
 */
const LINES = {
  bank_auction: (a) => ["BANK", "AUCTION", `(${a.open}/3 OPEN)`],
  private_auction: () => ["PRIVATE", "AUCTION", "(ANOTHER", "PLAYER'S", "PIECE)"],
  spy: () => ["SPY"],
  trade: () => ["TRADE"],
  steal: () => ["STEAL", "EYE OR", "LOCK"],
  sell_bank: () => ["SELL PIECE", "TO THE", "BANK"],
  sell_fixed: (a) => ["SELL PIECE", "TO THE", "BANK", `FOR ${money(a.price)}`],
  buy_bank: (a) => ["BUY PIECE", "FROM THE", "BANK", `FOR ${money(a.price)}`],
  buy_player: (a) => ["BUY PIECE", "FROM", "PLAYER", `FOR ${money(a.price)}`],
};

function actionFace(a) {
  return { className: "action-face", children: LINES[a.kind](a).map((t) => el("span", "", t)) };
}

export function actionCard(name, { size = "card-action", extra = "", down = false } = {}) {
  const a = actionByName(name);
  const lettered = a && LINES[a.kind];
  const front = lettered ? actionFace(a) : a ? cardArt.action(a) : null;
  // The Eye and the Lock: the printed face, brought up to the size the rest
  // are lettered at.
  const zoom = a && !lettered ? "action-zoom" : "";
  return tag(twoSided(front, cardArt.back("action"), join("card-act", size, zoom, extra),
    { down, label: name }), { look: "action", name });
}

/**
 * What a value card says, lettered large on one line, the way amounts are
 * said everywhere else: £600k, £1m, or FAKE.
 */
export function valueWords(v) {
  return v === FAKE ? "FAKE" : money(v);
}

function valueFace(v) {
  const words = valueWords(v);
  const span = amountInto(el("span", v === FAKE ? "vf-fake" : "vf-amount"), words);
  // Every value at one size, the size the longest (£750K) fits at, so a
  // million doesn't letter larger than a few hundred thousand.
  return { className: "value-face", children: [fit(span, 31, 90, 0.72, 5)] };
}

/** A value card. Pass `null` for one that is face down to this player. */
export function valueCard(v, { size = "card-value", extra = "", down = false } = {}) {
  const known = v !== null && v !== undefined;
  return tag(twoSided(known ? valueFace(v) : null, cardArt.back("value"), join("card-val", size, extra),
    { down: down || !known, label: known ? (v === FAKE ? "Fake" : money(v)) : "Face down" }),
    { look: "value", value: known ? v : null });
}

/** The strip of your own value card that shows from under your piece. */
export function valueStrip(v) {
  const strip = amountInto(div("pouch-strip"), valueWords(v));
  strip.setAttribute?.("aria-label", v === FAKE ? "Fake" : money(v));
  return strip;
}

/**
 * Your own value card on its way into a pouch: a whole card, lettered the way
 * the strip of it that shows from under the piece is lettered -- the amount
 * at the top, not in the middle -- so that when it lands, tucked under its
 * piece, it is already exactly what the pouch draws there.
 */
export function pouchValueCard(v, { size = "card-value", down = false } = {}) {
  const words = amountInto(el("span", "strip-words"), valueWords(v));
  return twoSided({ className: "strip-face", children: [words] }, cardArt.back("value"),
    join("card-val to-pouch", size), { down, label: v === FAKE ? "Fake" : money(v) });
}

const BACKS = { val: "value", item: "piece", act: "action" };

/** Face down: the card's back and nothing else. */
export const faceDownCard = (size = "card-value", kind = "val") =>
  tag(twoSided(null, cardArt.back(BACKS[kind] ?? kind), join("card-" + kind, size), { down: true }),
    { look: BACKS[kind] ?? kind });

/** One card in a face-down pile on the banker's side of the table. */
export function stackCard(kind) {
  return picture(cardArt.back(BACKS[kind] ?? kind), "stack-card");
}

/* ---------------- cash ---------------- */

/**
 * Size a line of lettering so it fits its place on the card: `max` is the
 * largest it is drawn and `room` the width it may take, both in hundredths of
 * the card's width, and `advance` roughly how wide a letter is, spacing and all.
 * `chars`, if given, sizes it as that many letters whatever it says, so a set
 * of cards can share one size.
 */
function fit(span, max, room, advance, chars = 0) {
  // The air either side of an amount's figures is about half a letter more.
  const n = (chars || String(span.textContent).length) + (span.querySelector?.(".m-cur") ? 0.5 : 0);
  const size = Math.min(max, room / (n * advance));
  if (size < max) span.style.fontSize = `${size.toFixed(2)}cqw`;
  return span;
}

/**
 * A player's money, as one plain landscape card with their total on it, said
 * the short way: £850k, £1.35m. Below zero the card is dark.
 */
export function cashCard(amount, { size = "", extra = "" } = {}) {
  const minus = amount < 0;
  const card = div(join("cash", minus && "cash-minus", size, extra));
  card.append(fit(amountInto(el("span", "cash-amount"), money(amount)), 30, 90, 0.72));
  card.append(el("span", "sr-only", money(amount)));
  return tag(card, { look: "cash", amount });
}

/**
 * A money card as it comes out of the pack: face down, with the money deck's
 * banknote on its back, ready to be turned over to show `amount`. Its face is
 * the plain cash card the seat draws, so once turned it is that card exactly.
 */
export function dealtCashCard(amount, { size = "cash-mini" } = {}) {
  const card = div(join("card cash-turn down", size));
  const inner = div("card-inner");
  const face = div("side side-face");
  face.append(cashCard(amount));   // as wide as the card it is the face of
  const rear = div("side side-back");
  rear.append(picture(cardArt.back("cash")));
  inner.append(face, rear);
  card.append(inner);
  return card;
}

/* ---------------- ready before they are needed ---------------- */

const kept = [];

/**
 * Every picture the table can show, fetched and decoded as it opens: the
 * pieces especially, which are the largest and each come up for the first
 * time in the middle of an auction -- where a picture still on its way meant
 * the piece turned over to nothing while the values were dealt beside it.
 * The pieces first, then the action cards and the backs. Kept, so the
 * browser holds on to them decoded.
 */
export function preloadCards() {
  if (!globalThis.Image || kept.length) return;
  const srcs = [
    ...["piece", "value", "action", "cash"].map((w) => cardArt.back(w)),
    ...PIECES.map((p) => cardArt.piece(p)),
    ...ACTIONS.filter((a) => a.img).map((a) => cardArt.action(a)),
  ];
  for (const src of new Set(srcs)) {
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    img.decode?.().catch?.(() => {});
    kept.push(img);
  }
}
