/** Rooms and seats: everything that touches the database. */

import { getSupabase } from "./supabaseClient.js";
import { T_ROOMS, T_PLAYERS } from "./config.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I to mistype

function newCode() {
  let out = "";
  const r = crypto.getRandomValues(new Uint8Array(4));
  for (const n of r) out += ALPHABET[n % ALPHABET.length];
  return out;
}

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 5;

/* ---------------- rooms ---------------- */

export async function createRoom() {
  const sb = await getSupabase();
  // Codes are short, so retry on the rare clash.
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = newCode();
    const { data, error } = await sb
      .from(T_ROOMS)
      .insert({ code, status: "lobby", state: {} })
      .select()
      .single();
    if (!error) return data;
    if (error.code !== "23505") throw new Error(error.message);   // 23505 = code taken
  }
  throw new Error("Could not make a room code. Please try again.");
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

/** Host only: publish the board. Touches `state` alone so answers aren't clobbered. */
export async function publishState(roomId, state) {
  const sb = await getSupabase();
  const { error } = await sb.from(T_ROOMS).update({ state }).eq("id", roomId);
  if (error) throw new Error(error.message);
}

/** A player's reply to whatever they were asked. Touches `answer` alone. */
export async function sendAnswer(roomId, answer) {
  const sb = await getSupabase();
  const { error } = await sb.from(T_ROOMS).update({ answer }).eq("id", roomId);
  if (error) throw new Error(error.message);
}

/* ---------------- seats ---------------- */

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
    .insert({ room_id: room.id, name: trimmed, is_host: isHost, seat: seated.length, ready: false })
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
