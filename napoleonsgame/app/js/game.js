/**
 * Boots the table, in one of three roles:
 *
 *   solo   -- you and two to four computer players, entirely in this browser
 *   host   -- you run the game and publish the board for everyone else
 *   guest  -- you read the board the host publishes and answer when asked
 *
 * The host runs the engine because there is no server to run it on. That is the
 * same arrangement Pay Up uses, and it means the host has to stay connected.
 */

import { createGame, runOpening, takeTurn, viewFor, makeRng, bankPieces, piecesOf } from "./engine/engine.js";
import { generalAgent, paramsFor } from "./engine/general-agent.js";
import { FAKE } from "./engine/cards.js";
import { Table } from "./table.js";
import { loadSession, saveSession, clearSession, keepSeat, forgetSeat } from "./session.js";
import {
  listSeats, watchRoom, publishState, sendAnswer, getRoom, setRoomStatus, leaveRoom,
  reopenRoom, setReady, readAnswer,
} from "./rooms.js";
import { saveScores, savedAt, fillBoard, fillShort, loadSoloPage, monthStart, SOLO } from "./leaderboard.js";
import { me as signedIn, saveProfile, fetchProfile, nameKey } from "./account.js";
import { blankStats, normal, countGame, toIntroduce, guestReads, keepGuestReads } from "./profile.js";
import { byId, byName, chooseTable, levelOf, iconFor, iconSvg } from "./generals.js";
import { kept, ended, keeper, forget, markOf, CannotResume } from "./resume.js";
import { openReview } from "./review.js";
import { getSupabase } from "./supabaseClient.js";
import { isSupabaseConfigured } from "./config.js";
import { publisher, answers } from "./hostlink.js";
import { keepAwake, letSleep } from "./awake.js";
import * as pace from "./pace.js";
import * as pause from "./pause.js";
import * as guide from "./guide.js";
import * as music from "./music.js";
import * as room from "./room.js";
import * as sound from "./sound.js";

const ui = new Table();
const session = loadSession();

if (!session) location.href = "index.html";

// Playing alone, nobody is kept waiting: no bidding clock.
ui.solo = session?.mode === "solo";

// The table's music starts off, for everybody: the room's own noises are
// enough to sit down to, and the note at the top brings the band in. Once
// somebody has brought it in, the table remembers (its own setting, apart
// from the front page's piano).
music.setup({ track: "game", on: false, key: "dani_music_table" });

// A first game: Napoleon at your elbow, explaining the table as it happens.
// Somebody who has just signed up is shown round; anybody can have him back
// from the table's settings.
guide.setup({ on: session?.mode === "solo" && Boolean(session?.learn) });
ui.guide = guide;

// And the club through the wall, on every phone with the noises on.
room.setup({ solo: session?.mode === "solo" });

/**
 * Play again. On your own that is a fresh game. Online it is the same room,
 * under the same code -- the code is what the leaderboard is kept under -- so
 * everybody goes back to its lobby and presses Ready again.
 */
const again = document.getElementById("btn-again");
if (session?.mode === "online" && session.code) again.textContent = `Back to room ${session.code}`;
again.addEventListener("click", async () => {
  if (session?.mode === "solo") {
    forget();
    location.href = "game.html";
    return;
  }
  try {
    if (session?.isHost) await reopenRoom(session.roomId);
    await setReady(session.playerId, false);
  } catch { /* the lobby will sort itself out */ }
  location.href = "index.html";
});

/* ---------------- the end of a game ---------------- */

/**
 * Three steps, each in place of the last: who won (table.js, until a tap);
 * your line of this month's leaderboard, with Play again and Home; and, from
 * there, the whole leaderboard, with the way back and, for a guest, Sign up. `end` is what the last two show, once the score is in: `short` and
 * `full` each fill the board they are given.
 */
let end = null;
let endStep = "winner";
const $ = (id) => document.getElementById(id);

function showEnd(step) {
  endStep = step;
  const full = step === "full";
  const see = (id, on) => $(id)?.classList.toggle("hidden", !on);
  see("scoreboard", false);
  see("leaderboard", true);
  see("btn-board", !full && Boolean(end));
  see("end-ways", !full);
  see("btn-signup", full && end?.guest);
  see("btn-end-back", full);
  $("overlay")?.classList.remove("winner", "yours");
  $("overlay")?.classList.toggle("full", full);
  const host = $("leaderboard");
  if (!host) return;
  if (!end) fillBoard(host, null, { waiting: "Finding your place…" });
  else end[step](host);
}

/** What the end shows, once it is known. */
function endWith(what) {
  end = what;
  if (endStep !== "winner") showEnd(endStep);
}

ui.winnerSeen.then(() => showEnd("short"));
$("btn-board")?.addEventListener("click", () => { sound.page(); showEnd("full"); });
$("btn-end-back")?.addEventListener("click", () => { sound.page(); showEnd("short"); });
$("btn-signup")?.addEventListener("click", () => { location.href = "index.html#signup"; });

// Back to the front page, tidying up on the way exactly as leaving does
// (wireLeave, below, says what that means for this seat).
document.getElementById("btn-menu")?.addEventListener("click", async () => {
  if (ui.onLeave) await ui.onLeave();
  else { clearSession(); location.href = "index.html"; }
});

/** The end of a game with friends: this room's board. `at`: when your line was written, if it was. */
function showRoomEnd(scores, me, at) {
  const total = scores?.find((sc) => sc.name === me)?.total ?? null;
  endWith({
    short: (host) => fillShort(host, { name: me, table: scores ?? [] }),
    full: (host) => fillBoard(host, session.code, { fresh: at, mine: { name: me, score: total, at } }),
  });
}

/* ---------------- the way out ---------------- */

/**
 * Leaving the table.
 *
 * The table asks before it calls this -- it cannot be undone -- but what it
 * means depends entirely on which seat you are in, and the table has no idea
 * which that is. So each of the three modes below says what leaving costs and
 * what has to be tidied up on the way, and this hands both to the table.
 */
function wireLeave({ note, before }) {
  ui.leaveNote = note;
  ui.onLeave = async () => {
    try { await before?.(); } catch { /* going anyway */ }
    clearSession();
    location.href = "index.html";
  };
}

// Works from the moment the table is on screen, whatever else is still loading.
wireLeave({ note: "You can start again from the front page." });

/* ---------------- the human at this phone ---------------- */

/** Wraps the Table's questions up as an agent the engine can call. */
function humanAgent(again = null) {
  const wrap = (fn) => async (req) => {
    // A game being picked up again: what was answered last time, until it runs out.
    if (again) {
      const was = again.answer();
      if (was) return was.value;
      const value = await ask(fn, req);
      again.answered(value);
      return value;
    }
    return ask(fn, req);
  };
  const ask = async (fn, req) => {
    // Nothing is asked while something is up to be read.
    await pause.clear();
    ui.setView(req.view);
    ui.awaiting = true;
    try { return await fn(req); } finally { ui.awaiting = false; }
  };
  return {
    bid: wrap((req) => ui.askBid(req)),
    chooseCard: wrap((req) => ui.askCard(req)),
    chooseOption: wrap((req) => ui.askOption(req)),
    placeLock: wrap((req) => ui.askLock(req)),
  };
}

/**
 * Bots take a moment, like somebody at the table would. It is not only
 * politeness: every bid is now shown as it is made, and an answer that lands
 * instantly is an answer nobody can read. The wait varies so a round of
 * bidding doesn't tick like a metronome, and a bid is held a good deal longer
 * than a pass so you can see what they went to.
 *
 * Tests turn the whole thing off.
 */
const SLOW = !globalThis.__DANI_FAST__;

/**
 * How long each kind of answer is sat on, in milliseconds, before and after
 * the player's own tempo is applied. Every number the table's speed depends on
 * is here, so it can be tuned in one place rather than hunted for.
 *
 * They are not all the same, because the decisions aren't. A pass is a shake
 * of the head. An opening bid is somebody sizing up a piece they have only
 * just seen. A raise is that again, against a number somebody else has just
 * put on it, which is the longest anyone takes over anything.
 */
const PACE = {
  // Bids about 40% quicker than they were: Dani found waiting on the bots
  // the slow part of an auction.
  bidOpen:  [1300, 2300],
  bidRaise: [1500, 2700],
  bidPass:  [550, 1100],
  // Out of this lot already, and only asked again because somebody raised:
  // a glance, not a decision.
  bidStillOut: [120, 260],
  // And their cards likewise (Dec 2026): over a third of all the waiting in a
  // game was here. Still long enough to read the card they are holding up.
  card:     [1300, 2200],
  option:   [1200, 2100],
  lock:     [1000, 1800],
  lockPass: [600, 1100],
};

/** Now and then somebody stops and actually thinks about a bid. */
const LONG_THINK = 0.15;
const LONG_THINK_MS = [1000, 2600];

function pacedAgent(seed, general, live = () => true) {
  // Each general plays at their own strength, in their own character.
  const inner = generalAgent(paramsFor({ level: levelOf(general.id), risk: general.risk, bluff: general.bluff }), seed);
  const rng = makeRng(seed ^ 0x5bd1);

  /**
   * Nobody at a table plays at the same speed as everybody else, and whoever
   * dawdles over one bid dawdles over the next. So each player draws a tempo
   * of their own and keeps it all game: it is what makes three bots read as
   * three people rather than as one engine answering three times.
   */
  const tempo = 0.8 + rng() * 0.5;

  const between = ([low, high]) => low + rng() * (high - low);

  /**
   * Decide first, then take as long over it as a person would.
   *
   * A flat pause doesn't work here, in either direction. The engine asks every
   * bidder every time round, so even a short auction is nine or ten answers;
   * at a long pause each that is minutes of watching other people, and most of
   * it spent on players who only said no. But a pause that is always the same
   * length stops reading as thought at all -- it reads as a timer. Hence the
   * tempo above, the spread below, and the occasional proper think.
   */
  // `dial` is the speed setting it answers to: everything a computer player
  // does, bids and cards alike, goes with the one dial for them.
  const think = (range, dial) => {
    if (!SLOW || !live()) return Promise.resolve();
    let ms = between(range) * tempo * pace.factor(dial);
    if ((range === PACE.bidOpen || range === PACE.bidRaise) && rng() < LONG_THINK) ms += between(LONG_THINK_MS);
    // And nobody moves while something is up to be read (pause.js).
    return new Promise((r) => setTimeout(r, ms)).then(() => pause.clear());
  };

  // `range` may look at the question and at the answer, because how long an
  // answer is worth sitting on depends on what the answer turned out to be.
  const paced = (fn, range, dial = "cards") => async (req) => {
    const answer = fn(req);
    await think(typeof range === "function" ? range(req, answer) : range, dial);
    return answer;
  };

  let out = false;                         // passed on this lot, and not come back in

  return {
    // Everything announced at the table, as it happens: their memory.
    notice: (e) => {
      if (e.kind === "lot") out = false;
      inner.notice?.(e);
    },
    bid: paced((r) => inner.bid(r), (req, answer) => {
      const was = out;
      out = answer == null;
      if (out) return was ? PACE.bidStillOut : PACE.bidPass;
      return req.currentHigh ? PACE.bidRaise : PACE.bidOpen;
    }),
    chooseCard: paced((r) => inner.chooseCard(r), PACE.card),
    chooseOption: paced((r) => inner.chooseOption(r), PACE.option),
    placeLock: paced((r) => inner.placeLock(r), (_req, answer) =>
      answer == null ? PACE.lockPass : PACE.lock),
  };
}

/* ---------------- solo ---------------- */

/**
 * A game left close to its end (Dani: still recorded), written down while it
 * is played so that closing the tab counts too: the next page load settles
 * it as a loss against everybody at the table.
 */
const LIVE_KEY = "dani_live_game";
const LATE = 3;                          // pieces left in the bank or fewer: close to the end

function keepLive(live) {
  try {
    if (live) localStorage.setItem(LIVE_KEY, JSON.stringify(live));
    else localStorage.removeItem(LIVE_KEY);
  } catch { /* private window */ }
}

/** A game left late last time, by this account: counted now, as a loss to all. */
async function settleLeftGame(account) {
  let live = null;
  try { live = JSON.parse(localStorage.getItem(LIVE_KEY) ?? "null"); } catch { /* junk */ }
  keepLive(null);
  if (!live?.late || !account || live.userId !== account.id) return;
  const { stats } = countGame(normal(account.stats), { abandoned: true, opponents: live.opponents.map((id) => ({ id })) });
  await saveProfile({ stats });
}

/** Whether you have ever finished a month top of the board: Napoleon's way to the table. */
async function wonAMonth() {
  if (!isSupabaseConfigured()) return false;
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.rpc("dani_won_a_month");
    return !error && data === true;
  } catch {
    return false;
  }
}

/** Whether `usernameKey` is in this month's top ten, and whether the month has the 25 games Tomyris wants. */
async function topTen(usernameKey) {
  const no = { in: false, busy: false };
  if (!isSupabaseConfigured() || !usernameKey) return no;
  try {
    const rows = await loadSoloPage({ since: monthStart(), from: 0, count: 25 });
    return { in: rows.slice(0, 10).some((r) => r.username_key === usernameKey), busy: rows.length >= 25 };
  } catch {
    return no;
  }
}

/** Napoleon asking for a review, once: after a first top ten, or 25 wins. */
const REVIEW = {
  top10: [
    "A word before we begin. I noticed you have just appeared in the top ten of this month's leaderboard.",
    "It is an honour to have you there.",
    "Would you help the game keep growing, by writing a few words about how your experience has been so far?",
  ],
  wins25: [
    "A word before we begin. Twenty-five victories at this table.",
    "It is an honour to see you enjoy the game so much.",
    "Would you help it keep growing, by writing a few words about how your experience has been so far?",
  ],
};

/** After the first general to come to the table: that each has a style, and where to keep what you make of it. */
const STYLE = [
  "Each general has a style of their own. Some take risks and some play safe. Some bluff.",
  "Tap a player during the game to note down your guesses about them.",
];

async function runSolo() {
  // Signed in, your record is kept and earns you new generals; as a guest,
  // the first four every time and nothing kept.
  let account = session.guest ? null : signedIn();
  // The page went away in the middle of a game (resume.js): back to it.
  // Or at its very end: the ending again, and whatever of it was not saved yet.
  const last = ended(account?.id);
  const before = last ?? kept(account?.id);
  // What only the server can say is asked all at once, going by this phone's
  // copy of the record, and used below if the record still wants it: one wait
  // before the pack is opened rather than several in a row.
  let month = null;
  let top = null;
  if (account && !before) {
    const known = normal(account.stats);
    if (!known.unlocked.includes("napoleon")) month = wonAMonth();
    if (!known.flags.top10Asked || !known.unlocked.includes("tomyris")) top = topTen(nameKey(account.username));
    await settleLeftGame(account);
    account = (await fetchProfile().catch(() => null)) ?? signedIn() ?? account;
  }
  let stats = last?.over.stats ? normal(last.over.stats) : account ? normal(account.stats) : blankStats();
  const me = account?.username?.slice(0, 14) || "You";

  // Napoleon has his own way to the table: top of the board for any month, once it is over.
  if (account && !before && !stats.unlocked.includes("napoleon") && await (month ?? wonAMonth())) {
    stats.unlocked.push("napoleon");
  }
  // And Tomyris hers: a place in the month's top ten, once it has 25 games in it.
  if (account && !before && !stats.unlocked.includes("tomyris")) {
    const now = await (top ?? topTen(nameKey(account.username)));
    if (now.in && now.busy) stats.unlocked.push("tomyris");
  }

  // Who sits down: everybody newly come to the table first, then a draw that
  // favours the strongest you have earned.
  const seats = Math.min(4, Math.max(2, Math.round(Number(session.players) || 4) - 1));
  const fresh = account && !before ? toIntroduce(stats) : [];
  const table = before?.table ?? chooseTable(stats, seats, { fresh });
  const introduce = fresh.filter((id) => table.includes(id))
    // Napoleon last: his entrance is the grand one.
    .sort((x, y) => (x === "napoleon") - (y === "napoleon"));
  const generals = table.map((id) => byId.get(id));
  // Never two players of one name: a username that is a general's is "You".
  const shownMe = generals.some((g) => g.name.toLowerCase() === me.toLowerCase()) ? "You" : me;
  const names = [shownMe, ...generals.map((g) => g.name)];
  const seed = before?.seed ?? Math.floor(Math.random() * 1e9);

  // Every answer kept as it is given; and a game being picked up again played
  // through to where it was with nothing shown, then shown from there.
  const keep = keeper({ userId: account?.id ?? null, seed, table }, before?.answers);
  const left = [...(before?.answers ?? [])];
  let live = !before;
  let steps = 0;
  const goLive = () => { live = true; ui.setView(viewFor(s, "p0")); ui.drawLog(s.log); };
  const caughtUp = () => {
    if (live) return true;
    if (s.log.length > steps) {
      steps = s.log.length;
      if (steps === before.steps && markOf(s) !== before.mark) throw new CannotResume("not the same game");
    }
    if (!left.length && steps >= before.steps) goLive();
    return live;
  };
  const again = {
    answer() {
      if (left.length) return { value: left.shift() };
      if (!live) goLive();
      return null;
    },
    answered: keep.answered,
  };
  const agents = [humanAgent(again), ...generals.map((g, i) => pacedAgent(seed + (i + 1) * 977, g, () => live))];

  // Your read on each of them, kept from game to game.
  const reads = account ? stats.reads : guestReads();
  ui.reads = {
    has: (name) => name !== shownMe && byName.has(String(name).toLowerCase()) && names.includes(name),
    get: (name) => reads[byName.get(String(name).toLowerCase())?.id] ?? null,
    set: (name, value) => {
      const id = byName.get(String(name).toLowerCase())?.id;
      if (!id) return;
      reads[id] = value;
      if (account) { stats.reads = reads; saveProfile({ stats }); }
      else keepGuestReads(reads);
    },
    icon: (name) => iconSvg(byName.get(String(name).toLowerCase())?.id ?? null),
  };

  // The head you are shown with, should you win.
  ui.youIcon = iconFor(account?.icon);

  if (last) {
    wireLeave({ note: "", before: forget });
    ui.setView(last.over.view);
    ui.drawLog(last.over.log);
    ui.showScores(last.over.scores, last.over.winners);
    return settle(last.over, keep.over(last.over), account);
  }

  // What the game did, for the record: the least money you had, the most
  // pieces you held at once, and whether you traded a Fake for the million.
  const track = { lowest: Infinity, most: 0, fakeForMillion: false, seq: 0 };
  let s = null;
  const watch = () => {
    const p0 = s.players[0];
    track.lowest = Math.min(track.lowest, p0.money);
    track.most = Math.max(track.most, piecesOf(s, p0.id).length);
    for (const e of s.events) {
      if (e.seq <= track.seq) continue;
      track.seq = e.seq;
      if (e.kind === "piece" && e.why === "trade" && e.by === p0.id && e.from === p0.id) {
        const gave = s.pieces.find((pc) => pc.id === e.pieceId);
        const got = s.pieces.find((pc) => pc.name === e.swapName);
        if (gave?.value === FAKE && got?.value === 1_000_000) track.fakeForMillion = true;
      }
    }
    // Close to the end: from here, leaving still counts.
    const late = bankPieces(s).length <= LATE;
    if (account && late !== track.late) {
      track.late = late;
      keepLive({ userId: account.id, opponents: table, late });
    }
  };

  s = createGame({
    names, agents, seed,
    hooks: {
      onLog: () => {
        watch();
        const on = caughtUp();
        if (!s.over) keep.moved(s, guide.state(), on);
        if (!on) return;
        ui.setView(viewFor(s, "p0"));
        ui.drawLog(s.log);
        if (!ui.awaiting && !s.over) ui.showWaiting(playingLine(s, "p0"));
      },
      // A chapter of the evening: the game waits until it has been said.
      onStory: (e) => (live ? ui.tell(e) : null),
      // And each go waits for anything done to you to be read first.
      beforeTurn: () => (live ? ui.beforeTurn() : null),
    },
  });

  // Leaving: early, it is as if it never happened; close to the end, it
  // still goes on your record, as a loss against everybody at the table.
  const lateNow = () => account && s && !s.over && bankPieces(s).length <= LATE;
  Object.defineProperty(ui, "leaveNote", {
    configurable: true,
    get: () => (lateNow()
      ? "This game is nearly over, so it will still be recorded on your profile, as a loss against everybody at the table."
      : account ? "This game won't be recorded. The next one starts from scratch."
        : "This game won't go on the board. The next one starts from scratch."),
  });
  ui.onLeave = async () => {
    keep.stop();
    if (lateNow()) {
      keepLive(null);
      const { stats: next } = countGame(stats, { abandoned: true, opponents: table.map((id) => ({ id })) });
      await saveProfile({ stats: next });
    } else {
      keepLive(null);
    }
    clearSession();
    location.href = "index.html";
  };

  // Before the pack is opened: anybody new to the table, introduced.
  for (const id of introduce) {
    const g = byId.get(id);
    // With the first of them, once: that they differ, and where to note how.
    const lines = stats.flags.styleTold ? g.why : [...g.why, ...STYLE];
    stats.flags.styleTold = true;
    sound.knockKnock();
    await guide.announce(lines, { guest: g });
    stats.introduced.push(id);
  }
  if (introduce.length && account) saveProfile({ stats });

  // A word about a review, once.
  if (account && !before && !stats.flags.top10Asked && (await (top ?? topTen(nameKey(account.username)))).in) {
    stats.flags.top10Asked = true;
    saveProfile({ stats });
    await guide.announce(REVIEW.top10, { action: { label: "Write a review", run: () => openReview() } });
  } else if (account && !before && !stats.flags.top10Asked && !stats.flags.wins25Asked && stats.wins >= 25) {
    stats.flags.wins25Asked = true;
    saveProfile({ stats });
    await guide.announce(REVIEW.wins25, { action: { label: "Write a review", run: () => openReview() } });
  }

  // The moment it is over, before any of it is shown: how it ended, kept.
  let result = null;
  let note = null;
  const finish = () => {
    const game = gameOf(s, table, track);
    if (account) ({ stats } = countGame(stats, game));
    result = {
      game, stats: account ? stats : null, players: names.length, end: Date.now(),
      view: viewFor(s, "p0"), log: s.log, scores: s.scores, winners: s.winners,
    };
    note = keep.over(result);
  };

  // A first game opens with Napoleon saying what the evening is about.
  if (before) guide.restore(before.said);
  else await guide.intro();
  try {
    await play(s, () => viewFor(s, "p0"), () => live, finish);
  } catch (e) {
    // Still on the way back to where it was, whatever went wrong is the kept
    // game's doing (another version of the rules, most likely): a new one is dealt.
    if (live && !(e instanceof CannotResume)) throw e;
    console.error(e);
    keep.stop();
    return runSolo();
  }
  keepLive(null);
  // Played to the end: the next game is not a first one.
  // (and "Play again" starts from this same session).
  if (session.learn) {
    guide.learned();
    session.learn = false;
    saveSession(session);
  }

  await settle(result, note, account);
}

/** What a finished game was, for the record. */
function gameOf(s, table, track) {
  const mine = s.scores.find((sc) => sc.id === "p0");
  return {
    score: mine.total,
    won: mine.total === Math.max(...s.scores.map((sc) => sc.total)),
    lowest: track.lowest,
    mostPieces: track.most,
    fakeForMillion: track.fakeForMillion,
    opponents: table.map((id, i) => ({ id, score: s.scores.find((sc) => sc.id === `p${i + 1}`)?.total ?? 0 })),
  };
}

/**
 * A finished game, saved, and your place shown. `note` keeps what has been
 * done so far (resume.js), so a page that goes away half way through this
 * comes back and does the rest, and nothing twice.
 */
async function settle(result, note, account) {
  const { game, stats, players } = result;
  // Only you go on the board, never the generals. The tests play with `test`
  // set, so they never write to the real one.
  let when = result.when ?? null;
  if (account) {
    if (!result.recorded) {
      await saveProfile({ stats });
      note({ recorded: true });
    }
    if (!session.test && !when) {
      try {
        // Sent once already, and never heard back: look before sending it again.
        if (result.sent) when = await savedAt(SOLO, account.username, game.score, result.end);
        if (!when) {
          note({ sent: true });
          when = await saveScores(SOLO, [{ name: account.username.slice(0, 14), total: game.score }], { userId: account.id, players });
        }
        note({ when });
      } catch (e) {
        console.error(e);
      }
    }
  } else {
    // A guest's result waits here in case they sign up straight away.
    try { localStorage.setItem("dani_pending_result", JSON.stringify({ game, players, at: result.end })); } catch { /* private window */ }
  }
  showYourPlace({ score: game.score, at: when, account });
}

/** The end of a game on your own: the board against the computer, where a guest is shown but not kept. */
function showYourPlace({ score, at, account }) {
  const you = {
    name: account?.username ?? "Guest", score, at,
    icon: iconFor(account?.icon),
  };
  endWith({
    guest: !account,
    short: (host) => fillShort(host, { ...you, guest: !account }),
    full: (host) => fillBoard(host, SOLO, { fresh: at, guest: account ? null : you, mine: { name: you.name, score, at } }),
  });
}

/**
 * Whose go it is, under the table. Nobody's, during the opening: the pack is
 * being opened, or a lot is up and everybody is bidding -- and the first seat
 * is only sitting there waiting for the first round. Nor yours, `me`: the
 * dot beside you says so, and the question is on its way.
 */
function playingLine(s, me) {
  const p = s.players[s.turnIndex];
  return s.phase === "opening" || p.id === me ? "" : `${p.name} is playing…`;
}

/** Shared end-to-end loop for solo and host. */
async function play(s, myView, live = () => true, over = null) {
  if (live()) ui.setView(myView());
  keepAwake();
  await runOpening(s);
  while (!s.over) await takeTurn(s);
  if (!live()) throw new CannotResume("it ended before it got there");
  letSleep();
  over?.();
  ui.setView(myView());
  ui.drawLog(s.log);
  ui.showScores(s.scores, s.winners);
}

/* ---------------- host ---------------- */

async function runHost() {
  const seats = await listSeats(session.roomId);
  if (seats.length < 3) {
    ui.showWaiting("Not enough players left to start. Go back and try again.");
    return;
  }

  const myIndex = seats.findIndex((x) => x.id === session.playerId);
  const seed = Math.floor(Math.random() * 1e9);

  // What the host is waiting on from a guest, and what to publish.
  const link = { pending: null, publish: null, over: false };
  const replies = answers({ read: () => readAnswer(session.roomId) });

  // There is no server: this tab is the game. So the host's way out is also
  // everybody's, and it says so rather than quietly ending their evening.
  wireLeave({
    note: "You are running this game. Leaving it ends the evening for everybody at the table.",
    before: async () => {
      link.over = true;                    // the browser needn't ask as well
      await setRoomStatus(session.roomId, "finished");
      await leaveRoom(session.playerId);
    },
  });

  const remoteAgent = (enginePlayerId) => {
    const ask = async (type, req) => {
      const nonce = crypto.randomUUID();
      link.pending = { playerId: enginePlayerId, type, req, nonce };
      const answer = replies.ask(nonce);
      link.publish();
      const value = await answer;
      link.pending = null;
      schedulePublish();
      return value;
    };
    return {
      bid: (req) => ask("bid", req),
      chooseCard: (req) => ask("card", req),
      chooseOption: (req) => ask("option", req),
      placeLock: (req) => ask("lock", req),
    };
  };

  // There is no server, so this tab IS the game. Closing it ends everybody's
  // evening, and the browser's own warning is the only thing that can say so.
  globalThis.addEventListener?.("beforeunload", (e) => {
    if (link.over) return;
    e.preventDefault();
    e.returnValue = "";
  });

  const agents = seats.map((_, i) => (i === myIndex ? humanAgent() : remoteAgent(`p${i}`)));
  const myEngineId = `p${myIndex}`;

  const s = createGame({
    names: seats.map((x) => x.name),
    agents,
    seed,
    hooks: {
      onLog: () => { draw(); schedulePublish(); },
      // Published first, so every phone says it at about the same moment the
      // host does; the game waits for the host's own telling to finish.
      onStory: (e) => { link.publish(); return ui.tell(e); },
    },
  });

  // Seat n in the lobby is player pn in the engine, so guests can find themselves.
  const seatMap = Object.fromEntries(seats.map((x, i) => [x.id, `p${i}`]));

  function draw() {
    ui.setView(viewFor(s, myEngineId));
    ui.drawLog(s.log);
    if (!ui.awaiting && !s.over) ui.showWaiting(playingLine(s, myEngineId));
  }

  let seq = 0;
  function snapshot() {
    const views = {};
    for (const p of s.players) views[p.id] = viewFor(s, p.id);
    return {
      seq: ++seq,                          // which board is the newer of two
      seatMap,
      views,
      log: s.log,
      pending: link.pending,
      over: s.over,
      scores: s.scores ?? null,
      winners: s.winners ?? null,
      // Set once the host has written the scores, so guests know to look.
      boardAt: link.boardAt ?? null,
      // How long everybody gets to bid. The host's setting, so the whole
      // table plays to one countdown rather than each to their own.
      bidSeconds: pace.bidSeconds(),
    };
  }

  // Publishing on every single log line would hammer the database, so most
  // changes wait a moment for company; a question goes straight out.
  const board = publisher({ send: (state) => publishState(session.roomId, state), snapshot });
  function schedulePublish() { board.soon(); }
  link.publish = board.now;

  // Listen for guests' answers, and look for any that were missed: whenever
  // this phone wakes or comes back online, as well as every few seconds.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") replies.look();
  });
  globalThis.addEventListener?.("online", replies.look);
  await watchRoom(session.roomId, (what, row) => { if (what === "room") replies.hear(row?.answer); });

  await play(s, () => viewFor(s, myEngineId));
  link.over = true;                      // the tab may be closed freely now

  // The host writes the game onto the room's leaderboard, once, for everybody.
  let when = null;
  try { when = await saveScores(session.code, s.scores); } catch (e) { console.error(e); }
  link.boardAt = when ?? "none";
  link.publish();
  try { await setRoomStatus(session.roomId, "finished"); } catch { /* not important */ }
  showRoomEnd(s.scores, s.players[myIndex].name, when);
}

/* ---------------- guest ---------------- */

async function runGuest() {
  keepSeat(session);           // so a browser closed by mistake is not a seat lost
  // The host's engine still has a seat for you and will wait at it, which is
  // worth knowing before you go rather than after.
  wireLeave({
    note: "The game carries on without you, and the table will be left waiting"
        + " whenever your go comes round. You can't take this seat back.",
    before: () => leaveRoom(session.playerId),
  });

  let myEngineId = null;
  let answered = null;          // nonce we have already replied to
  let newest = 0;               // the latest board seen
  let ended = false;

  const apply = async (row) => {
    const st = row?.state;
    if (!st || !st.views) return;
    // Told and looked for, a board can turn up after a newer one. Going back
    // to it would ask an old question over the top of the one being asked now.
    if (st.seq < newest) return;
    newest = st.seq ?? 0;

    if (!myEngineId) myEngineId = st.seatMap?.[session.playerId] ?? null;
    if (!myEngineId) return;

    // The host decides the bidding countdown for everybody.
    ui.bidSeconds = Number(st.bidSeconds) || null;

    const view = st.views[myEngineId];
    if (view) ui.setView(view);
    ui.drawLog(st.log);

    if (st.over && !ended) {
      ended = true;
      forgetSeat();
      letSleep();
      ui.showScores(st.scores ?? [], st.winners ?? []);
      waitForBoard(st.scores, view?.you?.name);
      return;
    }

    const p = st.pending;
    if (!p || p.playerId !== myEngineId || p.nonce === answered) {
      if (!ui.awaiting && !st.over) {
        // Nobody's go during the opening, and the table says so rather than
        // naming whoever happens to be sitting in the first seat.
        ui.showWaiting(view?.activeName && view.activeId !== myEngineId ? `${view.activeName} is playing…` : "");
      }
      return;
    }

    // Our turn to answer something.
    answered = p.nonce;
    ui.awaiting = true;
    let value = null;
    try {
      if (p.type === "bid") value = await ui.askBid(p.req);
      else if (p.type === "card") value = await ui.askCard(p.req);
      else if (p.type === "option") value = await ui.askOption(p.req);
      else if (p.type === "lock") value = await ui.askLock(p.req);
    } finally {
      ui.awaiting = false;
    }

    // If the answer doesn't get through, forget that we answered, so the next
    // look at the board asks again rather than leaving the table waiting on a
    // reply that never left the phone.
    try {
      await sendAnswer(session.roomId, { nonce: p.nonce, value });
      // The next question can be here before word that this answer arrived.
      if (!ui.awaiting) ui.showWaiting("Sent. Waiting for the table…");
    } catch (e) {
      if (answered !== p.nonce) return;    // it got there after all, and we are on to the next
      answered = null;
      ui.showWaiting("That didn't send. Trying again…");
      refresh();
    }
  };

  /**
   * Look at the board directly rather than waiting to be told about it.
   *
   * Realtime only pushes changes as they happen, so anything that happened
   * while the phone was asleep or off the network is simply missed -- and if
   * what was missed was your turn, the game stops: the host published the
   * question once and is waiting for an answer that will never come. So we
   * also look whenever the phone wakes up, comes back online, or every so
   * often while the screen is on.
   */
  // The host writes the scores just after the game ends. Look until they say
  // they have, or give up after a while and show whatever is there.
  const waitForBoard = async (scores, me) => {
    for (let i = 0; i < 8; i++) {
      try {
        const row = await getRoom(session.roomId);
        if (row?.state?.boardAt) {
          return showRoomEnd(scores, me, row.state.boardAt === "none" ? null : row.state.boardAt);
        }
      } catch { /* offline for a moment */ }
      await new Promise((r) => setTimeout(r, 1500));
    }
    showRoomEnd(scores, me, null);
  };

  let looking = false;
  let heard = Date.now();       // when the board last reached us, either way
  const refresh = async () => {
    if (looking || ended) return;
    looking = true;
    try {
      const row = await getRoom(session.roomId);
      heard = Date.now();
      // Not waited for: this may be our turn, and a look must still be able to
      // happen while we think about it.
      apply(row).catch(console.error);
    }
    catch { /* offline; the next look will do */ }
    finally { looking = false; }
  };

  const wake = () => { if (document.visibilityState === "visible") refresh(); };
  document.addEventListener("visibilitychange", wake);
  globalThis.addEventListener?.("online", refresh);
  globalThis.addEventListener?.("focus", wake);
  // A busy table is heard from all the time; one gone quiet may be waiting on
  // us, with the news of it lost on the way.
  setInterval(() => { if (Date.now() - heard > 5000) wake(); }, 2500);

  keepAwake();
  ui.showWaiting("Waiting for the game to start…");
  await watchRoom(session.roomId, (what, row) => {
    if (what !== "room") return;
    heard = Date.now();
    apply(row);
  });
  await refresh();
}

/* ---------------- go ---------------- */

(async () => {
  try {
    if (session.mode === "solo") await runSolo();
    else if (session.isHost) await runHost();
    else await runGuest();
  } catch (e) {
    console.error(e);
    ui.showWaiting(e.message ?? "Something went wrong. Go back and start again.");
  }
})();
