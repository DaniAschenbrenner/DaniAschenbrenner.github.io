/**
 * The table stopped, on every phone at a friends' game: somebody has paused
 * it, somebody has left and the host is choosing what happens, or the host has
 * gone and it is over.
 *
 * What to show comes from the host with the board (game.js), so everybody sees
 * the same thing. While it is up the table is held (table.js, holdTable): the
 * bidding clock stops, and starts again full.
 */

const $ = (id) => document.getElementById(id);

const CHOICES = [
  ["out", "Play on without them"],
  ["bot", "The computer plays for them"],
  ["skip", "Skip their turns"],
];

/**
 * `ui` is the table. Returns `show(what)`; null takes it away. `what`:
 *   { kind: "paused", name, mine, play }       `play`, if this player may start it again
 *   { kind: "choosing", name, lost, pick }     `pick(how)`, for the host alone: "out", "bot", "skip" or "wait"
 *   { kind: "ended", line, home }
 */
export function stoppedScreen(ui) {
  let release = null;
  let shown = "";
  return function show(what) {
    const box = $("stopped");
    if (!box) return;
    // Drawn again only when something about it has changed, so a button is
    // never swapped from under a finger.
    const key = what ? JSON.stringify([what.kind, what.name, what.lost, what.mine, what.line, Boolean(what.play), Boolean(what.pick)]) : "";
    if (key === shown) return;
    shown = key;
    if (!what) {
      box.classList.add("hidden");
      release?.();
      release = null;
      return;
    }
    release ??= ui.holdTable();
    const say = (title, line) => { $("stopped-title").textContent = title; $("stopped-line").textContent = line; };
    const buttons = $("stopped-buttons");
    buttons.innerHTML = "";
    const add = (text, run, quiet = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = quiet ? "link-back" : "btn";
      b.textContent = text;
      b.addEventListener("click", () => {
        for (const x of buttons.querySelectorAll("button")) x.disabled = true;
        // Didn't get through: let them try again.
        Promise.resolve(run()).catch((e) => {
          console.error(e);
          for (const x of buttons.querySelectorAll("button")) x.disabled = false;
        });
      });
      buttons.append(b);
    };
    if (what.kind === "paused") {
      say("Paused", what.mine ? "You paused the game." : `${what.name} paused the game.`
        + (what.play ? "" : ` ${what.name} or the host can start it again.`));
      if (what.play) add("Play", what.play);
    } else if (what.kind === "choosing") {
      say(what.lost ? `${what.name} has lost connection` : `${what.name} has left`,
        what.pick ? "How should the game go on?" : "The host is choosing how the game goes on.");
      if (what.pick) {
        for (const [how, text] of CHOICES) add(text, () => what.pick(how));
        if (what.lost) add("Keep waiting", () => what.pick("wait"), true);
      }
    } else {
      say("The game is over", what.line);
      add("Home", what.home);
    }
    $("stopped-leave").classList.toggle("hidden", what.kind === "ended");
    box.classList.remove("hidden");
    box.focus({ preventScroll: true });
  };
}
