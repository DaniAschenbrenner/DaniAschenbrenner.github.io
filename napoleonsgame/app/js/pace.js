/**
 * How fast the table goes: one slider for all of it, and behind "More", one each, a time in seconds. Inside, each
 * is a factor on the game's own timings, where 1 is the game as it always was,
 * so anybody who never opens the settings plays exactly the table they had.
 * The factor scales the same numbers rather than replacing them, so every
 * timing keeps its proportion to the rest -- a slow hammer is still a hammer,
 * only easier to follow.
 *
 * Read live every time, never cached: a change in the middle of a game applies
 * to the next thing that happens, which is what somebody dragging the slider
 * is trying to see.
 */

const KEY = "dani_pace";

/**
 * What each slider is called in the settings. `base` is the
 * time at a factor of 1, in seconds, and the slider runs from `min` to `max`
 * seconds in steps of `step`; the panel shows the time, because a factor
 * means nothing until you have sat through it. The computer players' times
 * are averages -- every bot has its own tempo and never takes the same time
 * twice -- so they carry a "~".
 */
export const DIALS = {
  auction: {
    label: "Time to bid",
    // A little longer than the rulebook's feel by default (Dani, Dec 2026);
    // the clock only shows itself for the last five seconds (table.js).
    base: 20, min: 8, max: 40, step: 1,
  },
  cards: {
    label: "Computer players",
    base: 3, min: 1, max: 6, step: 0.5, about: true,
  },
  showing: {
    label: "Cards on show",
    base: 2, min: 1, max: 4, step: 0.5,
  },
  motion: {
    label: "Animations",
    // A shade slower than the game's own timings until somebody moves it:
    // the factor is still measured from `base`.
    base: 0.5, start: 0.65, min: 0.2, max: 1, step: 0.05,
  },
};

// What the old three-way buttons were saved as, so a setting made before the
// sliders carries over rather than jumping back to the middle.
const OLD = {
  fast: { auction: 10, cards: 1.8, showing: 1.2, motion: 0.3 },
  slow: { auction: 25, cards: 4.5, showing: 3.2, motion: 0.75 },
};

function load() {
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}");
    return got && typeof got === "object" ? got : {};
  } catch {
    return {};                                 // private window, or junk
  }
}

const clamp = (d, s) => Math.min(d.max, Math.max(d.min, s));

/** What a slider is set to, in seconds. */
export function seconds(dial) {
  const d = DIALS[dial];
  if (!d) return 0;
  const v = load()[dial];
  if (typeof v === "number" && Number.isFinite(v)) return clamp(d, v);
  return OLD[v]?.[dial] ?? d.start ?? d.base;
}

export function setSeconds(dial, s) {
  const d = DIALS[dial];
  if (!d || !Number.isFinite(s)) return;
  const all = load();
  all[dial] = clamp(d, s);
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(all)); } catch { /* private window */ }
}

/** A time the way the panel says it: 15 sec, ~3 sec, 0.45 sec. */
export function shown(dial, s = seconds(dial)) {
  const d = DIALS[dial];
  const n = Number(s.toFixed(2));
  return `${d?.about ? "~" : ""}${n} sec`;
}

/** How much longer (or shorter) than the game's own timing a slider makes things. */
export function factor(dial) {
  const d = DIALS[dial];
  return d ? seconds(dial) / d.base : 1;
}

/**
 * One slider for the lot: the computer players, the cards on show and the
 * animations, all quicker or slower together. Each step is a share of the
 * times the game starts with.
 */
const TOGETHER = ["cards", "showing", "motion"];
export const SPEEDS = [
  { name: "Slowest", share: 1.6 }, { name: "Slower", share: 1.3 }, { name: "Normal", share: 1 },
  { name: "Faster", share: 0.75 }, { name: "Fastest", share: 0.5 },
];
const start = (d) => d.start ?? d.base;
const at = (dial, share) => {
  const d = DIALS[dial];
  return clamp(d, Math.round((start(d) * share) / d.step) * d.step);
};

export function setSpeed(i) {
  const s = SPEEDS[i];
  if (s) for (const dial of TOGETHER) setSeconds(dial, at(dial, s.share));
}

/** Which step they are all at, or -1 if they have been set one by one. */
export const speed = () => SPEEDS.findIndex((s) =>
  TOGETHER.every((dial) => Math.abs(seconds(dial) - at(dial, s.share)) < 1e-6));

/** The bid countdown, in whole seconds, as this phone has it set. */
export function bidSeconds() {
  return Math.round(seconds("auction"));
}
