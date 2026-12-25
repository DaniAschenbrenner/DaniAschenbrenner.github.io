/** Rooms and seats: everything that touches the database. */

import { getSupabase } from "./supabaseClient.js?v=6e16a2a";
import { T_ROOMS, T_PLAYERS } from "./config.js?v=6e16a2a";

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 5;

/* ---------------- rooms ---------------- */

/** Thrown when the pack code is wrong or switched off, so the lobby can forget it. */
export class BadPackCode extends Error {}

/**
 * Starting a room needs a pack code from Dani (it comes with the cards).
 * The database checks it and picks the room code (supabase/pack-codes.sql);
 * phones are not allowed to make rooms any other way.
 */
export async function createRoom(packCode) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_create_room", { p_pack_code: packCode ?? "" });
  if (!error && data?.id) return data;
  if (error && /too many tries/i.test(error.message)) {
    throw new Error("Too many tries. Please wait a few minutes.");
  }
  if (error && /table is full/i.test(error.message)) {
    // Dani hears about it (supabase/functions/tables-full). Nobody waits for that.
    sb.functions.invoke("tables-full", { body: {} }).catch(() => {});
    throw new Error("Every table is full right now. Please come back soon.");
  }
  // No room and no error is a wrong code (so the database can keep count of
  // them); before that it was an error that said "pack code".
  if (!error || /pack code/i.test(error.message)) {
    throw new BadPackCode("That pack code isn't right. Check the card that came with your pack.");
  }
  if (error?.code === "PGRST202") {   // the function isn't there: supabase/pack-codes.sql not run yet
    throw new Error("Rooms can't be made yet: the pack code setup hasn't been run. See SETUP-PACK-CODES-THEO.md.");
  }
  throw new Error(error?.message ?? "Could not make a room. Please try again.");
}

export async function findRoom(code) {
  const sb = await getSupabase();
  const { data, error } = await sb
    .from(T_ROOMS)
    .select("*")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("No room with that code.");
  return data;
}

export async function getRoom(roomId) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(T_ROOMS).select("*").eq("id", roomId).single();
  if (error) throw new Error(error.message);
  return data;
}

export async function setRoomStatus(roomId, status) {
  const sb = await getSupabase();
  const { error } = await sb.from(T_ROOMS).update({ status }).eq("id", roomId);
  if (error) throw new Error(error.message);
}

/**
 * The same room, ready for another game: back to the lobby with the board
 * wiped, keeping its code -- which is what its leaderboard is kept under.
 */
export async function reopenRoom(roomId) {
  const sb = await getSupabase();
  const { error } = await sb.from(T_ROOMS)
    .update({ status: "lobby", state: {}, answer: null }).eq("id", roomId);
  if (error) throw new Error(error.message);
}

/** Given up on after a while, so something lost on the way can be sent again. */
const patiently = (q) => (globalThis.AbortSignal?.timeout ? q.abortSignal(AbortSignal.timeout(8000)) : q);

/** Host only: publish the board. Touches `state` alone so answers aren't clobbered. */
export async function publishState(roomId, state) {
  const sb = await getSupabase();
  const { error } = await patiently(sb.from(T_ROOMS).update({ state }).eq("id", roomId));
  if (error) throw new Error(error.message);
}

/** A player's reply to whatever they were asked. Touches `answer` alone. */
export async function sendAnswer(roomId, answer) {
  const sb = await getSupabase();
  const { error } = await patiently(sb.from(T_ROOMS).update({ answer }).eq("id", roomId));
  if (error) throw new Error(error.message);
}

/** Host only: the last answer anybody sent, without the board. */
export async function readAnswer(roomId) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(T_ROOMS).select("answer").eq("id", roomId).single();
  if (error) throw new Error(error.message);
  return data?.answer ?? null;
}

/* ---------------- seats ---------------- */

/** The lowest seat nobody is in: somebody may have left one in the middle. */
function freeSeat(seated) {
  let n = 0;
  while (seated.some((p) => p.seat === n)) n++;
  return n;
}

/**
 * A computer player's seat. It is a row like anybody's, always ready, and told
 * apart by `connected`: no phone is behind it, and nothing else uses that.
 */
export const isComputer = (seat) => seat.connected === false;

/** Host only: a computer player sits down, under the first of `names` not taken. */
export async function addComputer(roomId, names) {
  const seated = await listSeats(roomId);
  if (seated.length >= MAX_PLAYERS) throw new Error("The table is full.");
  const name = names.find((n) => !seated.some((p) => p.name.toLowerCase() === n.toLowerCase()));
  if (!name) throw new Error("No more computer players can sit down.");
  const sb = await getSupabase();
  const { error } = await sb.from(T_PLAYERS)
    .insert({ room_id: roomId, name, is_host: false, seat: freeSeat(seated), ready: true, connected: false });
  if (error) throw new Error(error.message);
}

export async function joinRoom(room, name, isHost) {
  const sb = await getSupabase();
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Please put in a name.");

  const { data: seated, error: readErr } = await sb
    .from(T_PLAYERS).select("*").eq("room_id", room.id).order("joined_at");
  if (readErr) throw new Error(readErr.message);

  if (room.status === "playing") throw new Error("That game has already started.");
  if (seated.length >= MAX_PLAYERS) throw new Error("That lobby is full.");
  if (seated.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error("Somebody at that table is already using that name.");
  }

  const { data, error } = await sb
    .from(T_PLAYERS)
    .insert({ room_id: room.id, name: trimmed, is_host: isHost, seat: freeSeat(seated), ready: false })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function listSeats(roomId) {
  const sb = await getSupabase();
  const { data, error } = await sb
    .from(T_PLAYERS).select("*").eq("room_id", roomId).order("seat");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function setReady(playerId, ready) {
  const sb = await getSupabase();
  const { error } = await sb.from(T_PLAYERS).update({ ready }).eq("id", playerId);
  if (error) throw new Error(error.message);
}

export async function setConnected(playerId, connected) {
  const sb = await getSupabase();
  await sb.from(T_PLAYERS).update({ connected }).eq("id", playerId);
}

export async function leaveRoom(playerId) {
  const sb = await getSupabase();
  await sb.from(T_PLAYERS).delete().eq("id", playerId);
}

/* ---------------- live updates ---------------- */

/**
 * Who has this table open right now. The live connection notices by itself
 * when a phone goes: nothing is sent while everybody stays. `onChange` gets the
 * seats' ids, whenever they change.
 */
export async function watchHere(roomId, playerId, onChange = () => {}) {
  const sb = await getSupabase();
  const channel = sb.channel(`dani-here:${roomId}`, { config: { presence: { key: playerId } } });
  channel
    .on("presence", { event: "sync" }, () => onChange(new Set(Object.keys(channel.presenceState()))))
    .subscribe((status) => { if (status === "SUBSCRIBED") channel.track({}); });   // again after every dropped line
  return () => sb.removeChannel(channel);
}

/** Fires `onChange` whenever this room's row or any of its seats change. */
export async function watchRoom(roomId, onChange) {
  const sb = await getSupabase();
  const channel = sb
    .channel(`dani:${roomId}`)
    .on("postgres_changes",
        { event: "*", schema: "public", table: T_ROOMS, filter: `id=eq.${roomId}` },
        (payload) => onChange("room", payload.new))
    .on("postgres_changes",
        { event: "*", schema: "public", table: T_PLAYERS, filter: `room_id=eq.${roomId}` },
        () => onChange("players"))
    .subscribe();
  return () => sb.removeChannel(channel);
}
