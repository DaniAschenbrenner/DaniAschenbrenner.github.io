/**
 * The table: draws the board and asks the player questions.
 *
 * Knows nothing about Supabase or the engine. It is handed a `view` to draw and
 * returns promises from its ask* methods, which is how a human player plugs
 * into an engine that otherwise expects instant answers from a bot.
 *
 * The drawing rule: show the object, don't describe it. Money is cards, pieces
 * are cards, a piece's value sits in a pouch underneath it, and a choice is
 * made by tapping the card you mean rather than reading a list of sentences.
 *
 * The screen is in three bands. The banker sits in the middle of the ring with
 * the lot in front of him, whatever you are being asked is full width under
 * that, and your own pieces and hand are along the bottom.
 */

import { money, actionHelp, FAKE, STARTING_CASH } from "./engine/cards.js?v=a8bbc89";
import { dealtCashCard } from "./cardviews.js?v=a8bbc89";
import {
  pieceCard, actionCard, valueCard, valueStrip, faceDownCard, stackCard, cashCard, amountInto, valueWords,
  pouchValueCard, preloadCards,
} from "./cardviews.js?v=a8bbc89";
import * as sound from "./sound.js?v=a8bbc89";
import * as music from "./music.js?v=a8bbc89";
import * as room from "./room.js?v=a8bbc89";
import * as pace from "./pace.js?v=a8bbc89";
import { spread } from "./spread.js?v=a8bbc89";
import * as pause from "./pause.js?v=a8bbc89";
import { FIGURE } from "./guide.js?v=a8bbc89";
import { byName, iconSvg } from "./generals.js?v=a8bbc89";

const $ = (id) => document.getElementById(id);

const UNIT = 50_000;

/** How long a card takes to fly off a deck into its place, at Medium. */
const DEAL_MS = 500;

/** How much longer than Medium the animations run, as the player has set it. */
const motion = () => pace.factor("motion");

/** How long the hammer is on the table, in ms at Medium, before anything new may land. */
const HAMMER_MS = 2300;

/**
 * How long you get to bid before the go passes itself, by default. The player
 * can set it shorter or longer (pace.js), and online the host's setting is the
 * one everybody plays to.
 *
 * The rulebook's countdown is five seconds, but that is five seconds of people
 * shouting a number across a table. Here you have to read the lot, work out
 * what it is worth and set the slider on a phone, and five seconds is not
 * enough to do any of that. Moving the slider restarts it, so this is only
 * the time to begin.
 */
export const BID_SECONDS = 20;

/* ---------------- small builders ---------------- */

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

const div = (cls, text) => el("div", cls, text);

/**
 * The one thing on this table that is not a matter of taste.
 *
 * The stylesheet already answers for everything it draws, but a measured
 * flight is set in inline styles from here, where no media query reaches it.
 * So the question has to be asked in JavaScript as well.
 */
const reducedMotion = () =>
  Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

/**
 * Your own notes on other people's pieces: good, bad, or so-so. Nobody else
 * ever sees them. Kept by piece name -- there is one of each -- for this tab
 * only, so a reload keeps them and a new game, opened from the pack, starts
 * clean.
 */
const MARKS_KEY = "dani_marks";
const MARKS = {
  up: { label: "Looks good", path: "M7 10.5V20H4v-9.5zM7 10.5 10.8 3.6c1.5 0 2.4 1.1 2.1 2.5L12.3 9.5H18a2 2 0 0 1 2 2.3l-1.1 6.4A2.2 2.2 0 0 1 16.7 20H7" },
  down: { label: "Looks bad", path: "M7 10.5V20H4v-9.5zM7 10.5 10.8 3.6c1.5 0 2.4 1.1 2.1 2.5L12.3 9.5H18a2 2 0 0 1 2 2.3l-1.1 6.4A2.2 2.2 0 0 1 16.7 20H7", turn: true },
  // So-so: a wavy line, neither up nor down.
  maybe: { label: "So-so", path: "M3 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0" },
};

function loadMarks() {
  try {
    const got = JSON.parse(globalThis.sessionStorage?.getItem(MARKS_KEY) ?? "{}");
    return got && typeof got === "object" ? got : {};
  } catch {
    return {};
  }
}

function saveMarks(marks) {
  try { globalThis.sessionStorage?.setItem(MARKS_KEY, JSON.stringify(marks)); } catch { /* private window */ }
}

/** One of the three marks, drawn. */
function markIcon(kind) {
  const m = MARKS[kind];
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", m.path);
  if (m.turn) path.setAttribute("transform", "rotate(180 12 12)");
  svg.append(path);
  return svg;
}

/** A stack of face-down cards, thick enough to show roughly how many are left. */
//
// Only the cards that change are touched. Building the stack afresh every time
// meant every card in it was a new picture, and while the pack was being dealt
// out -- a redraw for every card that landed -- the decks flickered as each
// new set of pictures came in.
function fillStack(host, count, per, kind) {
  if (!host) return;
  host.className = "deck-stack" + (count ? "" : " empty");
  const layers = count ? Math.min(5, Math.max(1, Math.ceil(count / per))) : 0;
  // A stack of some other deck's cards (never, but cheap to be sure of).
  if (host.dataset && host.dataset.kind !== kind) {
    host.innerHTML = "";
    host.dataset.kind = kind;
  }
  // Thinner: started again (only ever between deals, never mid-flicker).
  if (host.children.length > layers) host.innerHTML = "";
  for (let i = host.children.length; i < layers; i++) {
    const c = stackCard(kind);
    c.style.transform = `translate(${(i * -1.1).toFixed(1)}px, ${(i * -1.5).toFixed(1)}px)`;
    c.style.zIndex = String(i);
    host.append(c);
  }
}

/* ---------------- the table ---------------- */

export class Table {
  constructor() {
    /** Settles once who won has been shown and tapped away (#banner). */
    this.winnerSeen = new Promise((done) => { this.sayWinnerSeen = done; });
    // Every card's picture, on its way now rather than when it is first dealt.
    if (globalThis.document && !globalThis.__DANI_FAST__) preloadCards();
    this.view = null;
    this.seen = 0;

    // The piece last dealt onto the table, so it is only dealt in once and
    // then sits there while people bid.
    this.dealt = null;

    // Last frame's ownership and money, so arriving cards can be animated.
    this.owners = null;
    this.money = null;

    // A choice being made by tapping pieces on the table: which pieces can be
    // tapped, and what happens when one is. Kept here so a redraw in the
    // middle of choosing keeps them tappable.
    this.picking = null;

    // Events waiting to be shown, and how far up the auction the bidding has
    // climbed, which is what pitches each rap on the table.
    this.queue = [];
    this.marks = loadMarks();
    this.bidStep = 0;
    this.passes = 0;                      // passes since the last bid: going once, twice

    this.els = {
      table: $("table"), felt: $("felt"), seats: $("seats"), centre: $("centre"),
      bankDeck: $("bank-deck"), bankDeckN: $("bank-deck-n"),
      bankPieces: $("bank-pieces"), bankPiecesN: $("bank-pieces-n"),
      bankPool: $("bank-pool"), banker: $("banker"), deckTop: $("deck-top"),
      stage: $("stage"), controls: $("controls"),
      you: $("you"), youHead: $("you-head"),
      youName: $("you-name"), youMarks: $("you-marks"),
      pouches: $("pouches"), youCash: $("you-cash"),
      log: $("log"), overlay: $("overlay"), scoreboard: $("scoreboard"),
      logOverlay: $("log-overlay"), closeLog: $("btn-close-log"),
      whoseText: $("whose-text"), standing: $("standing"),
      leaveOverlay: $("leave-overlay"), leaveNote: $("leave-note"),
    };

    // Nothing new is dealt into the middle before this: the hammer's cards
    // are still crossing the table until then.
    this.clearAt = 0;
    // And nothing at all is moving on the table after this: no hammer, no
    // money or bid in the air. A title card waits for it.
    this.stillAt = 0;

    // The bidding countdown the host has set, online. Null plays to your own.
    this.bidSeconds = null;

    // Every piece on the table by id, as drawn this time round, so the hammer
    // can hide the one it is about to deliver until it gets there.
    this.pieceEls = new Map();

    // The table is fitted to the screen, so it is fitted again whenever the
    // screen changes: turning the phone, a keyboard, the fonts arriving.
    globalThis.addEventListener?.("resize", () => this.#layout());
    globalThis.document?.fonts?.ready?.then?.(() => this.#layout());
    // And the lot kept in the middle whenever what is under it changes size.
    if (globalThis.ResizeObserver) {
      const ro = new ResizeObserver(() => this.#placeStage());
      for (const e of [this.els.stage, this.els.controls]) if (e) ro.observe(e);
    }

    // No running commentary on the table. Tap the banker's decks for it.
    this.els.banker?.addEventListener("click", () => {
      this.els.logOverlay?.classList.remove("hidden");
      if (this.els.log) this.els.log.scrollTop = this.els.log.scrollHeight;
    });
    this.els.closeLog?.addEventListener("click", () => {
      this.els.logOverlay?.classList.add("hidden");
    });

    // The music and the noises, each its own switch at the top of the screen,
    // struck through when it is off.
    const musicBtn = $("btn-music");
    const soundBtn = $("btn-mute");
    const showSound = () => {
      musicBtn?.classList.toggle("off", !music.musicOn());
      musicBtn?.setAttribute?.("aria-pressed", String(music.musicOn()));
      soundBtn?.classList.toggle("off", !sound.soundOn());
      soundBtn?.setAttribute?.("aria-pressed", String(sound.soundOn()));
    };
    musicBtn?.addEventListener("click", () => { music.setMusic(!music.musicOn()); showSound(); });
    soundBtn?.addEventListener("click", () => { sound.setSound(!sound.soundOn()); showSound(); });
    showSound();

    /* ---- how fast the table goes ---- */

    this.#applyMotion();
    $("btn-settings")?.addEventListener("click", () => {
      sound.click();
      this.#drawSettings();
      $("settings-overlay")?.classList.remove("hidden");
      this.activeClock?.pause();             // choosing a speed is not bidding
    });
    $("btn-close-settings")?.addEventListener("click", () => {
      $("settings-overlay")?.classList.add("hidden");
      this.activeClock?.reset();
    });

    /* ---- the way out ---- */

    // Asked rather than done: it cannot be undone, and if you are the host it
    // ends everybody's evening and not just yours. `onLeave` is set by whoever
    // booted the table, because what leaving means depends on the room.
    this.onLeave = null;
    this.leaveNote = "";

    const closeHelp = () => {
      $("help-overlay")?.classList.add("hidden");
      if (!this.reading) this.activeClock?.reset();   // held while you looked: a full clock again
    };
    this.closeHelp = closeHelp;
    $("btn-close-help")?.addEventListener("click", closeHelp);
    // Or tap anywhere in the dark round the card: anything but the card
    // itself (which turns over), the marks and the buttons.
    $("help-overlay")?.addEventListener("click", (ev) => {
      if (ev?.target?.closest?.(".card, .cash, .mark-pick, button")) return;
      closeHelp();
    });

    // Any card on the table, tapped, comes up full screen with what it is.
    // Caught on the way down, so a piece lying on the banker's deck shows the
    // piece rather than opening the banker's history. A card you are being
    // asked to pick is the exception: tapping that picks it.
    this.els.table?.addEventListener?.("click", (ev) => {
      const t = ev?.target;
      const card = t?.closest?.("[data-look]");
      if (!card || t.closest(".pickable, .choice, #help-overlay")) return;
      ev.stopPropagation();
      ev.preventDefault?.();
      this.#closeUp(card);
    }, true);

    $("btn-leave")?.addEventListener("click", () => {
      sound.click();
      if (this.els.leaveNote) this.els.leaveNote.textContent = this.leaveNote;
      this.els.leaveOverlay?.classList.remove("hidden");
    });
    $("btn-stay")?.addEventListener("click", () => {
      sound.click();
      this.els.leaveOverlay?.classList.add("hidden");
    });
    $("btn-go")?.addEventListener("click", () => {
      this.els.leaveOverlay?.classList.add("hidden");
      this.onLeave?.();
    });
  }

  /** The animation speed, handed to the stylesheet's durations. */
  #applyMotion() {
    // On the page itself, so the close-up and the fliers over the table have
    // it as well as the cards on it.
    globalThis.document?.documentElement?.style?.setProperty?.("--motion", String(motion()));
  }

  /**
   * The speed settings: one slider a dial, with the time it is set to beside
   * its name. Drawn fresh every time it opens, so it always shows what is set.
   */
  #drawSettings() {
    const host = $("settings-list");
    if (!host) return;
    host.innerHTML = "";

    // Quicker or slower, all together; each on its own is behind "More".
    const all = div("pace-row");
    const top = div("pace-head");
    const said = el("span", "pace-value");
    top.append(el("p", "pace-label", "Speed"), said);
    const knob = el("input", "pace-slider");
    knob.type = "range";
    knob.min = "0";
    knob.max = String(pace.SPEEDS.length - 1);
    knob.step = "1";
    knob.setAttribute?.("aria-label", "Speed");
    const now = () => {
      const i = pace.speed();
      if (i >= 0) knob.value = String(i);
      said.textContent = pace.SPEEDS[i]?.name ?? "Your own";
      knob.setAttribute?.("aria-valuetext", said.textContent);
      knob.style?.setProperty?.("--run", `${((Number(knob.value) / (pace.SPEEDS.length - 1)) * 100).toFixed(1)}%`);
    };
    knob.value = "2";
    now();
    knob.addEventListener("input", () => {
      pace.setSpeed(Number(knob.value));
      this.#applyMotion();
      now();
    });
    knob.addEventListener("change", () => { sound.click(); if (this.moreSettings) this.#drawSettings(); });
    all.append(top, knob);
    host.append(all);
    const more = div("pace-more");
    more.classList.toggle("hidden", !this.moreSettings);

    for (const [dial, d] of Object.entries(pace.DIALS)) {
      // On your own there is no clock; with friends, no computer players.
      if (dial === (this.solo ? "auction" : "cards")) continue;
      const row = div("pace-row");
      const head = div("pace-head");
      const value = el("span", "pace-value");
      head.append(el("p", "pace-label", d.label), value);
      row.append(head);
      // Online, the countdown is the host's to set; a guest is told so, and
      // shown the host's figure on a slider that does not move.
      const hostSays = dial === "auction" && this.bidSeconds != null;
      if (hostSays) row.append(el("p", "pace-hint", "Set by the host."));
      const slider = el("input", "pace-slider");
      slider.type = "range";
      slider.min = String(d.min);
      slider.max = String(d.max);
      slider.step = String(d.step);
      slider.value = String(hostSays ? this.bidSeconds : pace.seconds(dial));
      slider.disabled = hostSays;
      slider.setAttribute?.("aria-label", d.label);
      const show = () => {
        value.textContent = pace.shown(dial, Number(slider.value));
        slider.setAttribute?.("aria-valuetext", value.textContent);
        // The part of the track already run, filled in white.
        const run = (Number(slider.value) - d.min) / (d.max - d.min);
        slider.style?.setProperty?.("--run", `${(run * 100).toFixed(1)}%`);
      };
      slider.addEventListener("input", () => {
        pace.setSeconds(dial, Number(slider.value));
        this.#applyMotion();
        show();
        now();
      });
      // One tick when it is let go, not one for every step of the drag.
      slider.addEventListener("change", () => sound.click());
      show();
      row.append(slider);
      // With friends the clock is a thing of its own, not a speed.
      (dial === "auction" ? host : more).append(row);
    }
    host.append(more);

    // Napoleon showing you round, for this game: on by itself only for a
    // first game, and here for anybody who wants him back (Dani, Dec 2026).
    if (this.solo && this.guide?.setOn) {
      const b = el("button", "switch-row");
      b.type = "button";
      b.setAttribute?.("role", "switch");
      const knob = el("span", "switch");
      b.append(el("span", "pace-label", "Napoleon's guidance"), knob);
      const show = () => b.setAttribute?.("aria-checked", String(this.guide.active()));
      b.addEventListener("click", () => {
        this.guide.setOn(!this.guide.active());
        sound.click();
        show();
      });
      show();
      host.append(b);
    }

    const open = el("button", "link-quiet pace-open", this.moreSettings ? "Less" : "More");
    open.type = "button";
    open.setAttribute?.("aria-expanded", String(Boolean(this.moreSettings)));
    open.addEventListener("click", () => {
      this.moreSettings = !this.moreSettings;
      sound.click();
      this.#drawSettings();
    });
    host.append(open);
  }

  /* ---------------- drawing ---------------- */

  /**
   * The bank's last piece: the room darkens a little round the table, and the
   * tense music, if there is music, stays from here to the gavel.
   */
  #lastPiece(view) {
    const on = view.phase === "playing" && view.bankCount === 1;
    if (on === Boolean(this.isLast)) return;
    this.isLast = on;
    globalThis.document?.body?.classList?.toggle("last-piece", on);
    if (on) music.tension(true);
    else if (!view.auction) music.tension(false);
  }

  setView(view) {
    if (!view) return;
    const prevOwners = this.owners;
    const prevMoney = this.money;
    this.view = view;
    this.owners = ownerMap(view);
    this.money = moneyMap(view);
    this.prevOwners = prevOwners;
    this.prevMoney = prevMoney;
    this.#lastPiece(view);

    // What a Spy has just shown you, kept until the look has been played: the
    // view moves on, and may have dropped it, before the event comes round.
    const spied = view.you?.spied;
    if (spied && spied.seq !== this.spiedDone) this.spiedSeen = spied;

    this.drawBank();
    this.drawRivals();
    this.drawYou();
    this.#layout();
    this.drawWhose();
    // After the seats are drawn, so there is somewhere for the money to fly to.
    this.#showTransfers(view);
    this.#showEvents(view);
  }

  /**
   * Whose go it is, across the top of the screen.
   *
   * It is the question you ask at a card table more than any other, and the
   * answer is now a dot beside the person it is about -- which is where you
   * were going to look anyway. The seats draw that themselves, off the classes
   * they already carry, so there is nothing here to draw.
   *
   * What is left is saying it out loud. A dot is no use to a screen reader,
   * and losing the sentence would mean the game stopped telling some of its
   * players whose go it is. So the words live on in the bar at the top, read
   * out and never shown.
   *
   * Inside an auction it follows the bidding rather than the round, because
   * while a lot is up that is what the table is actually waiting on, and it is
   * very often not the person whose go it is.
   */
  drawWhose() {
    const v = this.view;
    if (!v) return;

    const a = v.auction;
    const id = a?.turnId ?? v.activeId;
    const mine = Boolean(id) && id === v.youId;
    const name = a?.turnName ?? v.activeName ?? "";

    const text =
      v.phase === "finished" ? "The reckoning"
      : a ? (mine ? "Your bid" : name ? `${name} to bid` : "Bidding")
      : mine ? "Your go"
      : name ? `${name}'s go`
      : "";
    if (this.els.whoseText) this.els.whoseText.textContent = text;
  }

  /**
   * Money that has just changed hands, flown across the table as cards.
   *
   * The board carries a short tail of movements with a sequence number on each.
   * Anything newer than the last one shown gets animated once -- which also
   * means a phone that joins late, or catches up after a dropped connection,
   * doesn't replay a game's worth of payments at you.
   */
  #showTransfers(view) {
    const list = view.transfers ?? [];
    if (this.lastTransfer == null) {
      this.lastTransfer = list.length ? list.at(-1).seq : 0;
      return;                                  // first sight of the board
    }
    if (this.#asleep()) {
      this.lastTransfer = list.at(-1)?.seq ?? this.lastTransfer;
      return;                                  // nobody is looking
    }
    // One after another, so two payments are never on top of each other.
    let n = 0;
    for (const t of list) {
      if (t.seq <= this.lastTransfer) continue;
      this.lastTransfer = t.seq;
      const pay = () => this.#flyMoney(this.#seatOf(t.from), this.#seatOf(t.to), t.amount,
        this.#soundAt(t.from === "bank" ? t.to : t.from), t.from === view.youId);
      if (n) this.#later(pay, Math.round(n * 420 * motion()));
      else pay();
      n += 1;
    }
  }

  /**
   * Everything anybody has just done, shown and heard.
   *
   * The same arrangement as the money: the board carries a short tail of what
   * happened with a sequence number on each, anything newer than the last one
   * shown is played once, and a phone that joins late or catches up after a
   * dropped connection doesn't replay the evening at you.
   *
   * They are played a frame later rather than here and now, because `setView`
   * runs before the question or the waiting screen is drawn -- and a bid has
   * to land on the pile the bid is standing on, which does not exist yet.
   */
  #showEvents(view) {
    const list = view.events ?? [];
    if (this.lastEvent == null) {
      this.lastEvent = list.length ? list.at(-1).seq : 0;
      // A fresh game whose pack has not been opened yet: the decks start
      // empty, and the pack fills them (#unpack).
      if (view.phase === "opening" && !list.some((e) => e.kind === "lot")) {
        this.unpacking = { act: 0, item: 0, val: 0, paid: new Set() };
        this.drawBank();
        // Nobody's money is on the table yet either: it comes out of the pack
        // too. The seats were drawn a moment ago, before this was known.
        this.#holdMoney();
      }
      // First sight of the board is no time to replay the evening -- except
      // a chapter still being told, which somebody arriving late should see.
      const newest = list.at(-1);
      if (newest?.kind === "story" && !this.#asleep()) this.tell(newest);
      else if (this.unpacking && newest) this.#unpacked();
      return;
    }
    const fresh = list.filter((e) => e.seq > this.lastEvent);
    if (!fresh.length) return;
    this.lastEvent = fresh.at(-1).seq;
    if (this.#asleep()) return;                // nobody is looking
    this.#holdForHammer(fresh);
    this.queue.push(...fresh);

    if (this.flushing) return;
    this.flushing = true;
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      this.flushing = false;
      this.#playEvents();
    };
    // A frame if there is one going, and a timer in case there isn't.
    //
    // A page that isn't the one in front gets no animation frames at all --
    // which is every phone at this table except the one being looked at, and
    // on a phone it is also every tab behind a message you have just read. On
    // a frame alone they quietly built up a backlog of flights instead, and
    // then performed the lot at once on the way back.
    globalThis.requestAnimationFrame?.(run);
    setTimeout(run, 120);
  }

  /**
   * A piece sold is on its way across the table for a couple of seconds after
   * the board has moved on, and the next card in play would otherwise be dealt
   * straight on top of it. So the middle is kept clear until it has gone.
   *
   * Worked out here, as the events arrive, rather than when the hammer plays:
   * the question that follows a sale is drawn in the same moment as the board
   * that carries it, before the hammer has had its frame.
   */
  #holdForHammer(fresh) {
    const now = Date.now();
    const k = reducedMotion() ? 0.35 : motion();
    // Where each will fall in the batch #playEvents performs: the lot, a beat
    // apart -- or, after a backlog, only the last three of it.
    const all = [...this.queue, ...fresh];
    const played = all.length > 6 ? all.slice(-3) : all;
    played.forEach((e, i) => {
      if (e.kind !== "won" || !fresh.includes(e)) return;
      const at = 120 + i * 260;                // the flush waits up to 120ms for a frame
      const lasts = e.from === "bank" && e.row ? HAMMER_MS * k : 800 * k;
      this.clearAt = Math.max(this.clearAt, now + at + lasts);
      this.stillAt = Math.max(this.stillAt, now + at + lasts);
    });
  }

  /** How long until the middle of the table is clear for the next card. */
  #untilClear() {
    return Math.max(0, this.clearAt - Date.now());
  }

  /** Something is moving on the table for the next `ms`. */
  #busy(ms) {
    this.stillAt = Math.max(this.stillAt, Date.now() + ms);
  }

  /** How long until nothing on the table is moving at all. */
  #untilStill() {
    return Math.max(0, this.clearAt - Date.now(), this.stillAt - Date.now());
  }

  /**
   * Resolves once the table has been still for a breath: whatever was moving
   * has landed, and has been seen to land. Checked again after each wait,
   * since something can set off while it waits -- but never for longer than
   * `most`, so a timer gone wrong can only make a card late, never stop the
   * game, which waits on the card.
   */
  #settled(most = 6000) {
    const giveUp = Date.now() + most;
    const breath = Math.round(350 * (reducedMotion() ? 0.6 : motion()));
    return new Promise((resolve) => {
      const check = () => {
        const left = this.#untilStill();
        if (!left || Date.now() >= giveUp) { setTimeout(resolve, breath); return; }
        setTimeout(check, Math.min(left, giveUp - Date.now()) + 20);
      };
      check();
    });
  }

  /**
   * Before the next go begins, playing alone: every event so far performed,
   * and anything they put up to be read (something done to you, Napoleon)
   * tapped away. So the card the next player draws never turns up behind a
   * notice you haven't read yet (Dani, Dec 2026).
   */
  async beforeTurn() {
    if (globalThis.__DANI_FAST__ || !globalThis.document?.body) return;
    for (let i = 0; i < 400; i++) {
      const wait = Math.max(0, (this.playedBy ?? 0) - Date.now());
      if (this.flushing || this.queue.length || wait) {
        await new Promise((r) => setTimeout(r, Math.max(30, wait)));
        continue;
      }
      if (!pause.held()) return;
      await pause.clear();
    }
  }

  /**
   * Is anybody looking at this?
   *
   * A phone face down on the table, or with somebody's messages in front of
   * it, should not be flying cards about or making noises to itself. What it
   * owes the player is the board as it stands when they come back, and
   * `setView` has already drawn that.
   */
  #asleep() {
    return globalThis.document?.visibilityState === "hidden";
  }

  /**
   * Several things can arrive together -- a trade is two pieces crossing at
   * once, and a publish that was held back a moment can carry a whole turn --
   * so they are spaced out. Landing on top of each other they are one blur and
   * one mush of noise; a beat apart they are a sequence you can follow.
   */
  #playEvents() {
    // A phone that has been throttled or away can come back to a pile of
    // these. What happened five seconds ago is no longer news: show the last
    // of it rather than performing the backlog.
    // A chapter of the evening is never what gets cut.
    const q = this.queue;
    const batch = q.length > 6 ? [...q.slice(0, -3).filter((e) => e.kind === "story"), ...q.slice(-3)] : q;
    this.queue = [];
    this.playedBy = Date.now() + Math.max(0, batch.length - 1) * 260 + 30;
    batch.forEach((e, i) => {
      if (i === 0) { this.#playEvent(e); return; }
      setTimeout(() => this.#playEvent(e), i * 260);
    });
  }

  /**
   * What an event did to you, in words, or null if it did nothing to you.
   *
   * Somebody trading away your piece or stealing your Eye happens in a blink
   * on somebody else's go, and a card flying off your place is easy to miss.
   * So anything done to you -- and only to you -- is also said, in a line on
   * the table that stays long enough to read.
   */
  #aboutYou(e) {
    const you = this.view?.youId;
    if (!you) return null;
    const who = (id) => this.#nameOf(id) || "Somebody";
    switch (e.kind) {
      case "piece":
        if (e.from !== you || e.to === "bank") return null;
        if (e.why === "trade" && e.by !== you) {
          return `${who(e.to)} traded their ${e.swapName} for your ${e.pieceName}`;
        }
        if (e.why === "buy") return `${who(e.to)} bought your ${e.pieceName} for ${money(e.price)}`;
        return null;
      case "lot":
        return e.auctionKind === "private" && e.ownerId === you
          ? `${e.by ? who(e.by) : "Somebody"} is auctioning your ${e.pieceName}` : null;
      case "won":
        return e.from === you ? `${who(e.who)} won your ${e.pieceName} for ${money(e.amount)}` : null;
      case "nobid":
        return null;
      case "token":
        return e.from === you ? `${who(e.who)} stole your ${e.what === "eye" ? "Eye" : "Lock"}` : null;
      case "spy":
        return e.from === you ? `${who(e.who)} looked under your ${e.pieceName}` : null;
      case "interest":
        return e.who === you ? `Your debt grows by ${money(e.amount ?? 50_000)}` : null;
      default:
        return null;
    }
  }

  /**
   * A line on the table, one at a time: each waits for the one before it to
   * go, so two things done to you in one turn are both read.
   *
   * It stays until it has been read -- a tap, a click, Space or Enter -- and
   * the table waits with it (pause.js): something done to you is the moment
   * to stop and take it in, not to have it whisked away under the next bid.
   * Online the others play on, so only your own clock stops.
   */
  #notice(text) {
    if (!text || this.#asleep() || !globalThis.document?.body || globalThis.__DANI_FAST__) return;
    // Waits its turn behind anything else up to be read (pause.js), and
    // stops your clock from the moment it is queued.
    const release = this.holdTable();
    pause.turn(() => new Promise((done) => {
      const k = reducedMotion() ? 0.6 : motion();
      const fade = Math.round(400 * k);
      // In the middle of the screen, over a layer the size of the screen: a
      // tap anywhere is "go on", not only a tap on the box itself.
      const layer = div("notice-layer");
      const node = div("notice");
      node.append(el("p", "notice-text", text), el("p", "tap-on", "Tap to continue"));
      node.setAttribute?.("role", "alertdialog");
      node.setAttribute?.("aria-live", "assertive");
      layer.append(node);
      document.body.append(layer);
      this.#clearOfCard(node);
      pause.dismissible(layer, () => {
        sound.click();
        layer.classList.add("out");
        setTimeout(() => { layer.remove?.(); release(); done(); }, fade);
      });
    }));
  }

  /** A message goes under the card in play, not over the words it is about. */
  #clearOfCard(node) {
    const card = this.els.stage?.querySelector?.(".card-action")?.getBoundingClientRect?.();
    const h = node.offsetHeight;
    if (!card?.height || !h) return;
    const top = Math.min(card.bottom + 10, globalThis.innerHeight - h - 12);
    node.style.top = `${Math.round(top + h / 2)}px`;      // placed by its middle
  }

  /**
   * Hold the table while something is up to be read (pause.js), and stop the
   * bidding clock with it -- which is all that stops online, where everybody
   * else plays on. Returns the function that lets go.
   */
  holdTable() {
    const release = pause.hold();
    this.activeClock?.pause();
    this.reading = (this.reading ?? 0) + 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      release();
      this.reading -= 1;
      if (!this.reading) this.activeClock?.reset();
      // A card drawn while this was up, now dealt.
      if (!this.reading && this.drawnLater) {
        const [text, extra] = this.drawnLater;
        this.drawnLater = null;
        if (!this.awaiting) this.showWaiting(text, extra);
      }
    };
  }

  /** One thing that happened: the noise it makes, and what moves because of it. */
  #playEvent(e) {
    const you = this.view?.youId;
    this.#notice(this.#aboutYou(e));
    // Gone into debt before an auction came up for it: said now instead.
    if ((this.view?.you?.money ?? 0) < 0) this.guide?.overdraft();
    // Anything else happening means the pack has been opened, whether or not
    // this phone saw it opened.
    if (this.unpacking && !this.packing && !(e.kind === "story" && e.what === "deal")) this.#unpacked();
    switch (e.kind) {
      case "story":
        this.tell(e);
        break;

      case "turn":
        this.bidStep = 0;
        this.passes = 0;
        if (e.who === you) sound.yourTurn();
        else sound.theirTurn(this.#soundAt(e.who));
        break;

      case "lot":
        this.bidStep = 0;
        this.passes = 0;
        // Bidding with less than £500k left: the moment the overdraft matters.
        if ((this.view?.you?.money ?? Infinity) < 500_000) this.guide?.overdraft();
        sound.lot();
        music.tension(true);
        room.hush(true);
        break;

      // Money going onto the lot, from the seat of whoever put it there. This
      // is the one the table most needed: a bid used to be a number that
      // changed under the piece, with nothing to say who had said it.
      case "bid": {
        // A chip set down, from where they sit.
        sound.bid(this.bidStep++, this.#soundAt(e.who));
        this.passes = 0;
        this.#flyBid(e.who, e.amount);
        break;
      }

      // With a bid standing, everybody else passing is the auctioneer's
      // "going once, going twice": the gavel tapped, then brought down. With
      // nothing bid yet a pass is only a pass: knuckles on the wood.
      case "pass":
        if (this.bidStep > 0) sound.going(this.passes++);
        else sound.passed(this.#soundAt(e.who));
        break;

      case "won":
        if (e.who === you) this.guide?.won();
        else this.guide?.markers();
        sound.hammer();
        this.gavelAt = Date.now();
        if (!this.isLast) music.tension(false);
        room.hush(false);
        if (e.from === "bank" && e.row) this.#hammer(e);
        else {
          // A private auction: off the deck, where it lay while it was bid for.
          this.#flyPiece(e, this.lotSpots?.piece);
          // As it lands, and never under the gavel's second blow.
          setTimeout(() => sound.landed(), Math.round(Math.max(sound.HAMMER_GAP * 1000 + 250, 780 * motion())));
        }
        break;

      case "nobid":
        sound.unsold();
        if (!this.isLast) music.tension(false);
        room.hush(false);
        break;

      // A card going down. It is already in the middle of the table, dealt
      // there off the deck and standing under its owner's name, so there is
      // nothing left to fly anywhere -- only the sound of it landing.
      // It waits, like every card coming into the middle, for a piece just
      // sold to finish crossing, and it is heard when it is seen.
      case "card": {
        const hold = this.#untilClear();
        if (hold > 0) setTimeout(() => sound.played(), hold);
        else sound.played();
        break;
      }

      // A card turned down, or one that turned out to be unplayable. The
      // engine is finished with it before the screen has drawn it once, so
      // this is what keeps it up long enough to be read.
      case "skip":
        if (e.dead) sound.tossed();
        else sound.passed();
        this.#hold({
          who: e.who,
          whoName: this.#nameOf(e.who),
          name: e.name,
          state: e.dead ? "dead" : "skipped",
        });
        if (!this.awaiting) this.showWaiting();
        break;

      case "piece":
        if (e.to === "bank") sound.banked();   // the engine's BANK: sold back
        else sound.landed();
        this.#flyPiece(e);
        break;

      case "token":
        if (e.from) sound.stolen();
        else if (e.what === "lock") sound.lock();
        else sound.eye();
        break;

      case "lockOn":
        sound.lock();
        break;

      case "spy":
        sound.spy();
        this.#spyLook(e);
        break;

      case "interest":
        if (e.who === you) this.guide?.debt();
        sound.interest();
        break;

      case "over":
        // The last piece's own gavel is still in the air: one is enough.
        if (Date.now() - (this.gavelAt ?? 0) > 2500) sound.over();
        break;
    }
  }

  /* ---------------- the story of the evening ---------------- */

  /**
   * A chapter of the evening, told to the whole table: the pack opened, the
   * first auction, the second, the game proper beginning, the last piece in
   * the bank. Resolves when it has been told.
   *
   * It reaches a phone two ways -- the solo game and the host hand it over
   * directly and wait on it, and every phone also gets it as an event -- so
   * each one is told once, by its number. Several close together are told one
   * after another, never on top of each other.
   */
  tell(e) {
    if (!e) return Promise.resolve();
    this.told ??= new Set();
    if (this.told.has(e.seq)) return this.telling ?? Promise.resolve();
    this.told.add(e.seq);
    const run = () => {
      // Nobody watching, or a test: nothing to see, and nobody to wait for.
      if (globalThis.__DANI_FAST__ || !globalThis.document?.body || this.#asleep()) {
        if (e.what === "deal") this.#unpacked();
        return Promise.resolve();
      }
      if (e.what === "deal") return this.#unpack();
      // Any later chapter means the pack is long open, seen or not.
      if (this.unpacking && !this.packing) this.#unpacked();
      const text = storyText(e, this.view);
      // Never over anything still moving: the piece just sold has reached its
      // winner and what it left has come to rest before the title goes up.
      // And in a first game, Napoleon says what the chapter means.
      return text
        ? this.#settled().then(() => this.#storyCard(text, e.what)).then(() => this.guide?.story(e.what))
        : Promise.resolve();
    };
    this.telling = (this.telling ?? Promise.resolve()).then(run, run);
    return this.telling;
  }

  /**
   * A title card over the whole table, the table itself darkened and blurred
   * behind it. Gone on its own after a couple of seconds, or at a tap.
   */
  #storyCard({ title, line }, what) {
    return new Promise((resolve) => {
      const k = reducedMotion() ? 0.6 : motion();
      const hold = Math.round(1900 * k);
      const fade = Math.round(450 * k);
      // Nothing is dealt into the middle while it is up.
      this.clearAt = Math.max(this.clearAt, Date.now() + hold + fade);

      const layer = div("story");
      layer.setAttribute?.("role", "status");
      layer.setAttribute?.("aria-live", "polite");
      const inner = div("story-inner");
      const kick = div("story-kick");
      kick.append(div("story-rule"), div("story-gem"), div("story-rule"));
      inner.append(kick, el("h2", "story-title", title), el("p", "story-line", line));
      layer.append(inner);
      document.body.append(layer);
      sound.story(what);

      let done = false;
      const end = () => {
        if (done) return;
        done = true;
        layer.classList.add("out");
        setTimeout(() => { layer.remove?.(); resolve(); }, fade);
      };
      layer.addEventListener?.("click", end);
      setTimeout(end, hold);
    });
  }

  /**
   * Everybody's money kept off the table, as already drawn, until it is dealt
   * to them out of the pack. (Seats drawn from now on hold it back themselves:
   * see #unpaid.)
   */
  #holdMoney() {
    const hold = (id, seat) => {
      if (this.#unpaid(id)) seat?.querySelector?.(".cash")?.classList.add("unpaid");
    };
    for (const [id, seat] of this.seatEls ?? []) hold(id, seat);
    hold(this.view?.youId, this.els.youCash);
  }

  /** The decks drawn whole again: the pack has been opened. */
  #unpacked() {
    this.unpacking = null;
    this.packing = false;
    this.drawBank();
    // Everybody's money shown, whether or not a card was seen bringing it.
    for (const host of [this.els.seats, this.els.youCash]) {
      for (const c of host?.querySelectorAll?.(".cash.unpaid") ?? []) c.classList.remove("unpaid");
    }
  }

  /**
   * The pack, opened on the felt at the start of the game, the way a pack of
   * cards is: a dark box the shape of a card with the game's mark on it, its
   * lid untucked and swung back, the two small flaps under it folded out, and
   * the deck slid out of its open end. Then the cards come off the top of the deck and fly to their
   * three decks -- the action cards, the pieces, the values -- each deck
   * thickening as its cards land on it. Then the empty box goes.
   */
  #unpack() {
    const piles = { act: this.els.bankDeck, item: this.els.bankPieces, val: this.els.bankPool };
    const feltBox = this.els.felt?.getBoundingClientRect?.();
    const deckBox = piles.act?.getBoundingClientRect?.();
    if (reducedMotion() || !feltBox?.width || !deckBox?.width || !globalThis.requestAnimationFrame) {
      this.#unpacked();
      return new Promise((r) => setTimeout(r, 300));
    }
    this.packing = true;
    this.unpacking = { act: 0, item: 0, val: 0, paid: new Set() };
    // A new game: last game's marks are no use.
    this.marks = {};
    saveMarks(this.marks);
    // Nothing of anybody's is on the table until it has come out of the pack.
    this.#holdMoney();
    this.drawBank();
    // A quarter quicker than the rest of the table: it is the first thing
    // anybody sees, and the game cannot start until it is done.
    const k = motion() * 0.75;
    const T = (ms) => Math.round(ms * k);

    // The box: a card's own shape, a hair bigger for its walls. Low enough
    // that the deck, slid most of the way out of its top end, lies clear of
    // the decks above it.
    const w = deckBox.width;
    const dh = w * 1.397;
    const pw = w + 6;
    const ph = dh + 6;
    const slide = Math.round(dh * 0.78);           // how far the deck comes out
    const cx = feltBox.left + feltBox.width / 2;
    const cy = Math.max(feltBox.top + feltBox.height / 2, deckBox.bottom + 16 + slide + dh / 2);

    const layer = div("pack-layer");
    const pack = div("pack");
    pack.style.left = `${Math.round(cx)}px`;
    pack.style.top = `${Math.round(cy)}px`;
    pack.style.width = `${Math.round(pw)}px`;
    pack.style.height = `${Math.round(ph)}px`;
    pack.style.setProperty?.("--lid", `${Math.round(ph * 0.2)}px`);
    // The deck inside it, a few cards thick, under the box's face until it is
    // slid out.
    const deck = div("pack-deck");
    deck.style.width = `${Math.round(w)}px`;
    deck.style.setProperty?.("--slide", `${slide}px`);
    for (let i = 0; i < 4; i++) deck.append(stackCard("act"));
    // The card on top is always the next to come off, so it shows that card's
    // back: an action, a piece, a value, and last the money, which lies
    // sideways in the deck the way it leaves it.
    const top = deck.lastElementChild;
    const onTop = (kind) => {
      if (!top) return;
      top.src = stackCard(kind).src;
      top.classList.toggle("sideways", kind === "cash");
    };
    const box = div("pack-box");
    const front = div("pack-front");
    const logo = el("img", "pack-logo");
    logo.src = "assets/brand/logo.webp";
    logo.alt = "";
    front.append(logo);
    box.append(front);
    // A tuck box is shut the way any pack of cards is: two small flaps folded
    // in over the end of the deck, one from each side, and over them the lid,
    // which wraps round the end from the back and tucks into the front. It
    // opens in the same order backwards: the lid out and back, the two small
    // flaps out of the way, and the deck slid out over them.
    const flaps = ["l", "r"].map((side) => div(`pack-flap ${side}`));
    const lid = div("pack-lid");
    lid.append(div("pack-lid-out"), div("pack-lid-in"));
    pack.append(...flaps, deck, box, lid);
    layer.append(pack);
    this.#sized(layer);
    document.body.append(layer);

    return new Promise((resolve) => {
      // The lid: tugged out of the front, and swung up and back over the end.
      const lidAt = T(380);
      setTimeout(() => sound.lid(), lidAt);
      lid.style.animationDelay = `${lidAt}ms`;
      lid.style.animationDuration = `${T(560)}ms`;
      lid.classList.add("open");
      // The two small flaps, folded out of the open end.
      for (const [i, f] of flaps.entries()) {
        f.style.animationDelay = `${T(820 + i * 70)}ms`;
        f.style.animationDuration = `${T(300)}ms`;
        f.classList.add("open");
      }
      // The deck slides out.
      deck.style.animationDelay = `${T(1120)}ms`;
      deck.style.animationDuration = `${T(640)}ms`;
      deck.classList.add("out");

      // Then the cards, a deck at a time.
      const order = [...Array(PACK.act).fill("act"), ...Array(PACK.item).fill("item"), ...Array(PACK.val).fill("val")];
      const start = T(1780);
      const every = T(95);
      const flight = T(520);
      order.forEach((kind, i) => {
        // Each card heard as it comes off the deck, quieter than a deal to
        // the table: fourteen of them go in a second and a half.
        setTimeout(() => {
          sound.dealt(0.32);
          onTop(order[i + 1] ?? "cash");     // what this card had under it
        }, start + i * every);
        const to = piles[kind]?.getBoundingClientRect?.();
        if (!to?.width) { this.unpacking[kind]++; return; }
        const tx = to.left + to.width / 2;
        const ty = to.top + to.height / 2;
        const f = div("pack-flier");
        f.append(stackCard(kind));
        f.style.left = `${Math.round(tx)}px`;
        f.style.top = `${Math.round(ty)}px`;
        f.style.opacity = "0";
        layer.append(f);
        // Off the top of the deck, where it lies slid out of the box.
        const dx = Math.round(cx - tx);
        const dy = Math.round(cy - slide - ty);
        const turn = (i % 2 ? 1 : -1) * (6 + (i % 3) * 4);
        const land = () => {
          f.remove?.();
          if (!this.unpacking) return;
          this.unpacking[kind]++;
          this.drawBank();
        };
        const anim = f.animate?.([
          { transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${(w / to.width).toFixed(3)}) rotate(0deg)`, opacity: 1 },
          { transform: `translate(-50%, -50%) translate(${dx}px, ${Math.round(dy - dh * 0.25)}px) scale(1.04) rotate(${turn}deg)`, opacity: 1, offset: 0.25 },
          { transform: "translate(-50%, -50%) translate(0, 0) scale(1) rotate(0deg)", opacity: 1 },
        ], { duration: flight, delay: start + i * every, easing: "cubic-bezier(0.3, 0.7, 0.3, 1)", fill: "forwards" });
        if (anim?.finished) anim.finished.then(land, land);
        else setTimeout(land, start + i * every + flight);
      });

      // Then everybody's money, the way the banker hands it out once the
      // decks are made: one card each, round the table, face down off the
      // top of the deck. It lies sideways in the pack and is turned square as
      // it goes; at each place it is turned over to the £850k on its face,
      // and the money drawn there takes over from it.
      const players = [...(this.seatOrder ?? []).map((r) => r.id), this.view?.youId]
        .filter((id) => id != null);
      const payFrom = start + order.length * every + T(260);
      const gap = T(190);
      const carry = T(560);
      const cashOf = (id) => (id === this.view?.youId
        ? this.els.youCash : this.seatEls?.get(id))?.querySelector?.(".cash");
      const paid = (id) => {
        this.unpacking?.paid?.add(id);
        cashOf(id)?.classList.remove("unpaid");
      };
      let over = payFrom;
      players.forEach((id, i) => {
        const leave = payFrom + i * gap;
        setTimeout(() => sound.dealt(), leave);
        const spot = cashOf(id);
        const to = spot?.getBoundingClientRect?.();
        const cw = spot?.offsetWidth || to?.width;
        if (!to?.width || !cw) { paid(id); return; }
        const tx = to.left + to.width / 2;
        const ty = to.top + to.height / 2;
        const f = dealtCashCard(STARTING_CASH);
        f.className += " cash-flier";
        f.style.setProperty?.("--cash-w", `${Math.round(cw)}px`);
        f.style.left = `${Math.round(tx)}px`;
        f.style.top = `${Math.round(ty)}px`;
        f.style.opacity = "0";
        layer.append(f);
        const dx = Math.round(cx - tx);
        const dy = Math.round(cy - slide - ty);
        const lie = turnOf(spot);                 // the seat's own angle
        const s0 = (dh / cw).toFixed(3);          // as long as the deck is tall
        const at = (x, y, turn, s) =>
          `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${turn.toFixed(1)}deg) scale(${s})`;
        const anim = f.animate?.([
          { transform: at(dx, dy, -90, s0), opacity: 1 },
          { transform: at(dx, Math.round(dy - dh * 0.25), -70, (Number(s0) * 1.04).toFixed(3)), opacity: 1, offset: 0.25 },
          { transform: at(0, 0, lie, 1), opacity: 1 },
        ], { duration: carry, delay: leave, easing: "cubic-bezier(0.3, 0.7, 0.3, 1)", fill: "forwards" });
        // Down, a beat, and turned over where it lies.
        const turnAt = leave + carry + T(140);
        const doneAt = turnAt + T(620);
        over = Math.max(over, doneAt);
        if (!anim) { f.remove?.(); setTimeout(() => paid(id), leave + carry); return; }
        setTimeout(() => { f.classList.remove("down"); sound.flip(); }, turnAt);
        setTimeout(() => sound.paid(50_000), turnAt + T(260));
        setTimeout(() => { paid(id); f.remove?.(); }, doneAt);
      });

      // The last card off the deck takes the deck with it; the empty box goes,
      // and the decks are whole and everybody has their money.
      const lastOff = players.length ? payFrom + (players.length - 1) * gap : start + (order.length - 1) * every;
      setTimeout(() => { deck.style.visibility = "hidden"; }, lastOff + T(30));
      const last = Math.max(start + (order.length - 1) * every + flight, lastOff + carry);
      setTimeout(() => pack.classList.add("gone"), last + T(60));
      setTimeout(() => {
        layer.remove?.();
        this.#unpacked();
        resolve();
      }, Math.max(last + T(420), over + T(60)));
    });
  }

  /**
   * Where something to do with a player is on the screen.
   *
   * Money and pieces don't live in the same place: your notes are in your hand
   * along the bottom and your pieces are in the row above them, and the bank
   * keeps its pieces in a pile beside the banker rather than behind his seal.
   * Sending a piece to somebody's wallet looks like a mistake, so it isn't.
   */
  #placeOf(id, what = "money") {
    if (id === "bank") return what === "piece" ? this.els.bankPieces : this.els.banker;
    if (id === this.view?.youId) {
      // Your pieces are laid round the curve of the table, in a layer the size
      // of the felt; a piece coming to you goes to the end of that fan.
      if (what !== "piece") return this.els.youCash;
      const fan = this.els.pouches?.children ?? [];
      return fan[fan.length - 1] ?? this.els.youCash;
    }
    return this.seatEls?.get(id) ?? null;
  }

  /**
   * Where a player's bid is heard from: where their seat is drawn (see
   * #layout: you at the bottom, everybody else round the rim by angle).
   * `distance` is 0 for you and 1 straight across, and `pan` is left or
   * right of you, never all the way.
   */
  #soundAt(id) {
    const order = this.seatOrder ?? [];
    const i = order.findIndex((r) => r.id === id);
    if (id === this.view?.youId || i < 0) return { distance: 0, pan: 0 };
    const phi = ((i + 1) * 2 * Math.PI) / (order.length + 1);
    return { distance: (1 - Math.cos(phi)) / 2, pan: -Math.sin(phi) * 0.6 };
  }

  /** Where a party to a payment is sitting. "bank" is the seal in the middle. */
  #seatOf(id) {
    return this.#placeOf(id, "money");
  }

  /**
   * Slide a card into place from wherever it came from. The plain `deal`
   * animation drops every card out of thin air; this starts it at the pile or
   * the seat it left, which is the difference between a card appearing and a
   * card being dealt to you.
   *
   * `delay` is what turns several of these into a deal rather than a flinch:
   * a dealer lays cards out one after another, and three that arrive together
   * read as one event instead of three cards. `turn` is the tilt it comes off
   * the pile at, straightened as it lands -- a card flicked off a stack is
   * never square to the table on the way.
   *
   * Every card dealt makes its own sound as it leaves the pile, at that
   * moment, not before. `key` names the card, so it is heard once however
   * often the table is redrawn under it: a redraw before it has left deals it
   * again, and one in the middle of its flight carries on with it (`move`),
   * and neither of those is a second card.
   */
  #dealFrom(cardEl, fromEl, { delay = 0, turn = 0, move: left = null, hold = 0, key = null } = {}) {
    // Heard even where there is nothing to fly it on: it is still a card dealt.
    const quick = reducedMotion();
    const wait = (quick ? Math.min(delay, 60) : delay) + hold;
    if (left == null) this.#dealSound(key, wait);

    if (!fromEl?.getBoundingClientRect || !cardEl?.getBoundingClientRect) return;
    if (!globalThis.requestAnimationFrame) return;
    // A card on the stage lands where the stage will be, not where it was.
    if (this.els.stage?.contains?.(cardEl)) this.#placeStage();

    const a = fromEl.getBoundingClientRect();
    const b = cardEl.getBoundingClientRect();
    if (!a.width || !b.width) return;

    const dx = Math.round(a.left + a.width / 2 - (b.left + b.width / 2));
    const dy = Math.round(a.top + a.height / 2 - (b.top + b.height / 2));

    // It leaves at the size of the pile it leaves, whatever size that pile is
    // drawn at, and grows into its place on the table. A fixed figure here
    // only looks right next to the one pile it was picked against.
    const scale = Math.min(1, a.width / b.width).toFixed(3);

    // Where it came from is information, not decoration -- the same reason
    // the fliers still cross -- so this is shortened rather than dropped.
    // `left` is a flight already under way when the table was redrawn: it is
    // started again for the time it had left, rather than skipped.
    // `hold` is the table not being clear yet, which no setting shortens:
    // the card waits it out whatever the speed.
    const full = quick ? 220 : Math.round(DEAL_MS * motion());
    const move = left != null ? Math.max(80, Math.min(full, Math.round(left))) : full;

    this.#takeFrom(fromEl, wait);

    cardEl.classList.remove("deal");       // the measured flight replaces it
    cardEl.style.transition = "none";
    cardEl.style.transform =
      `translate(${dx}px, ${dy}px) scale(${scale})` + (turn ? ` rotate(${turn}deg)` : "");
    cardEl.style.opacity = "0";

    requestAnimationFrame(() => {
      cardEl.style.transition =
        `transform ${move}ms cubic-bezier(0.22, 0.8, 0.3, 1) ${wait}ms,`
        + ` opacity ${Math.round(move * 0.7)}ms ease ${wait}ms`;
      cardEl.style.transform = "";
      cardEl.style.opacity = "";
    });
  }

  /**
   * The sound of one card coming off a pile, `ms` from now. A plain timer, not
   * one tied to the stage: a card dealt once and never dealt again by the next
   * redraw would otherwise go silent whenever a redraw came first.
   */
  #dealSound(key, ms = 0) {
    if (this.#asleep()) return;
    if (key) {
      this.dealtKeys ??= new Set();
      if (this.dealtKeys.has(key)) return;
      this.dealtKeys.add(key);
      if (this.dealtKeys.size > 200) this.dealtKeys = new Set([key]);
    }
    if (ms > 0) setTimeout(() => sound.dealt(), ms);
    else sound.dealt();
  }

  /**
   * The pile letting go of a card.
   *
   * `#dealFrom` starts the card at the pile, which says where it came from;
   * this is the other half of the same moment, the stack moving as the top
   * card comes off it. Without it the piles are scenery that silently get
   * thinner, and the card looks like it was merely passing the deck.
   *
   * Only a pile does this. A piece bought off another player starts at their
   * seat, and a seat that bobbed every time somebody lost something would be
   * saying something the table does not mean.
   *
   * It is animated on the element rather than through a class because
   * `fillStack` rewrites the stack's className on every redraw, and a redraw
   * very often lands in the middle of a deal.
   */
  #takeFrom(el, delay = 0) {
    if (!el?.classList?.contains?.("deck-stack")) return;
    if (reducedMotion()) return;
    el.animate?.(
      [
        { transform: "translateY(0) scale(1)" },
        { transform: "translateY(-3px) scale(1.05)", offset: 0.35 },
        { transform: "translateY(0) scale(1)" },
      ],
      { duration: Math.round(340 * motion()), delay, easing: "ease-out" },
    );
  }

  /**
   * Send something across the table from one place to another.
   *
   * It is drawn over the whole screen rather than inside the table's layout,
   * because it has to cross from a seat to the banker and back, and anything
   * on the way would otherwise clip it. Returns false when there is nothing to
   * animate on -- the tests have no layout, and nobody is looking at them.
   */
  #fly(node, fromEl, toEl, { cls = "", scale = 0.8, seconds: base = 0.95, turn = 0 } = {}) {
    if (!fromEl?.getBoundingClientRect || !toEl?.getBoundingClientRect) return false;
    if (!document.body || !globalThis.requestAnimationFrame) return false;

    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    if (!a.width || !b.width) return false;         // not drawn, or drawn and gone
    // Its flight is in the stylesheet, scaled by --motion, which a flier
    // takes with it off the table (#sized); only the clean-up is timed here.
    const seconds = base * motion();

    // If it is coming off one of the banker's piles, the pile says so. Every
    // card that leaves a stack moves the stack, whether it is being dealt to
    // the table here or flown across it to somebody's place.
    this.#takeFrom(fromEl);

    node.className += " flier" + (cls ? " " + cls : "");
    node.style.left = `${a.left + a.width / 2}px`;
    node.style.top = `${a.top + a.height / 2}px`;
    if (turn) node.style.transform = `translate(-50%, -50%) rotate(${turn}deg)`;
    this.#sized(node);
    document.body.append(node);

    const dx = Math.round(b.left + b.width / 2 - (a.left + a.width / 2));
    const dy = Math.round(b.top + b.height / 2 - (a.top + a.height / 2));

    requestAnimationFrame(() => {
      node.style.transform =
        `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${scale})`;
      node.style.opacity = "0";
    });
    setTimeout(() => node.remove?.(), seconds * 1000 + 150);
    this.#busy(seconds * 1000 + 150);
    return true;
  }

  #flyMoney(fromEl, toEl, amount, where = null, yours = false) {
    if (!this.#fly(cashCard(amount, { size: "cash-mini" }), fromEl, toEl)) return;
    if (yours) sound.spent(amount); else sound.paid(amount, where);
  }

  /**
   * A piece changing hands, as the card it is.
   *
   * This is the whole of how you see what somebody else did. A piece quietly
   * appearing in a rival's row says nothing about where it came from; the same
   * card crossing the felt from the seat it left says who lost it, who has it
   * now, and that the two facts are the same event.
   *
   * It is one card the whole way: it leaves at the size and angle it lay at
   * and is put down at the size and angle of its new place, where the piece
   * drawn there has been kept out of sight for it, and takes over on the same
   * frame. Coming to you, its value card slides out from under it as it goes,
   * to lie the way your pouch shows it. Off the bank's pile it turns face up
   * on the way, and going back to the bank it turns face down onto the pile.
   * `from` is where it lay, when the caller knows better than the seat.
   */
  #flyPiece(e, from = null) {
    const name = e.pieceName;
    if (!name) return;
    const toId = e.to ?? e.who;
    const toBank = toId === "bank";
    const fromBank = e.from === "bank";
    const dest = toBank ? null : this.pieceEls?.get(e.pieceId);
    const quick = reducedMotion();
    const ms = quick ? 240 : Math.round(760 * motion());

    // Where it leaves from: where it lay, if it was lying on the table.
    const start = (from?.w ? from : null)
      ?? (fromBank ? null : this.spots?.get(e.pieceId))
      ?? this.#restOf(this.#placeOf(e.from, "piece"), { card: fromBank });
    // And where it is going.
    const mine = dest?.classList?.contains("pouch");
    const end = toBank
      ? this.#restOf(this.els.bankPieces)
      : this.#restOf(mine ? dest.querySelector?.(".card-piece") : dest);

    const card = pieceCard(name, { size: "card-mini", down: fromBank });
    const flown = start && end && this.#flyCard(card, start, end, {
      ms, z: 2,
      turnOver: fromBank ? true : toBank ? false : null,
      done: () => this.#land(e.pieceId),
    });
    if (!flown) {
      // Nothing to fly it on (no layout, or nowhere to start): as it was.
      this.#land(e.pieceId);
      this.#fly(pieceCard(name, { size: "card-mini" }), this.#placeOf(e.from, "piece"),
        this.#placeOf(toId, "piece"), { cls: "flier-card", scale: 1, seconds: 0.78, turn: -6 });
      return;
    }
    if (dest) this.#await(e.pieceId, ms + 600);

    // Yours: its value card comes with it, out from under it, to lie where
    // the pouch shows it. Only on your screen, and only your own value.
    const strip = mine ? this.#restOf(dest.querySelector?.(".pouch-strip")) : null;
    const value = mine ? this.view?.you?.pieces?.find((p) => p.id === e.pieceId)?.value : null;
    if (strip && value != null) {
      this.#flyCard(pouchValueCard(value), start, strip, { ms, z: 1 });
    }
  }

  /**
   * Where a card lies on the screen, as a flight needs it: its middle, its own
   * width before anything scales it, and how far it is turned. Seats and your
   * pieces are turned to lie along the curve of the table, and a card that
   * arrived square to the screen would snap round at the last moment.
   * Without `card`, the thing measured is a seat or a place rather than a
   * card, and its width says nothing about a card's: the flier keeps its own.
   */
  #restOf(node, { card = true } = {}) {
    const r = node?.getBoundingClientRect?.();
    if (!r?.width) return null;
    return {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      w: card ? node.offsetWidth || r.width : null,
      turn: card ? turnOf(node) : 0,
    };
  }

  /**
   * A card picked up from one place on the table and put down in another, in
   * one movement: lifted a little as it goes, turned on the way to the angle
   * it will lie at, and never faded. `turnOver` turns it face up (true) or
   * face down (false) in the air. Returns false if there is nothing to fly it
   * on, so the caller can put the card down some other way.
   */
  #flyCard(card, from, to, { ms, delay = 0, z = 0, turnOver = null, done = null } = {}) {
    if (!from || !to || !document.body || !globalThis.requestAnimationFrame) return false;
    card.className += " flier flier-landing";
    card.style.left = `${Math.round(from.x)}px`;
    card.style.top = `${Math.round(from.y)}px`;
    card.style.zIndex = String(20 + z);
    this.#sized(card);
    document.body.append(card);
    const w0 = card.offsetWidth;
    if (!w0 || !card.animate) { card.remove?.(); return false; }

    // The shorter way round, whichever way the two places are turned.
    const spin = ((((to.turn - from.turn) % 360) + 540) % 360) - 180;
    const s0 = (from.w ?? w0) / w0;
    const s1 = (to.w ?? w0) / w0;
    const at = (x, y, turn, s) =>
      `translate(-50%, -50%) translate(${Math.round(x - from.x)}px, ${Math.round(y - from.y)}px) rotate(${turn.toFixed(1)}deg) scale(${s.toFixed(3)})`;
    // Picked up: half way there it is a touch larger, as if nearer the eye.
    const lift = Math.max(s0, s1) * 1.08;
    const anim = card.animate([
      { transform: at(from.x, from.y, from.turn, s0) },
      { transform: at((from.x + to.x) / 2, (from.y + to.y) / 2 - 10, from.turn + spin * 0.55, lift), offset: 0.5 },
      { transform: at(to.x, to.y, from.turn + spin, s1) },
    ], { duration: ms, delay, easing: "cubic-bezier(0.32, 0.72, 0.3, 1)", fill: "both" });

    if (turnOver != null) {
      const inner = card.querySelector?.(".card-inner");
      if (inner) inner.style.transition = `transform ${Math.round(ms * 0.5)}ms ease-in-out`;
      setTimeout(() => card.classList.toggle("down", !turnOver), delay + Math.round(ms * 0.22));
    }

    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      done?.();          // the card in its place shown...
      card.remove?.();   // ...and this one gone, in the same frame
    };
    anim.finished?.then(finish, finish);
    setTimeout(finish, delay + ms + 400);   // a page with no frames still lands
    this.#busy(delay + ms + 50);
    return true;
  }

  /** Whoever that is, as the table would say it. */
  #nameOf(id) {
    const v = this.view;
    if (!v || !id) return "";
    if (id === v.youId) return "You";
    return v.others.find((r) => r.id === id)?.name ?? "";
  }

  /**
   * A bid, as the money it is, landing on the pile standing on the lot.
   *
   * Everybody's goes the same way, your own included: what you are watching is
   * the money arriving on the table, and it would be an odd table where your
   * own bid was the one that teleported.
   */
  #flyBid(whoId, amount) {
    const pile = this.els.bidPile;
    const from = this.#placeOf(whoId, "money");
    if (!amount || !pile || !from) return;
    // What they said, on its way from their seat to the middle of the table.
    const said = amountInto(div("bid-bubble"), bidText(amount));
    const onto = pile.querySelector?.(".bid-bubble") ?? pile;
    if (this.#fly(said, from, onto, { cls: "flier-bid", scale: 1, seconds: 0.64 })) {
      // The pile takes the knock of it a moment later, as it lands.
      setTimeout(() => {
        pile.classList?.add("struck");
        setTimeout(() => pile.classList?.remove("struck"), 400);
      }, Math.round(420 * motion()));
    }
  }

  /**
   * A piece that has just changed hands. Not on a quiet redraw (while you are
   * choosing), and not one already waiting for the card flying it there.
   */
  #isNew(pieceId, ownerId) {
    if (this.quiet || this.landing?.has(pieceId) || this.#asleep()) return false;
    return Boolean(this.prevOwners) && this.prevOwners.get(pieceId) !== ownerId;
  }

  /**
   * A piece drawn in its new place before the card carrying it there has set
   * off: the board moves on at once, and the flight is played a frame or a
   * beat later. It is kept out of sight until that card is put down on it --
   * or, if no flight ever comes for it, `ms` from now.
   */
  #await(pieceId, ms = 1600) {
    if (!pieceId) return;
    this.landing ??= new Map();
    clearTimeout(this.landing.get(pieceId));
    this.landing.set(pieceId, setTimeout(() => this.#land(pieceId, true), ms));
    this.pieceEls?.get(pieceId)?.classList.add("landing");
  }

  /**
   * The piece shown in its place, on the frame the card flying it there is
   * taken away. `late` is the fallback for a piece nothing flew in: it is put
   * down gently rather than popping up.
   */
  #land(pieceId, late = false) {
    if (!this.landing?.has(pieceId)) return;
    clearTimeout(this.landing.get(pieceId));
    this.landing.delete(pieceId);
    const node = this.pieceEls?.get(pieceId);
    node?.classList.remove("landing");
    if (late) node?.classList.add("arrive");
  }

  /** Note a piece as drawn, hidden if the card bringing it has not landed. */
  #track(node, pieceId) {
    this.pieceEls.set(pieceId, node);
    if (this.landing?.has(pieceId)) node.classList.add("landing");
    return node;
  }

  /**
   * Where every piece on the table lies, noted before the seats are drawn
   * again, so a piece that changes hands can leave from where it was rather
   * than from somewhere near its old owner. A piece waiting to be landed is
   * not where it is drawn, so its last real place is kept.
   */
  #noteSpots() {
    if (!this.pieceEls?.size || this.#asleep()) return;
    this.spots ??= new Map();
    for (const [id, node] of this.pieceEls) {
      if (this.landing?.has(id) || !node.isConnected) continue;
      const card = node.classList?.contains("pouch") ? node.querySelector?.(".card-piece") : node;
      const spot = this.#restOf(card);
      if (spot) this.spots.set(id, spot);
    }
  }

  /** "unpaid" while their money has not come out of the pack to them yet. */
  #unpaid(id) {
    return this.unpacking && !this.unpacking.paid?.has(id) ? "unpaid" : "";
  }

  #moneyMoved(id) {
    return Boolean(this.prevMoney) && this.prevMoney.get(id) !== this.money.get(id);
  }

  drawBank() {
    const v = this.view;
    if (!v) return;
    // While the pack is being opened, each deck is only as thick as the cards
    // that have landed on it so far.
    const u = this.unpacking;
    const part = (n, kind) => (u ? Math.round((n * u[kind]) / PACK[kind]) : n);
    fillStack(this.els.bankDeck, part(v.deckCount, "act"), 5, "act");
    fillStack(this.els.bankPieces, part(v.bankCount, "item"), 2, "item");
    fillStack(this.els.bankPool, part(v.poolCount, "val"), 2, "val");
    // Counted once the pack is open and the decks are whole, and not before.
    this.els.bankDeckN.textContent = u ? "\u00a0" : v.deckCount;
    this.els.bankPiecesN.textContent = u ? "\u00a0" : v.bankCount;
  }

  /**
   * Everybody else, round the table in the order they play: the player after
   * you sits on your left and the table goes on round clockwise, so the go
   * travels round the felt the way it would round a real one. Where each seat
   * goes on the curve, and how it is turned, is #layout's business.
   */
  drawRivals() {
    // Where everybody's pieces lie, before they are drawn again (drawYou
    // follows, and its pieces are in the same list).
    this.#noteSpots();
    const host = this.els.seats;
    if (host) host.innerHTML = "";
    this.seatEls = new Map();        // so money knows where to fly
    this.pieceEls = new Map();

    this.seatOrder = seatingOrder(this.view);
    for (const r of this.seatOrder) {
      const seat = this.#seatEl(r);
      this.seatEls.set(r.id, seat);
      host?.append(seat);
    }
  }

  #seatEl(r) {
    const a = this.view.auction;
    const seat = div("seat"
      + (r.id === this.view.activeId ? " turn" : "")
      // Who the table is waiting on inside an auction, which is very often
      // not the person whose go it is.
      + (a && a.turnId === r.id ? " bidding" : "")
      // Passed, and so out of this auction: greyed out, so a pass is seen.
      + (a?.passed?.includes(r.id) ? " passed" : "") + (r.away ? " away" : "")
      // A private auction is somebody's own piece being sold out from under
      // them. Marking their seat is how you know whose it is without a word.
      + (a && a.ownerId === r.id ? " selling" : ""));

    // The lamp over their place: a little warm light on the wood under their
    // cards, brighter while the table waits on them (see app.css).
    seat.append(div("lamp"));

    const head = div("seat-head");
    head.append(div("turn-dot"));
    // A general's head beside their name (Dani, Dec 2026).
    if (this.reads?.has(r.name) && this.reads.icon) {
      const face = el("span", "seat-face");
      face.setAttribute?.("aria-hidden", "true");
      face.innerHTML = this.reads.icon(r.name);
      head.append(face);
    }
    head.append(el("span", "seat-name", r.name));
    // A computer player you can keep a read on: tap their name.
    if (this.reads?.has(r.name)) {
      head.classList.add("readable");
      head.setAttribute?.("role", "button");
      head.setAttribute?.("aria-label", `Your read on ${r.name}`);
      head.addEventListener?.("click", (ev) => { ev?.stopPropagation?.(); this.#readPanel(r.name); });
    }
    if (r.holdsLock) head.append(div("mark-lock"));
    if (r.hasEye) head.append(div("mark-eye"));
    seat.append(head);

    // One row along the rim: their money, then the pieces they own, fanned,
    // with air between the two. A seat is turned to lie along the edge of the
    // table, so it is kept long and shallow rather than stacked. What they
    // last played is not here: a card is held up in the middle for the move it
    // belongs to and then gone, rather than left lying at their place under
    // whatever it started.
    const cards = div("seat-cards");
    const theirs = cashCard(r.money, { size: "cash-mini", extra: this.#unpaid(r.id) || (this.#moneyMoved(r.id) ? "settle" : "") });
    if (theirs.dataset) theirs.dataset.owner = r.name;
    cards.append(theirs);

    // Their pieces, small, and nothing else: no value card peeks out from
    // behind somebody else's piece. Side by side, the way they'd be laid in
    // front of you, until the seat runs out of rim: then #layout overlaps them
    // just as much as it has to and no more.
    const fan = div("piece-fan");
    const n = r.pieces.length;
    for (const pc of r.pieces) {
      // Just come to them: out of sight until the card crossing the table to
      // them is put down here.
      if (this.#isNew(pc.id, r.id)) this.#await(pc.id);
      const card = pieceCard(pc.name, { size: "card-mini", locked: pc.locked });
      // Somebody else's: tapped, it can be marked, and your mark is on it.
      if (card.dataset) card.dataset.theirs = "1";
      const mark = this.marks[pc.name];
      if (MARKS[mark]) {
        const badge = div(`your-mark mark-${mark}`);
        badge.append(markIcon(mark));
        card.append(badge);
      }
      this.#pickable(card, pc.id);
      fan.append(this.#track(card, pc.id));
    }
    if (n) cards.append(fan);
    seat.append(cards);
    return seat;
  }

  drawYou() {
    const v = this.view;
    const you = v.you;
    const a = v.auction;

    // Just "You": everybody knows who they are.
    this.els.youName.textContent = "You";

    // Every other seat lifts when the table comes round to it. Yours is the one
    // that was missing that, which is a strange thing for the only seat you
    // cannot see from the outside.
    this.els.you?.classList?.toggle("turn", v.activeId === v.youId && !a);
    this.els.you?.classList?.toggle("bidding", Boolean(a) && a.turnId === v.youId);
    this.els.you?.classList?.toggle("passed", Boolean(a?.passed?.includes(v.youId)));

    this.els.youMarks.innerHTML = "";
    if (v.holdsLock) this.els.youMarks.append(div("mark-lock"));
    if (v.hasEye) this.els.youMarks.append(div("mark-eye"));

    // Your pieces, fanned round the curve of the table in front of you, each
    // with its value card sticking out above it, toward the middle of the
    // table -- clear of the rim, and drawn over the piece rather than lost in
    // its shadow.
    const box = this.els.pouches;
    box.innerHTML = "";
    for (const pc of you.pieces) {
      const pouch = div("pouch" + (pc.locked ? " locked" : ""));
      if (this.#isNew(pc.id, v.youId)) this.#await(pc.id);
      const card = pieceCard(pc.name, { locked: pc.locked });
      if (card.dataset) card.dataset.worth = String(pc.value);
      pouch.append(valueStrip(pc.value), card);
      this.#pickable(pouch, pc.id);
      box.append(this.#track(pouch, pc.id));
    }

    // Your money: one card, lying flat in the band inside the rim, with your
    // total on it -- drawn as everybody else's is, just the number.
    const cash = this.els.youCash;
    cash.innerHTML = "";
    const yours = cashCard(you.money, { size: "cash-mini", extra: this.#unpaid(v.youId) || (this.#moneyMoved(v.youId) ? "settle" : "") });
    if (yours.dataset) yours.dataset.owner = "";
    cash.append(yours);
  }

  /**
   * Fit everything to the table, and the table to the screen.
   *
   * The felt is a casino table: two half circles joined by straight sides, as
   * wide as the screen and as tall as it (the stylesheet draws it). Here the
   * players are sat round it. Everybody else is spaced evenly round the
   * middle of the table by angle -- four players a quarter turn apart, five a
   * fifth -- with you at the bottom, and each seat is turned to lie along the
   * rim where it sits, the way a player's cards lie along the edge in front of
   * them. Your own pieces fan round the near curve the same way.
   *
   * Then whatever room is left in the middle goes to the banker's decks, the
   * lot and the questions. Card sizes come from the size of the felt, so a
   * small phone gets small cards rather than cards hanging off the table.
   *
   * Every card is checked against the curve and moved in until all four of
   * its corners are on the felt.
   */
  #layout() {
    const felt = this.els.felt;
    const W = felt?.clientWidth;
    const H = felt?.clientHeight;
    if (!W || !H || !globalThis.getComputedStyle) return;   // nothing to fit, or no screen

    const R = W / 2;
    const EDGE = 6;                                  // the least felt round any card
    const GAP = Math.max(6, Math.round(W * 0.022));  // between decks, and between values
    // The middle of the table is three rows inside the line round the felt --
    // the decks, the lot, and what you press -- all as wide as the line, less
    // this much air at each side.
    const AIR = 6;
    const set = (k, v) => this.els.table?.style.setProperty?.(k, `${Math.round(v)}px`);

    // On the felt? Measured from the spine of the table, the line joining the
    // centres of its two ends: anything within the radius of it is.
    const inside = (x, y, m = EDGE) => {
      const cy = Math.min(Math.max(y, R), H - R);
      return Math.hypot(x - R, y - cy) <= R - m;
    };
    const cornersOf = (cx, cy, w, h, deg) => {
      const a = (deg * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
        .map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
    };
    const boxOf = (pts) => ({
      left: Math.min(...pts.map((p) => p[0])), right: Math.max(...pts.map((p) => p[0])),
      top: Math.min(...pts.map((p) => p[1])), bottom: Math.max(...pts.map((p) => p[1])),
    });
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    /* ---- the small cards first: the seats are made of them ---- */

    // Five or more round the table puts two of them in the far curve, turned
    // across it, where a seat takes far more of the height: so they are drawn
    // a little smaller.
    const crowd = (this.seatOrder?.length ?? 0) >= 4 ? 0.092 : 0.105;
    const wMini = clamp(Math.round(W * crowd), 28, 46);
    set("--w-mini", wMini);
    set("--cash-mini-w", wMini * 1.4);
    set("--line-inset", W * 0.2);
    set("--deck-gap", GAP);

    /* ---- everybody else, round the rim ---- */

    const order = this.seatOrder ?? [];
    const n = order.length + 1;
    const seatBoxes = [];
    let depth = 0;
    // How far out from the middle of the table the rim is, going this way.
    const rimAt = (dx, dy) => {
      let lo = 0;
      let hi = H;
      for (let k = 0; k < 28; k++) {
        const mid = (lo + hi) / 2;
        if (inside(W / 2 + dx * mid, H / 2 + dy * mid, 0)) lo = mid; else hi = mid;
      }
      return lo;
    };
    const SIDE_BY_SIDE = 6;                          // px between pieces with room to spare
    const NEIGHBOURS = 12;                           // the least air between two seats
    order.forEach((r, i) => {
      const seat = this.seatEls?.get(r.id);
      if (!seat) return;
      // Their pieces side by side to start with, every time, so a seat that
      // was squeezed gets its room back when the screen grows or a piece goes.
      const fanEl = seat.querySelector?.(".piece-fan");
      fanEl?.style.setProperty?.("--fan-step", `${SIDE_BY_SIDE}px`);
      let w = seat.offsetWidth;
      let h = seat.offsetHeight;

      // Out from the middle of the table at this player's angle, to the rim.
      // Angles run clockwise on the screen from you at the bottom.
      const theta = ((90 + ((i + 1) * 360) / n) * Math.PI) / 180;
      const dx = Math.cos(theta);
      const dy = Math.sin(theta);
      const lo = rimAt(dx, dy);
      const bx = W / 2 + dx * lo;
      const by = H / 2 + dy * lo;

      // Which way is out, at that point of the rim, and so how the seat lies:
      // along the edge, facing whoever sits there, as the table looks from
      // above. The top of each seat points at the middle of the table, so the
      // player across from you is upside down to you, as they would be.
      const spine = Math.min(Math.max(by, R), H - R);
      const len = Math.hypot(bx - R, by - spine) || 1;
      const nx = (bx - R) / len;
      const ny = (by - spine) / len;
      let rot = (Math.atan2(ny, nx) * 180) / Math.PI - 90;
      while (rot > 180) rot -= 360;
      while (rot <= -180) rot += 360;

      // The room this seat has along the rim: from half way to the player on
      // one side of it to half way to the one on the other, measured a seat's
      // depth in from the edge, where the curve has narrowed it. Only once the
      // pieces laid side by side would be wider than that do they overlap, and
      // then only by as much as it takes, up to a sliver of each still showing.
      const pieces = fanEl?.children?.length ?? 0;
      if (pieces >= 2) {
        const half = Math.PI / n;
        const [p, q] = [theta - half, theta + half].map((a) => {
          const ex = Math.cos(a);
          const ey = Math.sin(a);
          const d = Math.max(0, rimAt(ex, ey) - EDGE - h);
          return [W / 2 + ex * d, H / 2 + ey * d];
        });
        // Along the rim at this seat: square to the way out of the table there.
        const room = Math.abs((q[0] - p[0]) * -ny + (q[1] - p[1]) * nx) - NEIGHBOURS;
        if (w > room) {
          const most = wMini * 0.78;
          const tuck = Math.min(most, (w - room) / (pieces - 1) - SIDE_BY_SIDE);
          fanEl.style.setProperty?.("--fan-step", `${(-tuck).toFixed(1)}px`);
          w = seat.offsetWidth;
          h = seat.offsetHeight;
        }
      }
      depth = Math.max(depth, h);

      // In from the rim until the name, which is nearest it, is on the felt.
      const head = seat.querySelector?.(".seat-head");
      const headW = head?.offsetWidth || w;
      const headH = head?.offsetHeight || 14;
      let d = EDGE + h / 2;
      const nameAt = () => cornersOf(bx - nx * (d - h / 2 + headH / 2), by - ny * (d - h / 2 + headH / 2), headW, headH, rot);
      for (let k = 0; k < 150 && !nameAt().every(([x, y]) => inside(x, y)); k++) d += 1;
      const cx = bx - nx * d;
      const cy = by - ny * d;
      seat.style.transform =
        `translate(${(cx - w / 2).toFixed(1)}px, ${(cy - h / 2).toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
      // So your marks on their pieces can turn back upright: a thumbs up at
      // the far side of the table must not read as a thumbs down.
      seat.style.setProperty?.("--seat-rot", `${rot.toFixed(1)}deg`);
      seatBoxes.push(boxOf(nameAt()));
      seatBoxes.push(...this.#curveSeat(seat, { cx, cy, w, h, d, rot, bx, by, nx, ny, R, H, cornersOf }).map(boxOf));
    });

    /* ---- the cards in the middle, from the room the seats leave ---- */

    // Three decks side by side across the line round the felt, filling it,
    // and never in among the seats on the two long sides. Then, if the middle
    // of the table is too short for the decks, the lot and a question at that
    // size, smaller again.
    const across = W - 2 * (EDGE + depth + GAP) - 2 * GAP;
    const line = W * 0.6 - 2 * AIR - 8;            // less the banker's own padding
    let wCard = clamp(Math.floor(Math.min(across, line - 2 * GAP) / 3), 38, 140);
    const fit = (w) => this.#fitMiddle({ W, H, R, EDGE, GAP, AIR, wCard: w, seatBoxes, inside, cornersOf, set, clamp });
    // Roughly what the middle holds, by card width: a deck and a row of
    // values, each a card high, and under them a bid and a question. Smaller
    // cards also leave more room, because your place shrinks with them, so
    // the largest size that fits is searched for rather than worked out.
    const need = (w) => 3 * w * 1.397 + 70;
    if (need(wCard) > fit(wCard)) {
      let lo = 38;
      let hi = wCard - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (need(mid) <= fit(mid)) lo = mid; else hi = mid - 1;
      }
      wCard = lo;
      fit(wCard);
    }
  }

  /**
   * One seat's money and pieces, each laid along the rim where it lies: round
   * the curve at the ends of the table, straight along its sides, the way
   * your own are. The seat itself is a straight row turned to the rim at its
   * middle; here each card is moved from its place in that row to the same
   * distance along the rim, and turned to face it there. Moved with the
   * `translate` and `rotate` properties, because `transform` is what the cards
   * are dealt and turned over with. Returns the corners of each card.
   */
  #curveSeat(seat, { cx, cy, w, h, d, rot, bx, by, nx, ny, R, H, cornersOf }) {
    const row = seat.querySelector?.(".seat-cards");
    const cards = [...(row?.querySelectorAll?.(".cash, .card-mini") ?? [])];
    const old = seat.querySelector?.(".seat-ring");
    old?.remove?.();
    seat.classList?.remove("curved");
    if (!cards.length || !row.offsetWidth) return [];
    const deep = Math.max(...cards.map((c) => c.offsetHeight));
    const mid = d - (row.offsetTop + row.offsetHeight / 2 - h / 2);   // the row's middle, in from the rim
    // Spaced along their inner edges, which is where cards on a curve crowd.
    const r = Math.max(12, R - mid - deep / 2);
    const L = Math.max(0, H - 2 * R);
    const Q = (r * Math.PI) / 2;
    const all = 4 * Q + 2 * L;
    // Along the rim, clockwise from the middle of the far end: the way out at
    // that point, and the point itself `r` out from the table's spine.
    const at = (s) => {
      s = ((s % all) + all) % all;
      const arc = (a, y) => ({ n: [Math.sin(a), -Math.cos(a)], c: [R, y] });
      if (s < Q) return arc(s / r, R);
      if (s < Q + L) return { n: [1, 0], c: [R, R + s - Q] };
      if (s < 3 * Q + L) return arc((s - L) / r, H - R);
      if (s < 3 * Q + 2 * L) return { n: [-1, 0], c: [R, H - R - (s - 3 * Q - L)] };
      return arc((s - 2 * L) / r, R);
    };
    const s0 = by < R ? r * Math.atan2(nx, -ny)
      : by > H - R ? L + r * ((Math.atan2(nx, -ny) + 2 * Math.PI) % (2 * Math.PI))
      : nx > 0 ? Q + by - R : 3 * Q + L + (H - R - by);
    const spot = (u, out) => {                      // `u` along the seat's own row, `out` from the spine
      const { n, c } = at(s0 - u);
      const turn = (Math.atan2(n[1], n[0]) * 180) / Math.PI - 90;
      return { x: c[0] + n[0] * out, y: c[1] + n[1] * out, turn: ((((turn - rot) % 360) + 540) % 360) - 180 };
    };
    // From the table's own terms into the seat's, which is turned.
    const a = (-rot * Math.PI) / 180;
    const local = (x, y) => [
      (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
      (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
    ];
    let most = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const shapes = cards.map((card) => {
      const cw = card.offsetWidth;
      const u = row.offsetLeft + card.offsetLeft + cw / 2 - w / 2;
      const v = row.offsetTop + card.offsetTop + card.offsetHeight / 2 - h / 2;
      lo = Math.min(lo, u - cw / 2);
      hi = Math.max(hi, u + cw / 2);
      const p = spot(u, R - mid);
      const [x, y] = local(p.x, p.y);
      most = Math.max(most, Math.abs(p.turn));
      card.style.translate = `${(x - u).toFixed(1)}px ${(y - v).toFixed(1)}px`;
      card.style.rotate = `${p.turn.toFixed(1)}deg`;
      // So your mark on it still turns back upright.
      card.style.setProperty?.("--seat-rot", `${(rot + p.turn).toFixed(1)}deg`);
      return cornersOf(p.x, p.y, cw, card.offsetHeight, rot + p.turn);
    });
    // The line drawn round a seat that is bidding or being sold from is a box;
    // round a curved row it has to be curved too (.seat-ring, app.css).
    if (most > 1 && globalThis.document?.createElementNS) {
      const from = R - mid - deep / 2 - 4;
      const to = R - (d - h / 2) + 3;
      // Two curved sides and two straight, met at each corner by a bend.
      const r = 8;
      const [a, b] = [lo - 5, hi + 5];
      const say = (u, out) => { const p = spot(u, out); return local(p.x, p.y).map((z) => z.toFixed(1)).join(" "); };
      const side = (u0, u1, out) => Array.from({ length: 23 }, (_, k) => say(u0 + ((u1 - u0) * k) / 22, out)).join("L");
      const line = `M${side(a + r, b - r, to)}Q${say(b, to)} ${say(b, to - r)}L${say(b, from + r)}Q${say(b, from)} `
        + `${side(b - r, a + r, from)}Q${say(a, from)} ${say(a, from + r)}L${say(a, to - r)}Q${say(a, to)} ${say(a + r, to)}Z`;
      const NS = "http://www.w3.org/2000/svg";
      const ring = document.createElementNS(NS, "svg");
      ring.setAttribute("class", "seat-ring");
      ring.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", line);
      ring.append(path);
      seat.append(ring);
      seat.classList.add("curved");
    }
    return shapes;
  }

  /**
   * Your place round the near curve, and the middle of the table, for cards
   * `wCard` wide. Returns the height the middle was left with.
   */
  #fitMiddle({ W, H, R, EDGE, GAP, AIR, wCard, seatBoxes, inside, cornersOf, set, clamp }) {
    set("--w-card", wCard);
    set("--cash-w", clamp(wCard * 1.9, 80, 160));

    /* ---- you, round the near curve ---- */

    const C = { x: R, y: H - R };                  // the centre of the near curve

    // Your money first, because everything else of yours is placed off it: it
    // lies at the near edge, as low as its two bottom corners can go and still
    // be on the felt. The money is the one thing on this table that is yours,
    // so it is the one nearest you.
    //
    // It gives way a little to the right for each piece you own, because the
    // pieces go the other way and the two of them together want to sit across
    // the bottom of the table rather than in the corner of it. With nothing
    // won it is dead centre.
    const pouches = [...(this.els.pouches?.children ?? [])];
    const m = pouches.length;
    const cash = this.els.youCash;
    // The same size as everybody else's.
    const cw = cash?.offsetWidth
      || parseFloat(this.els.table?.style?.getPropertyValue?.("--cash-mini-w")) || 54;
    const ch = cash?.offsetHeight || cw * 0.7154;
    const off = Math.min(m, 3) * wCard * 0.22;
    const rCash = Math.sqrt(Math.max(0, (R - EDGE) ** 2 - (cw / 2 + off) ** 2));
    // "You" goes under it, nearest the rim, the way everybody else's name lies
    // at the edge of the table under their money -- so the money comes up just
    // far enough for the name's own corners to stay on the felt as well.
    const head = this.els.youHead;
    const hw = head?.offsetWidth || 0;
    const hh = head?.offsetHeight || 14;
    const rHead = Math.sqrt(Math.max(0, (R - EDGE) ** 2 - (hw / 2 + off) ** 2));
    const cashBottom = Math.min(C.y + rCash, C.y + rHead - hh - 2);
    const cashTop = cashBottom - ch;
    const headY = cashBottom + 2;
    const cashX = C.x + off;                       // the middle of the money
    if (cash) cash.style.transform = `translate(${(cashX - cw / 2).toFixed(1)}px, ${cashTop.toFixed(1)}px)`;

    // Then your pieces, fanned round the curve from the edge of the money and
    // going clockwise -- which on the screen is to the left, and is the way
    // the table itself runs. Every place at this table reads the same: money,
    // a gap, then what that money bought.
    const STEP = 44;                               // degrees between pieces, at most
    const SPLIT = Math.max(10, Math.round(wCard * 0.18));   // the air after the money
    // Turned the whole way round the curve, the pieces furthest from you end
    // up nearly on their side -- and these are the cards whose value you have
    // to read. So each one takes most, not all, of the angle of the place it
    // lies in -- enough to stay in the band between the rim and the line --
    // and keeps its value card pointing out at the rim.
    const TILT = 0.8;
    const REACH = 100;
    const SPACED = 1.15;                           // a card's width and 15% more, edge to edge

    // Walk the four edges of a card and ask something of every point on them.
    const edges = (pts, hit) => pts.some((pt, k) => {
      const next = pts[(k + 1) % 4];
      for (let t = 0; t <= 1; t += 0.125) {
        if (hit(pt[0] + (next[0] - pt[0]) * t, pt[1] + (next[1] - pt[1]) * t)) return true;
      }
      return false;
    });
    const placeW = Math.max(cw, hw);               // your money and the name under it
    const onCash = (x, y) =>
      x > cashX - placeW / 2 - SPLIT && x < cashX + placeW / 2 + SPLIT &&
      y > cashTop - SPLIT && y < headY + hh + SPLIT;
    const onSeat = (x, y) => seatBoxes.some((b) =>
      x > b.left - GAP && x < b.right + GAP && y > b.top - GAP && y < b.bottom + GAP);
    // Your place is the band between the rim and the line inside it: no piece
    // of yours reaches over the line into the middle of the table.
    const LINE = R * 0.6;                          // the line's own radius
    const offLine = ([x, y]) => Math.hypot(x - R, y - Math.min(Math.max(y, R), H - R)) >= LINE + 1;

    // The fan for pieces `pw` wide (a pouch is the piece and the strip of its
    // value card showing under it).
    const fanFor = (pw, spaced = true) => {
      const ph = Math.round(pw * 1.69);
      // How far out the fan sits. Squared up to the curve its corners would
      // just reach the rim -- but a piece is laid at an easier angle than the
      // place it sits in (see TILT), so it does not present its narrow side to
      // the rim and needs room for its furthest corner whichever way it is
      // turned. The spare pixel matters: "just reaches the rim" and "is off
      // the felt" are the same number, and the walk below asks that of every
      // corner before it lets the fan take another step round.
      const rOut = Math.sqrt(Math.max(0, (R - EDGE) ** 2 - (pw / 2) ** 2)) - 1;
      const rc = Math.min(rOut - ph / 2, R - EDGE - 1 - Math.hypot(pw, ph) / 2);
      // `a` is degrees clockwise of straight down, which on the screen is to
      // the left -- so it is the sine that goes negative.
      const spot = (a) => {
        const ar = (a * Math.PI) / 180;
        return { x: C.x - rc * Math.sin(ar), y: C.y + rc * Math.cos(ar) };
      };
      const atAngle = (a) => {
        const { x, y } = spot(a);
        return cornersOf(x, y, pw, ph, a * TILT);
      };
      // Where the fan starts: far enough round that the first piece clears the
      // money with the gap still showing. The closed form is an underestimate
      // -- turning a card widens it -- so it is nudged on until it really is.
      let a0 = (Math.asin(clamp((placeW / 2 + pw / 2 + SPLIT - off) / rc, 0, 1)) * 180) / Math.PI;
      for (let k = 0; k < 60 && edges(atAngle(a0), onCash); k++) a0 += 2;
      // And how far it may go: up to whoever sits on your left, never over the
      // line, and in no case past the end of the near curve, which is where
      // your own quarter of the table stops.
      let aEnd = a0;
      for (let k = 0; k < 60; k++) {
        const next = aEnd + 2;
        const pts = atAngle(next);
        if (next > REACH || edges(pts, onSeat) || !pts.every(([x, y]) => inside(x, y))
            || !pts.every(offLine)) break;
        aEnd = next;
      }
      // It fits if the first piece is in the band, and the band goes round far
      // enough to lay every piece at least half a card clear of the last.
      const first = atAngle(a0);
      // A little air between every two, so they never touch: the pieces get
      // a size smaller before they are allowed to lie over each other.
      const apart = (Math.atan2(pw * (spaced ? SPACED : 0.5), Math.max(pw, rc - ph / 2)) * 180) / Math.PI;
      const fits = first.every(offLine) && first.every(([x, y]) => inside(x, y))
        && aEnd - a0 >= Math.max(0, m - 1) * apart;
      return { pw, ph, rc, spot, a0, aEnd, fits };
    };
    // As large as fits the band, and no larger than the cards in the middle.
    // First as large as fits with air between every piece, down to three
    // quarters of the size of the cards in the middle; past that, back to full
    // size, overlapping by up to half a card, and only then any smaller.
    let fan = fanFor(wCard);
    for (let w = wCard - 1; !fan.fits && w >= Math.max(24, Math.round(wCard * 0.75)); w--) fan = fanFor(w);
    if (!fan.fits) {
      fan = fanFor(wCard, false);
      for (let w = wCard - 1; !fan.fits && w >= 24; w--) fan = fanFor(w, false);
    }
    const { pw, ph, rc, spot, a0, aEnd } = fan;
    set("--w-pouch", pw);

    // Pieces sit a card's width apart along the curve, so a fan of two reads
    // as a pair rather than as two cards left at opposite ends of the table --
    // and closer than that only when there is no room for more. Measured at
    // their inner edge, where the fan is tightest and where each one's value
    // sticks out: two values side by side must both be readable.
    const inner = Math.max(pw, rc - ph / 2);
    const want = Math.min(STEP, (Math.atan2(pw * SPACED, inner) * 180) / Math.PI);
    const step = m > 1 ? Math.min(want, Math.max(0, aEnd - a0) / (m - 1)) : 0;
    const shapes = [];
    pouches.forEach((p, i) => {
      const a = a0 + i * step;                     // degrees clockwise of the money
      const { x, y } = spot(a);
      p.style.transform =
        `translate(${(x - pw / 2).toFixed(1)}px, ${(y - ph / 2).toFixed(1)}px) rotate(${(a * TILT).toFixed(1)}deg)`;
      // Each one laid over the last, the way they were won.
      p.style.zIndex = String(20 + i);
      shapes.push(cornersOf(x, y, pw, ph, a * TILT));
    });

    // "You", centred under your money.
    if (head) head.style.transform = `translate(${(cashX - hw / 2).toFixed(1)}px, ${headY.toFixed(1)}px)`;
    const headTop = cashTop;

    /* ---- the middle of the table ---- */

    // The decks go below anybody sat round the far end whose cards reach in
    // over them; the questions stop above your name; and the sides come in
    // past whoever sits along the long sides beside it.
    const bankW = 3 * wCard + 2 * GAP + 12;
    const span = [W / 2 - bankW / 2 - GAP / 2, W / 2 + bankW / 2 + GAP / 2];
    // The decks along the top of the straight part of the line inside the rim,
    // where its far curve ends, and the questions ending at the bottom of it.
    // The lot goes in the middle of the table between the two: #placeStage.
    const ring = W * 0.5;                          // the line's inset plus its radius
    let top = Math.max(ring,
                       R - Math.sqrt(Math.max(0, R * R - (bankW / 2 + EDGE) ** 2)) + EDGE);
    let bottom = Math.min(H - ring - AIR, headTop - 6);
    for (const b of seatBoxes) {
      // Only a seat wholly in the far half: one along the long side beside
      // the middle is a matter for the sides, below.
      const far = b.bottom < H / 2;
      if (far && b.right > span[0] && b.left < span[1]) top = Math.max(top, b.bottom + GAP);
    }
    // The two sides are kept apart. Your own fan goes one way round the table
    // and eats into one of them only, and charging that to both would take
    // twice what it costs -- which on a phone is the difference between a
    // middle and no middle at all.
    let sideL = EDGE;
    let sideR = EDGE;
    for (const b of seatBoxes) {
      if (b.bottom <= top || b.top >= bottom) continue;
      if (b.right < W / 2) sideL = Math.max(sideL, b.right + GAP / 2);
      else sideR = Math.max(sideR, W - b.left + GAP / 2);
    }
    // Nor into your own fan, which comes up the near side of the table. It
    // pushes that side in -- but only so far, because a middle can be pushed
    // until there is none left. Where the side has given all it can, the
    // middle stops short above the fan instead.
    const most = W / 2 - wCard;                    // the furthest a side may come in
    for (const pts of shapes) {
      const b = { left: Math.min(...pts.map((p) => p[0])), right: Math.max(...pts.map((p) => p[0])),
                  top: Math.min(...pts.map((p) => p[1])) };
      if (b.top >= bottom) continue;
      const want = b.right < W / 2 ? b.right + 6 : W - b.left + 6;
      const onLeft = b.right < W / 2;
      if (b.left < W / 2 && b.right > W / 2) bottom = Math.min(bottom, b.top - 6);
      else if (want <= most) {
        if (onLeft) sideL = Math.max(sideL, want); else sideR = Math.max(sideR, want);
      } else {
        if (onLeft) sideL = Math.max(sideL, most); else sideR = Math.max(sideR, most);
        bottom = Math.min(bottom, b.top - 6);
      }
    }
    const centre = this.els.centre;
    if (centre) {
      centre.style.left = `${Math.round(sideL)}px`;
      centre.style.width = `${Math.max(0, Math.round(W - sideL - sideR))}px`;
      centre.style.top = `${Math.round(top)}px`;
      centre.style.height = `${Math.max(0, Math.round(bottom - top))}px`;
    }
    // What you press is as wide as the row of cards above it, so the middle
    // reads as three rows of one width; never past the straight sides of the
    // line inside the rim, and centred on the table rather than on the middle
    // -- which your fan can push off to one side.
    const controls = this.els.controls;
    if (controls?.style) {
      const row = 3 * wCard + 2 * GAP;
      const l = Math.max(W * 0.2 + AIR, W / 2 - row / 2, sideL);
      const r = Math.min(W * 0.8 - AIR, W / 2 + row / 2, W - sideR);
      controls.style.marginLeft = `${Math.round(l - sideL)}px`;
      controls.style.width = `${Math.max(0, Math.round(r - l))}px`;
    }
    // While a lot is up, the bidding is done in the bowl at the near end of
    // the line round the felt, and the bid standing sits just above it, at
    // the foot of the line's straight part. The stylesheet puts them there
    // off these, whenever the controls are marked as bidding.
    const bowlTop = H - ring;                      // where the straight part ends
    const rLine = W * 0.3;                         // the line's own radius
    // The first row starts this far into the bowl: less than nothing, so the
    // slider sits up on the straight part, a button's height above the bowl,
    // where a thumb finds it without reaching for the foot of the screen.
    const DROP = -80;
    const chord = (d) => 2 * Math.sqrt(Math.max(0, rLine * rLine - d * d));
    // As wide as most of the line round the felt, not only the row of decks:
    // the slider is what the bidding is for, and it wants the width.
    const bowlCap = Math.max(3 * wCard + 2 * GAP, 1.8 * rLine);
    const bowlW = Math.min(bowlCap, chord(Math.max(0, DROP + 80)) - 2 * AIR);
    set("--bowl-top", bowlTop);
    set("--bowl-ctl-top", bowlTop + DROP - top);
    set("--bowl-ctl-left", W / 2 - bowlW / 2 - sideL);
    set("--bowl-ctl-w", bowlW);
    // How far down the bidding may reach: above your money and name, and
    // above any of your pieces that come round under it.
    let floor = headTop - 6;
    for (const pts of shapes) {
      const l = Math.min(...pts.map((p) => p[0]));
      const r = Math.max(...pts.map((p) => p[0]));
      if (r > W / 2 - bowlW / 2 && l < W / 2 + bowlW / 2) floor = Math.min(floor, Math.min(...pts.map((p) => p[1])) - 6);
    }
    // In the middle's own terms, for #placeStage, which lays out the lot, the
    // bid standing on it and the bidding as one column.
    // And the line's own curve there, for #fitBowl: where its middle is, how
    // round it is, and where the middle of the table is across the controls'
    // box.
    this.bowl = {
      top: bowlTop - top + DROP, floor: floor - top, feltTop: top,
      lineY: bowlTop - top, r: rLine, mid: W / 2 - sideL, cap: bowlCap, pad: AIR + 2,
    };
    this.cardH = wCard * 1.397;
    // The card in play sits dead in the middle of the table, as large as it
    // can be there: as wide as the row of decks, and no taller than leaves
    // clear felt above it to the decks and below it to a question a card high.
    // Who played it is lettered over it, which is the few pixels taken off.
    const cardH = wCard * 1.397;
    const up = H / 2 - (top + cardH + 21) - 10;
    const down = (bottom - (cardH + 13) - 20) - H / 2;
    const wAct = Math.min(3 * wCard + 2 * GAP, (2 * (Math.min(up, down) - 9)) / 1.397);
    set("--w-act", Math.max(wCard * 1.2, wAct));
    this.#placeStage();
    // What is left for the middle. Height, less whatever it is short of the
    // width three decks need: the search above only ever reads one number, and
    // a middle squeezed from the side is as unusable as one squeezed from the
    // top -- it just fails somewhere the number could not see.
    const short = Math.max(0, bankW - (W - sideL - sideR));
    return bottom - top - short * 1.397;
  }

  /** Append any log lines we haven't shown yet. The log lives behind the seal. */
  drawLog(lines) {
    if (!lines?.length) return;
    for (let i = this.seen; i < lines.length; i++) {
      const p = el("p");
      const text = lines[i];
      p.textContent = text.trim();
      if (!text.startsWith("  ")) p.className = "loud";
      this.els.log.append(p);
    }
    this.seen = lines.length;
    this.els.log.scrollTop = this.els.log.scrollHeight;
  }

  /* ---------------- the middle of the table ---------------- */

  clearStage() {
    // Anything still to happen to what was on the stage is now moot.
    this.stageGen = (this.stageGen ?? 0) + 1;
    this.els.stage.innerHTML = "";
    if (this.els.deckTop) this.els.deckTop.innerHTML = "";   // the lot's piece, on its deck
    if (this.els.standing) this.els.standing.innerHTML = "";  // the bid standing on it
    return this.els.stage;
  }
  clearControls() {
    // A clock belongs to the question it was drawn with.
    this.activeClock?.stop();
    this.els.controls.innerHTML = "";
    this.els.controls.classList?.remove("bowl");
    if (this.els.controls.style) this.els.controls.style.visibility = "";   // see #keepBack
    return this.els.controls;
  }

  /**
   * The lot, or the card in play, in the middle of the table: half way down
   * it, between the decks along the top and the questions along the bottom.
   * It is the first thing on the stage that is centred -- whatever comes under
   * it, the bid standing on the lot, hangs below.
   *
   * Never over the decks, and never down into the questions: when those are
   * tall it gives way upwards. Measured from the layout, not the screen, so a
   * card halfway through being dealt in is measured where it will land.
   */
  #placeStage() {
    const { stage, centre, felt, banker, controls } = this.els;
    if (!stage?.style || !centre || !felt) return;
    const main = stage.firstElementChild;
    if (!main) { stage.style.top = "0px"; return; }
    const GAP = 8;
    const AIR = 20;                                // clear felt between the card in play and the question
    const lo = banker ? banker.offsetTop + banker.offsetHeight + GAP : 0;
    const bowl = controls?.classList?.contains("bowl") && this.bowl;
    if (bowl && main.querySelector?.(".value-row, .card-lot")) { this.#placeAuction(main, lo); return; }
    if (bowl) {
      // A card's question, down in the bowl where the bidding is done: as
      // high as the bowl starts, or higher if it is too tall to fit there.
      const ctlH = controls.offsetHeight || 0;
      // Or lower, on a table too short for the card to be read over it: down
      // into the bowl as far as leaves the card its size, drawn in with the
      // line round the felt as that narrows.
      const b = this.bowl;
      const held = stage.querySelector?.(".card-action");
      const room = held
        ? lo + Math.max(0, stage.offsetHeight - held.offsetHeight) + 4 + AIR
          + Math.min(centre.clientWidth * 0.9, (this.cardH || 0) / 1.397 * 2.6) * 1.397
        : 0;
      // No button ever crosses the line round the felt (Theo's rule), so only as
      // deep as the line is still wide enough for the row, words and all.
      const row = controls.querySelector?.(".card-row");
      let need = 0;
      if (row?.style) {
        row.style.width = "max-content";
        need = row.offsetWidth + 2 * b.pad;
        row.style.width = "";
      }
      const deepest = b.lineY + Math.min(b.r * 0.5, Math.sqrt(Math.max(0, b.r * b.r - (need / 2) ** 2))) - ctlH;
      const ctlTop = Math.max(lo, Math.min(Math.max(b.top, Math.min(room, deepest)), b.floor - ctlH));
      const depth = Math.max(0, ctlTop + ctlH - b.lineY);
      const w = Math.min(b.cap, 2 * Math.sqrt(Math.max(0, b.r * b.r - depth * depth)) - 2 * b.pad);
      this.els.table?.style.setProperty?.("--bowl-ctl-w", `${Math.round(w)}px`);
      this.els.table?.style.setProperty?.("--bowl-ctl-left", `${Math.round(b.mid - w / 2)}px`);
      this.els.table?.style.setProperty?.("--bowl-ctl-top", `${Math.round(ctlTop)}px`);
    }
    const floor = bowl
      ? parseFloat(this.els.table?.style?.getPropertyValue?.("--bowl-ctl-top")) - AIR
      : controls?.childElementCount ? controls.offsetTop - AIR : centre.clientHeight;
    this.#fitAction(stage, centre, lo, floor);
    const want = felt.clientHeight / 2 - centre.offsetTop - main.offsetTop - main.offsetHeight / 2;
    const hi = floor - stage.offsetHeight;
    stage.style.top = `${Math.round(Math.max(lo, Math.min(hi, want)))}px`;
  }

  /**
   * An action card held up in the middle is there to be read, so it takes all
   * the felt there is between the decks and whatever is being asked under it
   * -- measured as it stands, because a question with pieces to pick from is
   * twice the height of one with two buttons. It is never wider than the middle,
   * and narrower than #layout's own figure only when the question would
   * otherwise be covered by it.
   */
  #fitAction(stage, centre, lo, floor) {
    const card = stage.querySelector?.(".card-action");
    if (!card || !stage.style?.setProperty) { stage.style?.removeProperty?.("--w-act"); return; }
    const base = parseFloat(this.els.table?.style?.getPropertyValue?.("--w-act")) || 0;
    // Whatever else is in the stage with it: who played it, what became of it.
    const rest = Math.max(0, stage.offsetHeight - card.offsetHeight);
    const tall = (floor - lo - rest - 4) / 1.397;
    const wide = centre.clientWidth * 0.9;
    const least = (this.cardH || 0) / 1.397 * 0.7;
    const w = tall < base ? Math.max(least, tall) : Math.max(base, Math.min(wide, tall));
    if (!(w > 0)) return;
    const now = parseFloat(stage.style.getPropertyValue("--w-act")) || 0;
    if (Math.abs(now - w) >= 1) stage.style.setProperty("--w-act", `${Math.round(w)}px`);
  }

  /**
   * A lot under the hammer, as three rows a card high and evenly spaced: the
   * decks, the values, and the bid standing on them -- the speech bubble and
   * who said it, together in the middle of their row. The bidding goes under
   * that, down in the bowl at the near end of the line round the felt.
   *
   * The values sit in the middle of the table if they can. If the bidding
   * would then run into your own place, the values come up, and the bid row
   * with them: every pixel the values rise takes one off each of the two gaps,
   * so it is worked out rather than nudged.
   *
   * Room for the bid row is kept whether anybody has bid yet or not, so the
   * lot does not jump when the first one lands.
   */
  #placeAuction(main, lo) {
    const { stage, centre, felt, controls } = this.els;
    const cardH = this.cardH || 100;
    // In the middle's own terms, everything here. The decks' foot:
    const deck = this.els.bankDeck?.getBoundingClientRect?.();
    const box = centre.getBoundingClientRect?.();
    const D = deck?.height && box ? deck.bottom - box.top : lo - 8;
    // The values, inside the stage. A private auction lays none out, and then
    // the bid takes the middle row itself.
    const row = main.querySelector?.(".value-row");
    const vT = row ? row.offsetTop : 0;
    const vH = row ? row.offsetHeight || cardH : 0;
    const want = felt.clientHeight / 2 - centre.offsetTop - vT - (vH || cardH) / 2;

    const ctlH = controls.offsetHeight || 0;
    const ctlMax = this.bowl.floor - ctlH;         // the lowest the bidding may start
    // The bid standing is a speech bubble and a name: it needs a little over
    // half a card's height, and every pixel it doesn't take lets the slider,
    // Bid and Pass sit higher and wider up the felt.
    const rowH = Math.round(cardH * 0.6);
    // Bid row: top at values' foot plus half the gap above them, so the
    // bidding comes up the felt towards the lot; foot rowH lower.
    const bidTop = (s) => (row ? 1.5 * (s + vT) + vH - D / 2 : s);
    const sMax = row ? (ctlMax - 8 - rowH - vH + D / 2) / 1.5 - vT : ctlMax - 8 - rowH;
    const s = Math.max(lo, Math.min(want, sMax));
    stage.style.top = `${Math.round(s)}px`;

    const top = bidTop(s);
    const ctlTop = Math.min(Math.max(this.bowl.top, top + rowH + 8), Math.max(top + 8, ctlMax));
    // Squeezed on a short screen, the bid row gives first, never the bidding.
    const h = Math.max(30, Math.min(rowH, ctlTop - 8 - top));
    const set = (k, v) => this.els.table?.style.setProperty?.(k, `${Math.round(v)}px`);
    set("--standing-top", centre.offsetTop + top);
    set("--standing-h", h);
    set("--bowl-ctl-top", ctlTop);
    this.#fitBowl(ctlTop);
  }

  /**
   * The bidding, as wide as the line round the felt allows where its widest
   * row -- Bid and Pass -- sits. The bowl narrows as it goes down, so a width
   * taken any higher puts the ends of the buttons over the line. Only the
   * width changes, never the height, so this cannot chase itself round the
   * ResizeObserver.
   */
  #fitBowl(ctlTop) {
    const b = this.bowl;
    const row = this.els.controls?.querySelector?.(".bid-row");
    if (!b?.r || !row) return;
    const depth = Math.max(0, ctlTop + row.offsetTop + row.offsetHeight - b.lineY);
    const chord = 2 * Math.sqrt(Math.max(0, b.r * b.r - depth * depth));
    const w = Math.max(96, Math.min(b.cap, chord - 2 * b.pad));
    const set = (k, v) => this.els.table?.style.setProperty?.(k, `${Math.round(v)}px`);
    set("--bowl-ctl-w", w);
    set("--bowl-ctl-left", b.mid - w / 2);
  }

  note(text) { return el("p", "stage-note", text); }

  /**
   * The lot under the hammer: the piece, and in a bank auction the values laid
   * out under it in a row.
   *
   * It is dealt the way the photographs of a real game show it. The top piece
   * comes off the face-down piece deck and turns over; the bank deals the
   * values face down, one after another, side by side; then the open ones are
   * turned up, one at a time. With the Eye, the face-down ones turn up for you
   * alone, ringed in gold.
   *
   * The table is redrawn whenever anything happens, often in the middle of
   * all that. So the deal is a timeline from the moment this lot first
   * appeared, and every redraw draws each card where the timeline has got to
   * and schedules only what is still to come.
   */
  lotEl(lot) {
    const row = div("lot");
    const now = Date.now();
    if (this.dealt !== lot.pieceName) {
      this.dealt = lot.pieceName;
      this.lotStart = now;
      // A lot bidding on values already lying there waits only for whatever
      // is still crossing the table, not a fixed guess at it.
      this.lotWait = lot.carried ? this.#untilClear() : 0;
    }
    const t = now - this.lotStart;
    const plan = lotPlan(lot, reducedMotion(), this.lotWait ?? 0);
    const first = t < 120;                    // the first drawing of this lot

    // The piece lies on top of its own deck, face down, and turns over there.
    // A private auction's piece is somebody's, so it comes over from their
    // seat to the same place.
    const piece = pieceCard(lot.pieceName, { size: "card-lot", down: t < plan.pieceFlip });
    row.piece = piece;
    if (t < plan.pieceFlip) this.#flip(piece, true, plan.pieceFlip - t);
    if (lot.kind !== "bank" && first) row.dealPiece = { delay: plan.pieceDeal };
    if (lot.kind === "bank" && t < plan.pieceDeal) {
      // Waiting for the hammer before it to clear the table.
      piece.style.opacity = "0";
      this.#later(() => { piece.style.opacity = ""; }, plan.pieceDeal - t);
    }

    if (lot.kind === "bank") {
      const vr = div("value-row");
      const cards = [];
      const open = [...(lot.shown ?? []).map((v) => ({ v, eye: false })),
                    ...(lot.peeked ?? []).map((v) => ({ v, eye: true }))];
      const hidden = lot.peeked ? 0 : (lot.hiddenCount ?? 0);
      const all = [...open, ...Array.from({ length: hidden }, () => ({ v: null, eye: false }))];
      const flight = reducedMotion() ? 220 : Math.round(DEAL_MS * motion());

      all.forEach((x, i) => {
        const slot = div("value-slot");
        const flipAt = x.v === null ? Infinity : plan.valueFlip(i);
        const up = t >= flipAt;
        const extra = x.eye ? "value-eye" : "";
        const card = valueCard(up ? x.v : null, { extra });
        slot.append(card);
        vr.append(slot);
        cards.push(card);

        // Turned up later: the face goes on just before it turns. The new
        // card takes the old one's place in the list as well as on the table,
        // so whatever reaches for it afterwards finds the one that is there.
        if (!up && x.v !== null) {
          this.#later(() => {
            const fresh = valueCard(x.v, { extra, down: true });
            card.replaceWith?.(fresh);
            const k = cards.indexOf(card);
            if (k >= 0) cards[k] = fresh;
            this.#flip(fresh, true, 30);
          }, flipAt - t - 30);
        }

        const dealAt = plan.valueDeal(i);
        if (lot.carried) {
          // Left lying on the table from the opening's first auction, face
          // down, since it ended: they are already there, so they are simply
          // drawn where they lie. Nothing deals them, and nothing fades them in.
        } else if (t < dealAt + flight) {
          // Still to come off the deck, or on its way: flown in, from the
          // start or for the time it has left, so a redraw in the middle of a
          // deal never drops a card into place without its flight.
          row.dealValues = row.dealValues ?? [];
          row.dealValues.push({
            card, i,
            delay: Math.max(0, dealAt - t),
            move: t > dealAt ? flight - (t - dealAt) : null,
          });
        }
      });
      row.append(vr);
      row.valueRow = vr;
      this.lotValueEls = cards;
    } else {
      // A private auction has no values to lay out. What is going on is said
      // where they would lie, in the middle of the table, for everybody: it is
      // somebody's own piece being sold out from under them.
      const owner = lot.ownerId === this.view?.youId ? "your" : lot.ownerName ? `${lot.ownerName}'s` : null;
      const say = div("value-row lot-private");
      const words = div("lot-private-words");
      const kick = div("story-kick lot-private-kick");
      kick.append(div("story-rule"), div("story-gem"), div("story-rule"));
      words.append(kick);
      words.append(el("p", "lot-private-title", "Private auction"));
      if (owner) words.append(el("p", "lot-private-line", `${owner} piece`));
      say.append(words);
      row.append(say);
    }
    return row;
  }

  /**
   * The lot, and the bid standing on it. The piece goes on top of its deck;
   * the values and the bid go in the middle of the table under the decks.
   */
  drawLot(host, a) {
    const row = this.lotEl(a);
    host.append(row);
    const top = this.els.deckTop;
    if (top) {
      top.innerHTML = "";
      top.append(row.piece);
    }

    if (row.dealPiece) {
      this.#dealFrom(row.piece, this.#placeOf(a.ownerId, "piece"), {
        turn: -7, delay: row.dealPiece.delay, key: `piece:${this.lotStart}:${a.pieceName}`,
      });
    }
    for (const d of row.dealValues ?? []) {
      this.#dealFrom(d.card, this.els.bankPool, {
        delay: d.delay, turn: 5 + d.i * 3, move: d.move, key: `val:${this.lotStart}:${d.i}`,
      });
    }
    this.#measureLot(row);

    if (!a.high) { this.lastHigh = 0; this.lastBid = null; this.els.bidPile = null; return; }

    const fresh = this.lastHigh !== a.high;
    this.lastHigh = a.high;

    // The bid, as something said: a speech bubble with the amount in it, and
    // who said it underneath, where its tail points.
    //
    // It stands at the foot of the straight part of the line round the felt,
    // just above the bowl where the bidding is done, rather than hanging under
    // the lot as a fourth row of the middle.
    const pile = div("bid-pile");
    pile.append(amountInto(div("bid-bubble" + (fresh ? " push" : "")), bidText(a.high)));
    if (a.highName) {
      const mine = a.highId && a.highId === this.view?.youId;
      pile.append(el("span", "bid-who", mine ? "You" : a.highName));
    }
    (this.els.standing ?? host).append(pile);
    this.#outbid(a, pile.firstChild ?? pile, fresh);

    // Where the next bid has to land.
    this.els.bidPile = pile;
  }

  /** Yours was the bid standing and somebody has gone over it: it slips back toward you as theirs lands. */
  #outbid(a, bubble, fresh) {
    const you = this.view?.youId;
    const was = this.lastBid;
    globalThis.requestAnimationFrame?.(() => {
      const r = bubble.getBoundingClientRect?.();
      if (r?.width) this.lastBid = { r, amount: a.high, mine: a.highId === you };
    });
    if (!fresh || !was?.mine || a.highId === you || reducedMotion() || this.#asleep() || !globalThis.document?.body) return;
    const back = amountInto(div("bid-bubble slipped"), bidText(was.amount));
    this.#lay(document.body, back, { x: was.r.left + was.r.width / 2, y: was.r.top + was.r.height / 2 });
    const ms = 620 * motion() / 0.65;
    back.animate?.([
      { translate: "0 0", opacity: 0.9 }, { translate: "0 64px", opacity: 0 },
    ], { duration: ms, easing: "cubic-bezier(0.4, 0, 0.7, 0.4)", fill: "forwards" });
    setTimeout(() => back.remove?.(), ms + 60);
  }

  /**
   * Where the lot is lying, in screen terms, for the hammer: it plays after
   * the table has moved on, so it has to know where the cards were. Measured
   * a frame later, once whatever is asked under the lot has been drawn too.
   */
  #measureLot(row) {
    const take = () => {
      const top = this.els.deckTop?.getBoundingClientRect?.();
      const slots = [...(row.valueRow?.children ?? [])].map((s) => s.getBoundingClientRect?.());
      if (!top?.width) return;
      this.lotSpots = {
        piece: { x: top.left + top.width / 2, y: top.top + top.height / 2,
                 w: row.piece?.offsetWidth || top.width, turn: 0 },
        values: slots.filter((r) => r?.width).map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })),
      };
    };
    take();
    globalThis.requestAnimationFrame?.(take);
  }

  /**
   * Turn a card over, with a lift as it goes, after `delay` ms. Tied to the
   * stage, so a redraw drops it, unless `free` -- for cards drawn over the
   * table, which a redraw of the stage does not touch.
   */
  #flip(card, up, delay = 0, { free = false } = {}) {
    const go = () => {
      card.classList.toggle("down", !up);
      card.classList.add("flip");
      sound.flip();
      setTimeout(() => card.classList.remove("flip"), Math.round(600 * motion()));
    };
    if (delay <= 0) go();
    else if (free) setTimeout(go, delay);
    else this.#later(go, delay);
  }

  /** A timer that is dropped if the stage is redrawn before it fires. */
  #later(fn, ms) {
    const gen = this.stageGen;
    setTimeout(() => { if (this.stageGen === gen) fn(); }, Math.max(0, ms));
  }

  /**
   * Something drawn over the table rather than on it -- a card in flight, the
   * hammer, a Spy's look -- is outside the table, where the card sizes
   * table.js works out are not. So it is given them, or every card on it
   * would come out at the stylesheet's own size and jump as it left the felt.
   */
  #sized(node) {
    const from = this.els.table?.style;
    const to = node?.style;
    if (!from?.getPropertyValue || !to?.setProperty) return node;
    for (let i = 0; i < (from.length ?? 0); i++) {
      const k = from[i];
      if (k?.startsWith("--")) to.setProperty(k, from.getPropertyValue(k));
    }
    // Worked out from --w-card in the stylesheet, so worked out again here.
    const w = from.getPropertyValue("--w-card");
    if (w) for (const k of ["--w-lot", "--w-value", "--w-piece"]) to.setProperty(k, w);
    return node;
  }

  /** A card laid on the layer over the table, centred on a point of the screen. */
  #lay(layer, card, at) {
    card.style.left = `${Math.round(at.x)}px`;
    card.style.top = `${Math.round(at.y)}px`;
    layer.append(card);
    return card;
  }

  /**
   * The hammer, as the photographs show it: the values laid out are turned
   * face down, shuffled and dealt back into a row; the piece is laid on one of
   * them -- the 3rd, or the 2nd in the opening's second auction -- and the two
   * slide across to the winner together. The rest go back to the value deck,
   * except after the opening's first auction, when they stay for the second.
   *
   * It is drawn over the whole screen, because the table has already moved on
   * by the time this plays: each card starts exactly where it was lying, the
   * piece on top of its deck and the values in their row.
   */
  #hammer(e) {
    const n = e.row ?? 0;
    const to = this.#placeOf(e.who, "piece");
    const spots = this.lotSpots;
    if (!n || !spots || !to?.getBoundingClientRect || !document.body || !globalThis.requestAnimationFrame) {
      this.#flyPiece(e);
      return;
    }
    const quick = reducedMotion();
    const k = quick ? 0.35 : motion();

    // The winner's new piece is already in their row; it stays hidden until
    // this delivers it, rather than arriving twice.
    this.#await(e.pieceId, 2100 * k + 800);

    const layer = div("hammer");
    const box = (x) => x?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 };
    const centre = (b) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });

    // Where the values were. If the row was ever measured with fewer cards
    // than the hammer has, the rest go on at the same spacing.
    const w = box(this.els.bankPool).width || 60;
    const gap = w * 0.12;
    const firstSpot = spots.values[0] ?? { x: spots.piece.x, y: spots.piece.y + w * 1.6 };
    const mid = spots.values.length
      ? spots.values.reduce((s, p) => s + p.x, 0) / spots.values.length
      : firstSpot.x;
    const row = Array.from({ length: n }, (_, i) =>
      spots.values.length === n ? spots.values[i]
        : { x: mid + (i - (n - 1) / 2) * (w + gap), y: firstSpot.y });

    // The bid that won it, still there for the gavel, takes the second knock.
    const last = this.lastBid;
    if (last?.r && !quick) {
      const said = amountInto(div("bid-bubble sold"), bidText(e.amount ?? last.amount));
      const at_ = this.#lay(layer, said, { x: last.r.left + last.r.width / 2, y: last.r.top + last.r.height / 2 });
      at_.animate?.([
        { scale: 1, opacity: 1 }, { scale: 1, opacity: 1, offset: 0.52 }, { scale: 1.16, opacity: 1, offset: 0.6 },
        { scale: 1, opacity: 1, offset: 0.72 }, { scale: 1, opacity: 0 },
      ], { duration: sound.HAMMER_GAP * 1000 / 0.55, fill: "forwards" });
    }
    this.lastBid = null;

    const cards = row.map((p) => this.#lay(layer, faceDownCard("card-value"), p));
    const piece = this.#lay(layer, pieceCard(e.pieceName, { size: "card-lot" }), spots.piece);
    this.#sized(layer);
    document.body.append(layer);

    const ease = "cubic-bezier(0.3, 0.7, 0.3, 1)";
    const at = Math.min(e.at ?? 0, n - 1);
    const t0 = row[at];
    const base = "translate(-50%, -50%)";

    // The shuffle: gathered into one pile in the middle, and dealt out again.
    setTimeout(() => sound.shuffled(), 200 * k);
    cards.forEach((c, i) => {
      const dx = Math.round(mid - row[i].x);
      c.animate?.([
        { transform: base },
        { transform: `${base} translateX(${dx}px) rotate(${(i - 1) * 4}deg)`, offset: 0.4 },
        { transform: `${base} translateX(${dx}px) rotate(${(1 - i) * 3}deg)`, offset: 0.6 },
        { transform: base },
      ], { duration: 900 * k, easing: "ease-in-out" });
    });

    // The piece comes off its deck and is laid on its card...
    const h = box(piece).height || w * 1.397;
    const drop = { x: Math.round(t0.x - spots.piece.x), y: Math.round(t0.y - spots.piece.y - h * 0.22) };
    piece.animate?.([
      { transform: base },
      { transform: `${base} translate(${drop.x}px, ${drop.y}px)` },
    ], { duration: 420 * k, delay: 950 * k, easing: ease, fill: "forwards" });
    setTimeout(() => sound.played(), (950 + 300) * k);

    // ...and the two of them go to the winner, as one movement, and are put
    // down exactly where the winner's row has the piece waiting for them --
    // turned to lie the way that place lies -- so the piece drawn there takes
    // over on the same frame. Yours: the value card turns face up on the way,
    // for you alone, and slides out from under the piece to lie as your pouch
    // shows it. Anybody else's: it stays face down and goes in under the piece,
    // since nobody's place shows a value card but your own.
    const slide = { duration: 650 * k, delay: 1450 * k, easing: ease, fill: "forwards" };
    const ms = Math.round(680 * k);
    setTimeout(() => {
      const dest = this.pieceEls?.get(e.pieceId);
      const mine = dest?.classList?.contains("pouch");
      const pieceTo = this.#restOf(mine ? dest.querySelector?.(".card-piece") : dest);
      if (!pieceTo) {
        // Its place is not drawn: off to the seat, as before.
        const goal = centre(box(this.#placeOf(e.who, "piece")));
        const away = { x: Math.round(goal.x - t0.x), y: Math.round(goal.y - t0.y) };
        const now = { ...slide, delay: 0 };
        piece.animate?.([
          { transform: `${base} translate(${drop.x}px, ${drop.y}px)`, opacity: 1 },
          { transform: `${base} translate(${drop.x + away.x}px, ${drop.y + away.y}px) scale(0.6)`, opacity: 0 },
        ], now);
        cards[at].animate?.([
          { transform: base, opacity: 1 },
          { transform: `${base} translate(${away.x}px, ${away.y}px) scale(0.6)`, opacity: 0 },
        ], now);
        setTimeout(() => this.#land(e.pieceId), 650 * k);
        return;
      }
      const valueTo = mine ? this.#restOf(dest.querySelector?.(".pouch-strip")) ?? pieceTo : pieceTo;
      const value = mine ? this.view?.you?.pieces?.find((p) => p.id === e.pieceId)?.value : null;
      const shown = value != null;

      const vFrom = { x: t0.x, y: t0.y, w: cards[at].offsetWidth || w, turn: 0 };
      const pFrom = { x: spots.piece.x + drop.x, y: spots.piece.y + drop.y, w: piece.offsetWidth || w, turn: 0 };
      const vCard = shown ? pouchValueCard(value, { down: true }) : faceDownCard("card-value");
      if (this.#flyCard(vCard, vFrom, valueTo, { ms, z: 1, turnOver: shown ? true : null })) cards[at].remove?.();
      const flown = this.#flyCard(pieceCard(e.pieceName, { size: "card-lot" }), pFrom, pieceTo, {
        ms, z: 2, done: () => this.#land(e.pieceId),
      });
      if (flown) piece.remove?.();
      else this.#land(e.pieceId);
    }, 1450 * k);
    setTimeout(() => sound.landed(), 1450 * k);

    // The rest: back to the value deck, or left lying for the next auction.
    const rest = cards.filter((_, i) => i !== at);
    const restFrom = row.filter((_, i) => i !== at);
    if (e.carries) {
      setTimeout(() => {
        // Into the places they will lie in until the second auction.
        const into = [...(this.els.stage?.querySelectorAll?.(".carried-row .value-slot") ?? [])];
        rest.forEach((c, i) => {
          const goal = into[i] ? centre(box(into[i])) : null;
          if (!goal?.x) return;
          c.animate?.([
            { transform: base },
            { transform: `${base} translate(${Math.round(goal.x - restFrom[i].x)}px, ${Math.round(goal.y - restFrom[i].y)}px)` },
          ], { duration: 380 * k, easing: ease, fill: "forwards" });
        });
        if (rest.length) sound.lifted();
      }, 1650 * k);
    } else {
      const pool = centre(box(this.els.bankPool));
      rest.forEach((c, i) => {
        c.animate?.([
          { transform: base, opacity: 1 },
          { transform: `${base} translate(${Math.round(pool.x - restFrom[i].x)}px, ${Math.round(pool.y - restFrom[i].y)}px) scale(0.9)`, opacity: 0 },
        ], { ...slide, delay: 1550 * k });
      });
      if (rest.length) setTimeout(() => sound.lifted(), 1600 * k);
    }
    // Left lying for the next auction, they hand over to the cards drawn on
    // the table only once those are showing, a beat after, so there is never
    // a moment with neither.
    const ends = e.carries ? Math.max(2100 * k, this.#untilClear() + 80) : HAMMER_MS * k;
    setTimeout(() => layer.remove?.(), ends);
    this.#busy(ends);
  }

  /**
   * A Spy: the piece held up in the middle of the table with its value card
   * beside it, face down.
   *
   * If the spy is you, the value card turns over, stays up long enough to
   * read, and turns back -- and that is the only time the app ever shows it,
   * as the rules have it. Everybody else sees the piece and the back of the
   * card: that a look was taken, and at what, but not what was seen. Nobody
   * else's screen is ever sent the value.
   */
  #spyLook(e) {
    const mine = e.who === this.view?.youId;
    const look = mine && this.spiedSeen?.seq === e.seq ? this.spiedSeen : null;
    if (look) {
      this.spiedSeen = null;
      this.spiedDone = look.seq;
    }
    // Your own look is something to read: it waits its turn behind anything
    // else up to be read (pause.js), and the table waits with it.
    if (look && !globalThis.__DANI_FAST__ && globalThis.document?.body) {
      const release = this.holdTable();
      pause.turn(() => new Promise((done) => this.#spyShow(e, look, () => { release(); done(); })));
      return;
    }
    this.#spyShow(e, look, null);
  }

  /** The look itself, held up in the middle; `finished` once it has gone. */
  #spyShow(e, look, finished) {
    const r = this.els.stage?.getBoundingClientRect?.();
    const c = this.els.centre?.getBoundingClientRect?.();
    const room = r?.width ? r : c;
    if (!room?.width || !document.body || !globalThis.requestAnimationFrame) { finished?.(); return; }

    const mine = e.who === this.view?.youId;
    const quick = reducedMotion();
    const layer = div("hammer spy-look");
    // Held up the way a card in play is: large, in the middle of the felt,
    // with who did it lettered over it -- no box of its own. The two cards
    // side by side take the width the card in play would.
    const deckW = this.els.bankPool?.getBoundingClientRect?.().width || 60;
    const w = Math.max(deckW, Math.min(room.width * 0.38, deckW * 1.6));
    const h = w * 1.397;
    const mid = { x: room.left + room.width / 2, y: room.top + room.height / 2 };

    const who = mine ? "You" : this.#nameOf(e.who);
    const owner = e.from === this.view?.youId ? "your" : `${this.#nameOf(e.from)}'s`;
    const caption = el("p", "in-play-who spy-caption" + (mine ? " mine" : ""),
      `${who} ${mine ? "look" : "looks"} under ${owner} piece`);
    // No wider than the two cards under it, so a long name wraps rather than
    // running out over the seats either side.
    caption.style.left = `${Math.round(mid.x)}px`;
    caption.style.top = `${Math.round(mid.y - h / 2 - 7)}px`;
    caption.style.width = `${Math.round(w * 2.2)}px`;
    // Under your own piece: the line that waits for your tap says so (#aboutYou).
    if (e.from !== this.view?.youId) layer.append(caption);

    // The piece and its value card side by side, the value card just under
    // the piece's edge, as if slid out from beneath it.
    this.#sized(layer);
    for (const k of ["--w-lot", "--w-value", "--w-piece"]) layer.style.setProperty?.(k, `${Math.round(w)}px`);
    const value = this.#lay(layer,
      look ? valueCard(look.value, { down: true }) : faceDownCard("card-value"),
      { x: mid.x + w * 0.55, y: mid.y + 6 });
    const piece = this.#lay(layer, pieceCard(e.pieceName, { size: "card-lot" }), { x: mid.x - w * 0.55, y: mid.y });
    piece.style.zIndex = "2";
    document.body.append(layer);

    // Whatever is held up in the middle steps aside while the look is up, so
    // it reads as the one thing on the table rather than two more cards on top.
    const stage = this.els.stage;
    const fade = quick ? 80 : 260;
    const hide = stage?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: fade, fill: "forwards" });

    layer.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: fade, fill: "backwards" });
    setTimeout(() => sound.lifted(), quick ? 60 : 180);
    const up = quick ? 100 : Math.round(650 * motion());
    const away = () => {
      layer.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
      // Back in, and nothing left holding it down once it is.
      stage?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
      hide?.cancel?.();
      setTimeout(() => layer.remove?.(), 320);
    };
    if (!look) {
      // Somebody else's look: up long enough to see that it happened.
      setTimeout(away, up + 1600 * pace.factor("showing"));
      return;
    }
    // Your own: the value turns over and stays up, and the table waits, until
    // you have read it and tapped (or Space, or Enter). Then it turns back.
    this.#flip(value, true, up, { free: true });
    const tap = el("p", "tap-on spy-tap", "Tap to continue");
    tap.style.left = `${Math.round(mid.x)}px`;
    tap.style.top = `${Math.round(mid.y + h / 2 + 22)}px`;
    layer.append(tap);
    layer.classList.add("waiting");
    pause.dismissible(layer, () => {
      sound.click();
      tap.remove?.();
      this.#flip(value, false, 0, { free: true });
      setTimeout(() => { away(); finished?.(); }, quick ? 120 : Math.round(520 * motion()));
    }, { after: up + 300 });
  }

  /**
   * Any card, full screen, with what it is: an action card and what it does,
   * a piece beside its story (and, if it is yours, what is in its pouch), a
   * value card and what it is worth, or somebody's money. Read off the card
   * itself (cardviews.js tags each one), and never more than the card shows:
   * a card face down here is face down there too.
   */
  #closeUp(node) {
    const box = $("help-overlay");
    if (!box) return;
    const d = node.dataset ?? {};
    const down = node.classList?.contains("down");
    let cards = [];
    let title = "";
    let text = "";
    let worth = null;      // what is in the pouch, under the name: yours only

    if (d.look === "action") {
      cards = [actionCard(d.name, { size: "card-help" })];
      title = d.name;
      text = actionHelp(d.name);
    } else if (d.look === "piece") {
      if (down || !d.name) {
        cards = [faceDownCard("card-help", "item")];
        title = "A piece";
        text = "Face down, for now.";
      } else {
        // Full size like any other card, and turned over by a tap to the
        // story printed on its back.
        const big = pieceCard(d.name, { size: "card-help", locked: d.locked === "1", story: true });
        big.classList.add("turnable");
        big.addEventListener?.("click", () => {
          big.classList.toggle("down");
          big.classList.remove("flip");
          void big.offsetWidth;
          big.classList.add("flip");
          sound.click();
        });
        cards = [big];
        title = d.name;
        // Yours: what is in its pouch, large, which is what you tapped it for.
        if (d.worth != null) worth = Number(d.worth);
        if (d.locked === "1") text = "Locked: nobody can spy on it, trade for it, buy it or auction it.";
      }
    } else if (d.look === "value") {
      if (down || d.value == null) {
        cards = [faceDownCard("card-help")];
        title = "Face down";
        text = "A value card nobody here can see.";
      } else {
        const v = Number(d.value);
        cards = [valueCard(v, { size: "card-help" })];
        title = v === FAKE ? "Fake" : money(v);
        text = v === FAKE
          ? "A Fake. The piece it ends up under is worth nothing."
          : `A value card. The piece it ends up under is worth ${money(v)} at the end of the game.`;
      }
    } else if (d.look === "cash") {
      const amount = Number(d.amount);
      cards = [cashCard(amount, { size: "cash-help" })];
      title = d.owner ? `${d.owner}'s money` : "Your money";
      text = amount < 0 ? `In debt by ${money(-amount)}.` : "";
    } else {
      return;
    }

    const host = $("help-card");
    if (host) {
      host.innerHTML = "";
      host.append(...cards);
    }
    const t = $("help-title");
    if (t) t.textContent = title;
    const w = $("help-worth");
    if (w) {
      w.hidden = worth == null || Number.isNaN(worth);
      if (w.hidden) w.textContent = "";
      else amountInto(w, valueWords(worth));
    }
    const p = $("help-text");
    if (p) p.textContent = text;
    const say = $("help-say");
    if (say) {
      say.hidden = !text;
      const man = $("help-napoleon");
      if (man && !man.firstElementChild) man.innerHTML = FIGURE;
    }
    this.#markPicker(d.look === "piece" && d.theirs === "1" && !down ? d.name : null);
    box.classList.remove("hidden");
    this.activeClock?.pause();
    sound.click();
  }

  /**
   * Thumbs up, thumbs down, a wavy line (so-so): your note on somebody else's
   * piece, under it in the close-up. The one you have chosen is lit; tapping
   * it again takes the mark off.
   */
  #markPicker(name) {
    const host = $("help-marks");
    if (!host) return;
    host.innerHTML = "";
    host.hidden = !name;
    if (!name) return;
    for (const kind of Object.keys(MARKS)) {
      const b = el("button", "mark-btn" + (this.marks[name] === kind ? " on" : ""));
      b.type = "button";
      b.setAttribute?.("aria-label", MARKS[kind].label);
      b.setAttribute?.("aria-pressed", String(this.marks[name] === kind));
      b.append(markIcon(kind));
      b.addEventListener("click", () => {
        if (this.marks[name] === kind) delete this.marks[name];
        else this.marks[name] = kind;
        saveMarks(this.marks);
        sound.click();
        this.#markPicker(name);
        this.#redrawSeats();
        // Marked: that is what you opened it for, so straight back to the table.
        this.closeHelp?.();
      });
      host.append(b);
    }
  }

  /**
   * Your read on a computer player: conservative or risky, honest or a
   * bluffer, as two sliders. They start in the middle, faded, until you
   * first move them; whatever you set is kept the moment you go back to the
   * table (no Save), and is there again the next time -- this game or any
   * other. `this.reads` (set by game.js) keeps them.
   */
  #readPanel(name) {
    const box = $("read-overlay");
    if (!box || !this.reads) return;
    const saved = this.reads.get(name);
    const icon = $("read-icon");
    if (icon) icon.innerHTML = this.reads.icon?.(name) ?? "";
    const title = $("read-name");
    if (title) title.textContent = name;
    const sliders = { risk: $("read-risk"), bluff: $("read-bluff") };
    const touched = new Set();
    for (const [k, s] of Object.entries(sliders)) {
      if (!s) continue;
      const v = saved?.[k];
      s.value = String(v == null ? 50 : Math.round(v * 100));
      s.classList.toggle("unset", v == null);
      const fill = () => s.style?.setProperty?.("--run", `${s.value}%`);
      fill();
      s.oninput = () => { touched.add(k); s.classList.remove("unset"); fill(); };
      s.onchange = () => sound.click();
    }
    const close = () => {
      box.classList.add("hidden");
      box.onclick = null;
      if (touched.size) {
        const next = { ...(saved ?? {}) };
        for (const k of touched) next[k] = Number(sliders[k].value) / 100;
        this.reads.set(name, next);
      }
      if (!this.reading) this.activeClock?.reset();
    };
    $("btn-close-read").onclick = () => { sound.click(); close(); };
    // Or a tap anywhere round the panel itself.
    box.onclick = (ev) => { if (!ev?.target?.closest?.(".read-body > *, button")) close(); };
    box.classList.remove("hidden");
    this.activeClock?.pause();
    sound.click();
  }

  /** A piece on the table that can be tapped to choose it, while a choice is open. */
  #pickable(node, pieceId) {
    const p = this.picking;
    if (!p?.ids.has(pieceId)) return;
    node.classList.add("pickable");
    if (p.picked === pieceId) node.classList.add("picked");
    node.addEventListener?.("click", () => this.picking?.pick(pieceId));
  }

  /** Redrawn to ring the pieces that can be tapped: quietly, with no arrivals. */
  #redrawSeats() {
    if (!this.view) return;
    this.quiet = true;
    try {
      this.drawRivals();
      this.drawYou();
    } finally {
      this.quiet = false;
    }
    this.#layout();
  }

  /**
   * Somebody else's card, in the middle of the table, where it can be read.
   *
   * It used to go straight from the deck to a thumbnail at their seat, which
   * is 44px of four-line type nobody has ever read. A turn you are not in is
   * most of this game, so the card somebody is deciding over belongs in the
   * middle of the felt with their name on it -- which is where it would be at
   * a real table, because they would be holding it up and saying it out loud.
   */
  inPlayEl(inPlay) {
    const wrap = div("in-play");
    const mine = inPlay.who === this.view?.youId;

    // Whose card it is, said where the card is. The dot by their seat says
    // whose go it is; this says whose THIS is, which during a turn is the
    // same thing and during a trade very much is not.
    wrap.append(el("p", "in-play-who" + (mine ? " mine" : ""), mine ? "You" : inPlay.whoName));

    const spent = inPlay.state === "skipped" || inPlay.state === "dead";
    const card = actionCard(inPlay.name, { extra: spent ? "card-dead in-play-spent" : "" });
    wrap.card = card;
    wrap.append(card);
    return wrap;
  }

  /** What became of it, in the words a table would use. */
  #inPlayLine(inPlay) {
    switch (inPlay.state) {
      case "skipped": return "Let it go";      // whose it is, is over the card
      case "dead":    return "Can't play that";
      case "played":  return null;          // what it did is about to happen
      default:        return null;          // still looking at it; their name is over the card
    }
  }

  /**
   * What is going on while somebody else decides. During an auction that is
   * the lot and the bid standing on it, and nothing written: the bubble says
   * what was bid, and the ring round a seat says whose go it is -- the board
   * carries it, so this is the same on every phone without being sent
   * anywhere separately. Outside one it is whatever card they have in hand.
   */
  showWaiting(text, extra) {
    const st = this.clearStage();
    const ctrl = this.clearControls();
    const a = this.view?.auction;

    // A card the table was held up to read, kept there a moment longer than
    // the engine took over it. See #hold.
    const held = this.held && Date.now() < this.held.until ? this.held.inPlay : null;
    const inPlay = held ?? this.view?.inPlay;

    let line = text;

    if (extra) {
      st.append(extra);
    } else if (a) {
      this.drawLot(st, a);
      line = "";
      ctrl.classList?.add("bowl");          // the bowl, where the bidding is done
    } else if (inPlay && this.reading && this.shownName !== inPlay.name) {
      // A card just drawn while something done to you is still up to be
      // read: kept off the table until it has been tapped away (online the
      // others play on; playing alone the next go waits, see beforeTurn).
      this.drawnLater = [text, extra];
      line = "";
    } else if (inPlay) {
      const node = this.inPlayEl(inPlay);
      st.append(node);
      // Not while a piece just sold is still crossing the table.
      const hold = this.#untilClear();
      // Off the deck, like everybody's card is. Only once: a redraw in the
      // middle of somebody thinking must not deal it again.
      if (this.shown !== inPlay.name + inPlay.state) {
        // A card just drawn comes off the deck face down and turns over.
        // One that is only changing state (played, let go) is already up.
        const drawn = this.shownName !== inPlay.name;
        this.shown = inPlay.name + inPlay.state;
        this.shownName = inPlay.name;
        if (drawn) {
          node.card.classList.add("down");
          this.#dealFrom(node.card, this.els.bankDeck, { turn: -8, hold });
          this.#flip(node.card, true, 480 * motion() + hold);
          // Whose it is comes with it, not ahead of it.
          if (hold) this.#keepBack(node.firstChild ?? node, hold);
        } else if (hold) {
          this.#keepBack(node, hold);
        }
      } else if (hold) {
        // Redrawn while the table is still clearing: it stays out of sight
        // until then rather than popping in under the hammer.
        this.#keepBack(node, hold);
      }
      line = this.#inPlayLine(inPlay);
    } else {
      this.dealt = null;                    // the table is clear again
      this.lastHigh = 0;
      this.shown = null;
      this.shownName = null;
      // Between the opening's two auctions the values the first one left are
      // still lying on the table, face down, waiting for the second.
      const left = carriedOver(this.view);
      if (left) st.append(this.#carriedRow(left));
    }

    if (line) ctrl.append(this.note(line));
    this.#placeStage();
  }

  /**
   * The values the opening's first auction left on the table, lying face
   * down where the lot's values lie, until the second auction bids on them.
   *
   * After a sale the hammer is still sliding them into these places on its
   * own layer over the table, so these stay out of sight until it has: the
   * hammer's cards and these are the same cards, and only one of each may
   * show. After nobody bid they were never moved -- they are turned over.
   */
  #carriedRow({ count, how }) {
    const row = div("lot carried-row");
    const vr = div("value-row");
    const hold = this.#untilClear();
    for (let i = 0; i < count; i++) {
      const slot = div("value-slot");
      const card = valueCard(null);
      if (how === "nobid" && this.turnedOver !== this.view?.events?.at(-1)?.seq) card.classList.add("flip");
      slot.append(card);
      vr.append(slot);
    }
    if (how === "nobid") this.turnedOver = this.view?.events?.at(-1)?.seq;
    if (hold) this.#keepBack(vr, hold);
    row.append(vr);
    row.valueRow = vr;
    return row;
  }

  /** Out of sight for `ms`, then there: for what the hammer has not cleared room for yet. */
  #keepBack(node, ms) {
    node.style.visibility = "hidden";
    this.#later(() => { node.style.visibility = ""; }, ms);
  }

  /**
   * Hold a card up for a beat after the engine has finished with it.
   *
   * Letting a card go and drawing another costs the engine no time at all:
   * it happens, the next card is dealt, and both reach the screen in the same
   * frame -- so the one that was thrown away was never once visible. The beat
   * is the only reason anybody sees it, and seeing it is the point. A player
   * who turns down two cards and then buys your piece did something you were
   * entitled to watch happen.
   *
   * It is kept here rather than in the engine because how long a person needs
   * to read something is not the engine's business, and because the tests run
   * thousands of games in the time this would spend on one of them.
   */
  #hold(inPlay, base = 1900) {
    if (globalThis.__DANI_FAST__ || this.#asleep()) return;
    const ms = Math.round(base * pace.factor("showing"));
    this.held = { inPlay, until: Date.now() + ms };
    setTimeout(() => {
      this.held = null;
      if (!this.awaiting) this.showWaiting(this.view?.activeName && this.view.activeId !== this.view.youId ? `${this.view.activeName}…` : "");
    }, ms);
  }

  /* ---------------- questions ---------------- */

  /** Resolve with one value when something is pressed. */
  #ask(build) {
    return new Promise((resolve) => {
      const stage = this.clearStage();
      const ctrl = this.clearControls();
      build(stage, ctrl, resolve);
      this.#placeStage();
    });
  }

  button(label, onClick, ghost = false) {
    const b = el("button", "btn" + (ghost ? " btn-ghost" : ""), label);
    b.type = "button";
    b.addEventListener("click", onClick, { once: true });
    return b;
  }

  /** Every piece on the table, by id, so an option can be drawn as its card. */
  #pieceIndex() {
    const m = new Map();
    const v = this.view;
    if (!v) return m;
    for (const pc of v.you.pieces) m.set(pc.id, { ...pc, owner: v.you.name, mine: true });
    for (const r of v.others) for (const pc of r.pieces) m.set(pc.id, { ...pc, owner: r.name });
    return m;
  }

  /**
   * A draining bar, and when it is gone the go is over. It is the rulebook's
   * countdown, one player at a time and long enough to type into.
   * Tests turn it off, or every auction would take a quarter-minute a bidder.
   */
  #clock(host, onExpire) {
    // Playing alone there is nobody to keep waiting: no clock, and the
    // auction goes on until you say Pass.
    if (globalThis.__DANI_FAST__ || this.solo) return { reset() {}, stop() {}, pause() {} };

    // The host's countdown online, or your own setting.
    const SECONDS = this.bidSeconds ?? pace.bidSeconds();
    // Only the last five seconds are shown (Dani, Dec 2026): until then there
    // is no clock to watch, only the lot. The bar keeps its place, unseen.
    const SHOWN = Math.min(5, SECONDS);
    const bar = div("clock");
    const fill = div("clock-fill");
    fill.style.animationDuration = `${SHOWN}s`;
    bar.append(fill);
    host.append(bar);

    let timer = null;
    let ticks = [];
    const halt = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      for (const t of ticks) clearTimeout(t);
      ticks = [];
    };
    const appear = () => {
      fill.classList.remove("running");
      void fill.offsetWidth;                 // let the animation start over
      fill.classList.add("running");
      bar.classList.add("near");
    };
    // Held while you look at a card close up: reading is thinking, and you
    // come back to a full clock.
    const pause = () => {
      halt();
      fill.style.animationPlayState = "paused";
    };
    const reset = () => {
      halt();
      fill.style.animationPlayState = "";
      fill.classList.remove("running");
      bar.classList.remove("near");
      ticks.push(setTimeout(appear, (SECONDS - SHOWN) * 1000));
      timer = setTimeout(() => { sound.timeUp(); onExpire(); }, SECONDS * 1000);
      // A bar draining is no use to somebody reading the lot rather than
      // watching the clock, so the last three seconds are audible as well.
      // Only ever here, on your own go: nobody else's clock is your business.
      for (let i = 3; i >= 1; i--) {
        ticks.push(setTimeout(sound.tick, (SECONDS - i) * 1000));
      }
    };

    const api = { reset, pause, stop: () => { halt(); if (this.activeClock === api) this.activeClock = null; } };
    this.activeClock = api;
    reset();
    if (this.reading) pause();                // asked while something is up to be read
    return api;
  }

  askBid(req) {
    const { kind, pieceName, shownValues, hiddenValues, currentHigh, minBid, maxBid } = req;

    // The board already describes the lot, which is also how a guest's phone
    // knows about it. Fall back to the question itself if it somehow doesn't.
    const lot = req.view?.auction ?? this.view?.auction ?? {
      kind, pieceName,
      shown: shownValues ?? [],
      peeked: hiddenValues ?? null,
      hiddenCount: kind === "bank" ? Math.max(0, 3 - (shownValues?.length ?? 0)) : 0,
      high: currentHigh,
      highName: null,
    };

    this.guide?.bid();
    return this.#ask((stage, ctrl, resolve) => {
      this.drawLot(stage, lot);

      // A slider, in steps of £50,000, so every place it can stop is a bid
      // the rules allow: from the least you may bid -- the opening £50,000,
      // or £50,000 over the bid standing -- up to the most you can spend,
      // which is your money and the £1,000,000 overdraft on top of it.
      const low = minBid;
      const high = Math.max(low, maxBid);
      let amount = low;

      const box = div("bid-box");
      const said = div("bid-amount");
      const range = el("input", "bid-range");
      range.type = "range";
      range.min = String(low);
      range.max = String(high);
      range.step = String(UNIT);
      range.value = String(low);
      range.setAttribute?.("aria-label", "Your bid");

      const done = (value) => { clock.stop(); resolve(value); };
      const bid = this.button("Bid", () => done(amount));
      bid.classList.add("bid-go");
      // Pass is the quiet way out, a word under the rest, like Back.
      const pass = el("button", "link-back bid-pass", "Pass");
      pass.type = "button";
      pass.addEventListener("click", () => done(null), { once: true });

      const show = (v) => {
        amount = Math.min(high, Math.max(low, Math.round(v / UNIT) * UNIT));
        range.value = String(amount);
        amountInto(said, bidText(amount));
        const fill = high > low ? ((amount - low) / (high - low)) * 100 : 100;
        range.style.setProperty?.("--fill", `${fill.toFixed(1)}%`);
      };
      // Moving it is thinking about it, so the clock starts over: nobody is
      // cut off with a thumb on the slider.
      range.addEventListener("input", () => { show(Number(range.value)); clock.reset(); });

      // A thumb is a blunt thing and the track is thin, so the slider answers
      // to a band well above and below it, and wherever it is touched the
      // knob jumps there and follows the drag -- rather than only a press that
      // lands squarely on the knob, which took Dani a couple of goes.
      const track = div("bid-track");
      track.append(range);
      const at = (x) => {
        const r = range.getBoundingClientRect?.();
        if (!r?.width) return;
        const knob = 30;                            // the thumb's width, in app.css
        const t = Math.min(1, Math.max(0, (x - r.left - knob / 2) / Math.max(1, r.width - knob)));
        const before = amount;
        show(low + t * (high - low));
        if (amount !== before) clock.reset();
      };
      let dragging = null;
      track.addEventListener?.("pointerdown", (ev) => {
        if (ev.button > 0) return;
        ev.preventDefault?.();
        dragging = ev.pointerId;
        try { track.setPointerCapture?.(ev.pointerId); } catch { /* already gone */ }
        at(ev.clientX);
      });
      track.addEventListener?.("pointermove", (ev) => {
        if (dragging === ev.pointerId) at(ev.clientX);
      });
      const let_go = (ev) => { if (dragging === ev.pointerId) dragging = null; };
      track.addEventListener?.("pointerup", let_go);
      track.addEventListener?.("pointercancel", let_go);

      // The slider, and Bid at the end of it, where the thumb lets go; under
      // it what you would bid; and Pass under the two.
      const line = div("bid-row");
      line.append(track, bid);
      box.append(line, said, pass);

      // Down in the bowl at the near end of the line: the slider and Bid,
      // the amount, Pass, and the clock under that.
      ctrl.classList?.add("bowl");
      ctrl.append(box);
      // Running out of time is a pass, which is what happens at a real table
      // when the counting stops and you haven't said anything.
      const clock = this.#clock(ctrl, () => done(null));
      show(low);
    });
  }

  askCard(req) {
    const { card, isFirst, playable } = req;
    this.guide?.yourCard();
    return this.#ask((stage, ctrl, done) => {
      // An unplayable card is greyed out rather than explained.
      const drawn = actionCard(card.name, { extra: "down" + (playable ? "" : " card-dead") });
      stage.append(drawn);
      // Off the deck, face down, and turned over in front of you. Tap it to
      // read what it does. Not until the last piece sold has crossed the
      // table, though, and nothing to press until it is there to be read.
      // The deal is heard as it leaves the deck, not as it is asked for.
      const hold = this.#untilClear();
      this.#dealFrom(drawn, this.els.bankDeck, { turn: -8, hold });
      this.#flip(drawn, true, 480 * motion() + hold);
      if (hold) this.#keepBack(ctrl, hold);
      // Down in the bowl so the card has the middle of the table to itself.
      // The first card is played or drawn past -- it cannot be let go -- and
      // the second is played or let go.
      ctrl.classList?.add("bowl");
      const row = div("card-row");
      if (playable) row.append(this.button("Play it", () => done("play")));
      const other = isFirst
        ? this.button("Draw another", () => done("draw"), true)
        : this.button("Let it go", () => done("decline"), true);
      if (!playable) other.classList.add("wide");
      row.append(other);
      ctrl.append(row);
    });
  }

  /** The card being played, beside the choice it asks for. Tap it to read it. */
  //
  // Like every card coming into the middle, it waits for a piece just sold
  // to finish crossing the table -- the Lock is asked for the moment the
  // opening's hammer falls -- and so does the choice that goes with it.
  #playedCard(name, stage, ctrl) {
    const card = actionCard(name, { extra: "deal" });
    stage.append(card);
    const hold = this.#untilClear();
    if (!hold) return;
    card.style.animationDelay = `${hold}ms`;     // the deal's first frame is out of sight
    if (ctrl) this.#keepBack(ctrl, hold);
  }

  askOption(req) {
    const { card, options } = req;
    return this.#ask((stage, ctrl, done) => {
      this.#playedCard(card.name, stage, ctrl);
      ctrl.classList?.add("bowl");
      ctrl.append(this.#choices(options, done, card.kind));
    });
  }

  askLock(req) {
    this.guide?.lockPlace();
    return this.#ask((stage, ctrl, done) => {
      // The Lock is a card in the box, so show it rather than explain it.
      this.#playedCard("The Lock", stage, ctrl);
      ctrl.classList?.add("bowl");
      ctrl.append(this.#choices(req.options, done, "lock-place"));
      const row = div("btn-row");
      row.append(this.button("Keep it back", () => { this.#endPick(); done(null); }, true));
      ctrl.append(row);
    });
  }

  #endPick() {
    if (!this.picking) return;
    this.picking = null;
    this.#redrawSeats();
  }

  /**
   * A choice, made by tapping the piece you mean -- here under the card, or
   * on the table itself, where the pieces that can be chosen are ringed.
   *
   * A Trade is two taps: your own piece first, then the one you want for it.
   * Selling is one tap on your own piece; Spy, Buy and Private Auction are one
   * tap on theirs. Anything that is not about a piece (Steal: the Lock or the
   * Eye) is a button.
   */
  #choices(options, finish, kind) {
    const index = this.#pieceIndex();
    const host = div("pick");
    let over = false;
    const done = (o) => {
      if (over || !o) return;
      over = true;
      this.#endPick();
      finish(o);
    };

    const unique = (xs) => [...new Set(xs.filter(Boolean))];
    const trade = options.some((o) => o.givePieceId);
    const single = options.filter((o) => o.pieceId);
    const rest = options.filter((o) => !o.pieceId && !o.givePieceId);

    const pieceRow = (ids, onTap, picked) => {
      // Up to five on one line, so the card above keeps its room.
      const row = div("choice-row" + (ids.length > 4 ? " many" : "") + (ids.length <= 5 ? " one-line" : ""));
      for (const id of ids) {
        const pc = index.get(id);
        if (!pc) continue;
        const b = el("button", "choice" + (picked === id ? " picked" : ""));
        b.type = "button";
        b.append(pieceCard(pc.name, { locked: pc.locked }));
        if (!pc.mine) b.append(el("span", "choice-who", pc.owner));
        b.addEventListener("click", () => onTap(id));
        row.append(b);
      }
      return row;
    };

    let give = null;
    const draw = () => {
      if (over) return;
      host.innerHTML = "";
      if (trade) {
        const gives = unique(options.map((o) => o.givePieceId));
        const takes = give
          ? unique(options.filter((o) => o.givePieceId === give).map((o) => o.takePieceId))
          : [];
        const takeIt = (id) => done(options.find((o) => o.givePieceId === give && o.takePieceId === id));
        const giveIt = (id) => { give = id; sound.click(); draw(); };
        host.append(el("p", "pick-step", give ? "Now tap one to get" : "Tap one to give"));
        // With four or more to pick from, your own row gives way to the card
        // above: the one you picked is ringed at your place, and the others can
        // still be tapped there.
        if (!give || takes.length <= 3) host.append(pieceRow(gives, giveIt, give));
        if (give) host.append(pieceRow(takes, takeIt));
        this.picking = {
          ids: new Set([...gives, ...takes]),
          picked: give,
          pick: (id) => (takes.includes(id) ? takeIt(id) : gives.includes(id) ? giveIt(id) : null),
        };
      } else if (single.length) {
        const ids = unique(single.map((o) => o.pieceId));
        const pickIt = (id) => done(single.find((o) => o.pieceId === id));
        host.append(el("p", "pick-step", PICK_LINE[kind] ?? "Tap a piece"));
        host.append(pieceRow(ids, pickIt));
        this.picking = { ids: new Set(ids), picked: null, pick: pickIt };
      }
      this.#redrawSeats();
    };
    draw();

    if (rest.length) {
      const row = div("choice-row");
      const plain = div("choice-stack");
      for (const o of rest) {
        if (o.what === "lock" || o.what === "eye") {
          const b = el("button", "choice");
          b.type = "button";
          const c = div("token-card");
          c.append(div(o.what === "lock" ? "mark-lock mark-big" : "mark-eye mark-big"));
          b.append(c);
          b.append(el("span", "choice-who", o.what === "lock" ? "the Lock" : "the Eye"));
          b.addEventListener("click", () => done(o), { once: true });
          row.append(b);
        } else {
          plain.append(this.button(o.label, () => done(o)));
        }
      }
      if (row.children.length) host.append(row);
      if (plain.children.length) host.append(plain);
    }
    return host;
  }

  /* ---------------- the end ---------------- */

  /**
   * The end of the evening: a last title card once the last piece has
   * crossed the table, then the reckoning on the table itself, then who won.
   */
  showScores(scores, winners) {
    if (this.scoresShown) return;
    this.scoresShown = true;
    const over = [...(this.view?.events ?? [])].reverse().find((e) => e.kind === "over");
    const fast = globalThis.__DANI_FAST__ || !globalThis.document?.body || this.#asleep();
    music.fadeAway(4);
    room.fadeAway(4);
    if (fast) { this.#banner(scores, winners); return; }
    this.#settled().then(() =>
      this.#storyCard(storyText({ what: "over", why: over?.why }, this.view), "over"))
      .then(() => this.guide?.story("over"))
      .then(() => this.#reckon(scores, winners));
  }

  /**
   * The reckoning, played on the table rather than read off a list.
   *
   * One player at a time, from the lowest final total to the highest, so the
   * last one counted is the winner. Their money is ringed; each of their pieces
   * has its value card slid out from under it and turned over; each value goes
   * across to their money as cash, and the money counts up as it lands. A Fake
   * sends nothing and gets a dull knock. Then the next player.
   *
   * About three and a half seconds a player however many pieces they hold --
   * more pieces, quicker turns -- and a tap anywhere skips to the end.
   */
  #reckon(scores, winners) {
    this.els.logOverlay?.classList.add("hidden");
    this.els.leaveOverlay?.classList.add("hidden");
    this.clearStage();
    this.clearControls();
    // The decks have done their work: their room is for the values.
    document.body?.classList?.add("counting");
    if (!document.body || !globalThis.requestAnimationFrame) { this.#banner(scores, winners); return; }

    const k = reducedMotion() ? 0.4 : motion();
    const T = (ms) => Math.round(ms * k);
    const you = this.view?.youId;
    const layer = div("reckon-layer");
    this.#sized(layer);
    document.body.append(layer);

    const timers = [];
    const at = (ms, fn) => timers.push(setTimeout(fn, ms));
    const placeOf = (id) => (id === you ? this.els.you : this.seatEls?.get(id));
    const cashOf = (id) => (id === you ? this.els.youCash : this.seatEls?.get(id))?.querySelector?.(".cash");
    const placed = new Map();

    // Where each value card will lie: out from under its owner's pieces
    // toward the middle of the table, upright so it reads whichever way the
    // seat is turned -- and side by side along the seat, a card's width apart,
    // rather than each straight out from its own piece, where a seat's pieces
    // tucked under each other put their values on top of each other too.
    const spots = new Map();
    const wanted = [];
    const f = this.els.felt?.getBoundingClientRect?.();
    for (const sc of scores) {
      const held = (sc.held ?? [])
        .map((pc) => ({ pc, r: this.pieceEls.get(pc.id)?.getBoundingClientRect?.() }))
        .filter((x) => x.r?.width);
      if (!held.length || !f?.width) continue;
      const n = held.length;
      const cx = held.reduce((a, x) => a + x.r.left + x.r.width / 2, 0) / n;
      const cy = held.reduce((a, x) => a + x.r.top + x.r.height / 2, 0) / n;
      const mid = { x: f.left + f.width / 2, y: f.top + f.height / 2 };
      const d = Math.hypot(mid.x - cx, mid.y - cy) || 1;
      const dir = { x: (mid.x - cx) / d, y: (mid.y - cy) / d };
      // Along the seat: square to the way in.
      const tan = { x: -dir.y, y: dir.x };
      const room = f.width * 0.86;
      // The step between two upright cards along that line, so neither their
      // sides nor their tops and bottoms touch.
      const stepFor = (w) => Math.min(
        (w + 5) / Math.max(1e-3, Math.abs(tan.x)),
        (w * 1.397 + 5) / Math.max(1e-3, Math.abs(tan.y)));
      // A card's own width, not its box on screen: a piece turned along the
      // curve has a box far wider than itself.
      const node = this.pieceEls.get(held[0].pc.id);
      const own = (node?.querySelector?.(".card-piece") ?? node)?.offsetWidth || held[0].r.width;
      let w = Math.max(own * 1.05, 46);
      while (w > 30 && stepFor(w) * (n - 1) + w > room) w -= 1;
      const step = stepFor(w);
      // Clear of the pieces: past half their depth and half its own height.
      const deep = Math.max(...held.map((x) => Math.abs(x.r.width * dir.x) + Math.abs(x.r.height * dir.y)));
      const out = Math.min(deep / 2 + (w * 1.397) / 2 + 6, f.height * 0.3);
      // Left to right along the seat in the order the pieces lie there.
      held.sort((a, b) => ((a.r.left - b.r.left) * tan.x + (a.r.top - b.r.top) * tan.y));
      const pts = held.map((_, i) => {
        const along = (i - (n - 1) / 2) * step;
        return { x: cx + dir.x * out + tan.x * along, y: cy + dir.y * out + tan.y * along };
      });
      held.forEach((x, i) => wanted.push({ id: x.pc.id, r: x.r, x: pts[i].x, y: pts[i].y, w }));
    }
    // Then everybody's together, eased apart until none lies on another, nor
    // on anybody's money -- nor on a piece, if there is room (spread.js).
    if (wanted.length) {
      const box = (n) => n?.getBoundingClientRect?.();
      const seen = (r) => r?.width;
      const money_ = scores.map((sc) => box(cashOf(sc.id))).filter(seen);
      const pieces = wanted.map((c) => c.r);
      const got = spread(wanted, { hard: money_, soft: pieces, felt: f });
      wanted.forEach((c, i) => spots.set(c.id, { to: got.spots[i], w: got.w, r: c.r }));
    }

    const lay = (pc, animate) => {
      if (placed.has(pc.id)) return placed.get(pc.id);
      const spot = spots.get(pc.id);
      if (!spot) return null;
      const { to, w, r } = spot;
      const from = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const card = valueCard(pc.value, { extra: "reckon-value" + (animate ? " down" : "") });
      card.style.setProperty("--cw", `${w.toFixed(1)}px`);
      this.#lay(layer, card, to);
      if (animate) {
        card.animate?.([
          { translate: `${Math.round(from.x - to.x)}px ${Math.round(from.y - to.y)}px` },
          { translate: "0 0" },
        ], { duration: T(380), easing: "cubic-bezier(0.3, 0.7, 0.3, 1)" });
        sound.lifted();
      }
      placed.set(pc.id, card);
      return card;
    };

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      layer.classList.add("done");
      for (const sc of scores) {
        for (const pc of sc.held ?? []) lay(pc, false)?.classList.remove("down");
        this.#setCash(sc.id, sc.total);
        placeOf(sc.id)?.classList.remove("reckoning");
      }
      this.#banner(scores, winners);
    };
    layer.addEventListener("click", finish);

    let t = T(500);
    for (const sc of scores) {
      const held = (sc.held ?? []).filter((pc) => this.pieceEls.has(pc.id));
      const n = held.length;
      const every = n ? Math.min(T(650), T(1700) / n) : 0;
      let running = sc.cash;
      at(t, () => {
        placeOf(sc.id)?.classList.add("reckoning");
        this.#setCash(sc.id, sc.cash);
      });
      held.forEach((pc, i) => {
        const t0 = t + T(350) + i * every;
        at(t0, () => {
          const c = lay(pc, true);
          if (c) this.#flip(c, true, T(260), { free: true });
        });
        at(t0 + T(650), () => {
          const c = placed.get(pc.id);
          const cash = cashOf(sc.id);
          if (pc.value > 0 && c && cash) this.#flyMoney(c, cash, pc.value);
          else sound.fake();
        });
        at(t0 + T(650) + T(820), () => {
          running += pc.value;
          this.#setCash(sc.id, running);
        });
      });
      const end = n ? t + T(350) + (n - 1) * every + T(650 + 820) : t + T(900);
      at(end + T(450), () => {
        this.#setCash(sc.id, sc.total);
        placeOf(sc.id)?.classList.remove("reckoning");
      });
      t = end + T(650);
    }
    at(t, finish);
  }

  /** A winner's head: a general's own, or the one you are shown with. Nobody's in a room of friends. */
  #headOf(name, you) {
    if (you) return this.youIcon ? iconSvg(this.youIcon, "end-head") : "";
    return this.reads?.has(name) ? iconSvg(byName.get(name.toLowerCase())?.id, "end-head") : "";
  }

  /** A player's money, redrawn at `amount`, as it counts up at the reckoning. */
  #setCash(id, amount) {
    const host = id === this.view?.youId ? this.els.youCash : this.seatEls?.get(id);
    const old = host?.querySelector?.(".cash");
    if (!old?.replaceWith) return;
    if (old.dataset?.amount === String(amount)) return;
    const fresh = cashCard(amount, { size: "cash-mini", extra: "settle" });
    if (fresh.dataset && old.dataset) fresh.dataset.owner = old.dataset.owner ?? "";
    // Where it lies along the rim goes with it (#curveSeat).
    for (const k of ["translate", "rotate"]) if (old.style?.[k]) fresh.style[k] = old.style[k];
    old.replaceWith(fresh);
  }

  /**
   * Who won, alone on a darkened table until a tap anywhere: then the
   * leaderboard takes its place (game.js, which `winnerSeen` tells). Your own
   * win is lit warmly and has the cork; a general's is dark, and has the gavel
   * put down.
   */
  #banner(scores, winners) {
    this.els.logOverlay?.classList.add("hidden");
    this.els.leaveOverlay?.classList.add("hidden");
    const box = this.els.scoreboard;
    box.innerHTML = "";
    const youName = this.view?.you?.name;
    const top = scores.filter((sc) => winners.includes(sc.name));
    box.append(el("p", "end-kick", top.length > 1 ? "A shared win" : "The winner"));
    const yours = top.some((sc) => sc.name === youName);
    if (yours || !this.solo) sound.cork(); else sound.unsold();
    if (yours) setTimeout(() => music.encore(), 2200);
    this.els.overlay.classList.add("winner");
    this.els.overlay.classList.toggle("yours", yours);
    for (const sc of top) {
      const row = div("end-winner");
      const head = this.#headOf(sc.name, sc.name === youName);
      if (head) {
        const face = div("end-face");
        face.innerHTML = head;
        row.append(face);
      }
      row.append(el("span", "end-name", sc.name === youName ? "You" : sc.name));
      row.append(amountInto(el("span", "end-total"), money(sc.total)));
      box.append(row);
      (sc.id === this.view?.youId ? this.els.you : this.seatEls?.get(sc.id))?.classList?.add("won");
    }
    // Somebody else's evening: where you came in it.
    const mine = scores.find((sc) => sc.id === this.view?.youId) ?? scores.find((sc) => sc.name === youName);
    if (!yours && mine) {
      const place = 1 + scores.filter((sc) => sc.total > mine.total).length;
      box.append(el("p", "end-you", `You came ${["", "first", "second", "third", "fourth", "fifth"][place] ?? place}`));
    }
    box.append(el("p", "tap-on", "Tap to continue"));
    this.els.overlay.classList.remove("hidden");
    const layer = div("end-tap");
    document.body?.append(layer);
    // The first moment is ignored, so a tap to skip the reckoning can't take
    // the winner away as well.
    pause.dismissible(layer, () => {
      layer.remove();
      sound.page();
      this.sayWinnerSeen();
    }, { after: 900 });
  }
}

/* ---------------- frame-to-frame comparison ---------------- */

function ownerMap(view) {
  const m = new Map();
  for (const pc of view.you.pieces) m.set(pc.id, view.youId);
  for (const r of view.others) for (const pc of r.pieces) m.set(pc.id, r.id);
  return m;
}

/** What each kind of card asks you to tap. */
const PICK_LINE = {
  spy: "Tap one to spy on",
  private_auction: "Tap one to auction",
  buy_player: "Tap one to buy",
  sell_bank: "Tap one to sell",
  sell_fixed: "Tap one to sell",
  "lock-place": "Tap one to lock",
};

/** A bid, the short way every amount is said: £350k. */
function bidText(n) {
  return money(Math.abs(n));
}

/**
 * Everybody else in the order they sit after you, which is the order they
 * play in: engine ids are p0, p1 ... in seat order, so whoever comes after
 * you goes first and the table wraps round to whoever comes before you.
 */
function seatingOrder(view) {
  const others = view?.others ?? [];
  const num = (id) => Number(String(id).replace(/\D/g, ""));
  const me = num(view?.youId);
  if (!Number.isFinite(me) || others.some((r) => !Number.isFinite(num(r.id)))) return others.slice();
  const n = others.length + 1;
  const after = (id) => (num(id) - me + n * 8) % (n * 8);
  return others.slice().sort((a, b) => after(a.id) - after(b.id));
}

/**
 * When each card of a lot moves, in ms from the lot first appearing. `wait`
 * is how long the table still had to clear when it appeared: a lot left over
 * from the opening's first auction waits that long for the hammer before its
 * piece comes up. Its values are already lying there, so they are not dealt.
 */
function lotPlan(lot, quick, wait = 0) {
  const k = quick ? 0.35 : motion();
  const n = (lot.shown?.length ?? 0) + (lot.peeked?.length ?? lot.hiddenCount ?? 0);
  // The piece first: up on its deck and turned over before the bank deals a
  // single value beside it, so the lot is the first thing to see.
  const pieceFlip = lot.kind === "bank" ? wait + 380 * k : 0;
  const valuesFrom = pieceFlip + 600 * k;
  const valueDeal = (i) => (lot.carried ? wait : valuesFrom + i * 220 * k);
  const dealt = valueDeal(Math.max(0, n - 1)) + 420 * k;
  return {
    pieceDeal: wait,
    pieceFlip,
    valueDeal,
    valueFlip: (i) => dealt + i * 260 * k,
  };
}

/**
 * Values the opening's first auction left lying on the table for its second,
 * if that is where the evening is: the newest auction event is the first
 * one's end, and it said it was leaving them. How many: what the hammer dealt
 * back less the one it took, or every one of them if nobody bid.
 */
function carriedOver(view) {
  if (view?.phase !== "opening" || view.auction) return null;
  const last = [...(view.events ?? [])].reverse()
    .find((e) => e.kind === "lot" || e.kind === "won" || e.kind === "nobid");
  if (!last?.carries) return null;
  if (last.kind === "won") return last.row > 1 ? { count: last.row - 1, how: "won" } : null;
  if (last.kind === "nobid") return last.count ? { count: last.count, how: "nobid" } : null;
  return null;
}

/**
 * How far something on the table is turned, in degrees, counting every turn
 * between it and the page: a seat lies along the curve of the rim, and a card
 * flown to it should arrive lying the same way rather than snap round.
 */
function turnOf(node) {
  let turn = 0;
  if (!globalThis.getComputedStyle) return turn;
  for (let n = node; n && n !== document.body; n = n.parentElement) {
    const t = getComputedStyle(n).transform;
    const m = t && t !== "none" ? /^matrix\(\s*([^,]+),\s*([^,]+)/.exec(t) : null;
    if (m) turn += (Math.atan2(Number(m[2]), Number(m[1])) * 180) / Math.PI;
    turn += parseFloat(getComputedStyle(n).rotate) || 0;     // a card on the curve: #curveSeat
  }
  return turn;
}

/** How many cards fly out of the pack to each deck: a sense of it, not the count. */
const PACK = { act: 6, item: 4, val: 4 };

/** What each chapter of the evening says. */
function storyText(e, view) {
  switch (e.what) {
    case "first":
      return { title: "The First Auction", line: "All three values shown." };
    case "second": {
      // What the first auction left lying there: two of its three, or all
      // three if nobody bid.
      const left = carriedOver(view)?.count ?? 2;
      return { title: "The Second Auction", line: `${left} remaining ${left === 1 ? "value" : "values"}` };
    }
    case "begin": {
      const name = e.who === view?.youId ? null : view?.others?.find((r) => r.id === e.who)?.name;
      return {
        title: "The Game Begins",
        line: e.who === view?.youId ? "You have the first move" : name ? `${name} has the first move` : "The cards are dealt",
      };
    }
    case "last":
      return { title: "One Piece Left", line: "When it leaves the bank, the evening is over." };
    case "over":
      return {
        title: /bust/i.test(e.why ?? "") ? "Everybody Is Bust" : "The Bank Is Empty",
        line: "The final reckoning",
      };
    default:
      return null;
  }
}

function moneyMap(view) {
  const m = new Map([[view.youId, view.you.money]]);
  for (const r of view.others) m.set(r.id, r.money);
  return m;
}

export { money };
