/** Who am I and which room am I in. Survives the hop to game.html. */

const KEY = "danis_game_session";

export function saveSession(data) {
  sessionStorage.setItem(KEY, JSON.stringify(data));
}

export function loadSession() {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearSession() {
  sessionStorage.removeItem(KEY);
  forgetSeat();
}

/**
 * A guest's seat at a friends' game that is going on, kept on the device
 * itself: the session above goes when the browser is closed, and this is
 * the way back to the table afterwards. Forgotten when they leave or the game
 * ends. Not for the host, whose phone runs the game: closed, it is over.
 */
const SEAT = "danis_game_seat";
const SEAT_LASTS = 3 * 3600_000;

export function keepSeat(session) {
  try { localStorage.setItem(SEAT, JSON.stringify({ session, at: Date.now() })); } catch { /* private window */ }
}

export function keptSeat() {
  try {
    const kept = JSON.parse(localStorage.getItem(SEAT) ?? "null");
    return kept?.session?.roomId && Date.now() - kept.at < SEAT_LASTS ? kept.session : null;
  } catch {
    return null;
  }
}

export function forgetSeat() {
  try { localStorage.removeItem(SEAT); } catch { /* private window */ }
}
