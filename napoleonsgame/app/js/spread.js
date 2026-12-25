/**
 * Cards laid out so that none lies on another, nor on anything it mustn't.
 *
 * At the reckoning every value card comes out from under its piece at once
 * for the whole table: up to eight of them, round seats that may be close
 * together. Each starts where it would like to be; any two that touch are
 * eased apart, and any on top of something in the way (somebody's money, a
 * piece) is eased off it, until nothing touches. If there is no room at one
 * size they are tried a little smaller. No drawing here, only the sums.
 */

const RATIO = 1.397;                     // a card's own shape

/**
 * `cards`: `[{ x, y, w }]`, middles, and the width each would like.
 * `hard`: boxes `{ left, top, right, bottom }` never to be covered; `soft`:
 * ones to be left clear if there is room. `felt`: the table's own box, its
 * two ends round. Returns the middles, in order, and the width used by all:
 * `{ w, spots: [{ x, y }], clear }`.
 */
export function spread(cards, { hard = [], soft = [], felt, gap = 5, least = 24 } = {}) {
  if (!cards.length) return { w: 0, spots: [], clear: true };
  const want = Math.min(...cards.map((c) => c.w));
  let best = null;
  // Every size with the pieces left clear first; then only what must be.
  for (const [boxes, floor] of [[[...hard, ...soft], Math.min(want, Math.max(least, want * 0.72))], [hard, least]]) {
    for (let w = want; w >= floor; w -= 2) {
      const got = settle(cards, w, boxes, felt, gap);
      if (!best || got.over < best.over) best = { ...got, w };
      if (got.over < 0.5) return { w, spots: got.spots, clear: true };
    }
  }
  return { w: best.w, spots: best.spots, clear: false };
}

function settle(cards, w, boxes, felt, gap) {
  const h = w * RATIO;
  const at = cards.map(({ x, y }) => ({ x, y }));
  let over = Infinity;
  for (let round = 0; round < 500 && over > 0.4; round++) {
    over = 0;
    for (let i = 0; i < at.length; i++) {
      const a = at[i];
      for (let j = i + 1; j < at.length; j++) {
        const b = at[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const px = w + gap - Math.abs(dx);
        const py = h + gap - Math.abs(dy);
        if (px <= 0 || py <= 0) continue;
        over = Math.max(over, Math.min(px, py));
        // The shorter way apart, half each.
        if (px < py) { const s = (dx < 0 ? -1 : 1) * px / 2; a.x -= s; b.x += s; }
        else { const s = (dy < 0 ? -1 : 1) * py / 2; a.y -= s; b.y += s; }
      }
      for (const r of boxes) {
        const mx = (r.left + r.right) / 2;
        const my = (r.top + r.bottom) / 2;
        const px = (r.right - r.left) / 2 + w / 2 + gap - Math.abs(a.x - mx);
        const py = (r.bottom - r.top) / 2 + h / 2 + gap - Math.abs(a.y - my);
        if (px <= 0 || py <= 0) continue;
        over = Math.max(over, Math.min(px, py));
        // Off it, by whichever side leads back towards the middle of the table
        // unless the other is much shorter: pushed at the rim, a card stops there.
        const inX = Math.sign((felt.left + felt.right) / 2 - mx) || 1;
        const inY = Math.sign((felt.top + felt.bottom) / 2 - my) || 1;
        const outX = Math.sign(a.x - mx) || inX;
        const outY = Math.sign(a.y - my) || inY;
        if (px + (outX === inX ? 0 : 12) < py + (outY === inY ? 0 : 12)) a.x += outX * px;
        else a.y += outY * py;
      }
      over = Math.max(over, keepOn(a, w, h, felt));
    }
  }
  return { spots: at, over };
}

/** Kept on the table: inside its box, and its corners inside the round ends. How far it had to move. */
function keepOn(a, w, h, f) {
  const was = { ...a };
  const m = 4;
  a.x = Math.min(f.right - w / 2 - m, Math.max(f.left + w / 2 + m, a.x));
  a.y = Math.min(f.bottom - h / 2 - m, Math.max(f.top + h / 2 + m, a.y));
  const wide = f.right - f.left;
  const tall = f.bottom - f.top;
  const r = Math.min(wide, tall) / 2;
  // The middle of whichever round end is nearest, and the card's far corner from it.
  const cx = Math.min(f.right - r, Math.max(f.left + r, a.x));
  const cy = Math.min(f.bottom - r, Math.max(f.top + r, a.y));
  const dx = a.x - cx;
  const dy = a.y - cy;
  const past = Math.hypot(Math.abs(dx) + (dx ? w / 2 : 0), Math.abs(dy) + (dy ? h / 2 : 0)) - (r - m);
  if (past > 0 && (dx || dy)) {
    const d = Math.hypot(dx, dy);
    a.x -= (dx / d) * past;
    a.y -= (dy / d) * past;
  }
  return Math.hypot(a.x - was.x, a.y - was.y);
}
