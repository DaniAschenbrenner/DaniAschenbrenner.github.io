/**
 * Accounts: a username everybody sees, an email and a password only its
 * owner knows. Kept by Supabase Auth (see supabase/accounts.sql); signing in
 * by username goes through the `login` Edge Function, so nobody's email can
 * be looked up from their username.
 *
 * A device that has signed in once stays signed in (Supabase keeps the
 * session in this browser), and the username and record are kept here too,
 * so the front page knows who you are without waiting on the network.
 *
 * Nothing in here ever stops a game: if the database can't be reached, you
 * play, and the record catches up next time.
 */

import { getSupabase } from "./supabaseClient.js?v=6e16a2a";
import { isSupabaseConfigured, SUPABASE_URL } from "./config.js?v=6e16a2a";

const ME_KEY = "dani_me";

/** Something went wrong that the player should be told about, in their words. */
export class AccountError extends Error {
  /** `about`: "name" when it is the username that has to be chosen again. */
  constructor(message, about = "") { super(message); this.about = about; }
}

/** Supabase's own record of the session, in this browser's storage. */
const sessionKey = () => {
  try { return `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`; } catch { return ""; }
};

/**
 * Who is signed in on this device, at once and without the network:
 * `{ id, username, icon, stats }`, or null.
 */
export function me() {
  try {
    if (!localStorage.getItem(sessionKey())) return null;
    const got = JSON.parse(localStorage.getItem(ME_KEY) ?? "null");
    return got?.id && got?.username ? got : null;
  } catch {
    return null;
  }
}

function remember(profile) {
  const row = {
    id: profile.user_id ?? profile.id,
    username: profile.username,
    icon: profile.icon ?? null,
    stats: profile.stats ?? {},
    pack: profile.pack_code ?? profile.pack ?? null,     // their pack code, once it has worked
    joined: profile.created_at ?? profile.joined ?? null,
  };
  try { localStorage.setItem(ME_KEY, JSON.stringify(row)); } catch { /* private window */ }
  return row;
}

/** Keep the local copy up to date after a change made here. */
export function rememberLocally(changes) {
  const cur = me();
  if (!cur) return null;
  return remember({ ...cur, ...changes });
}

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s ?? "").trim());

const clean = (name) => String(name ?? "").trim().replace(/\s+/g, " ");

/** What makes two names one name: the database's dani_name_key, step for step. */
export const nameKey = (name) => clean(name).toLowerCase()
  .replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/œ/g, "oe")
  .replace(/[øłđðıþ]/g, (c) => "olddip"["øłđðıþ".indexOf(c)])
  .normalize("NFD").replace(/[^a-z0-9]/g, "");

/**
 * Whether `name`, at a friend's table, is some other player's username. Only
 * the page asks this, so it is manners rather than a lock; and with no answer
 * from the network, nobody is kept from their game.
 */
export async function someoneElses(name) {
  const cur = me();
  if (cur && nameKey(cur.username) === nameKey(name)) return false;
  try { return !(await usernameFree(name)); } catch { return false; }
}

/** Whether nobody plays under `name`. */
export async function usernameFree(name) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_username_free", { p_name: clean(name) });
  if (error) throw new AccountError("Couldn't reach the game just now. Please try again.");
  return Boolean(data);
}

/** What to say about a username that can't be had (dani_name_problem). */
const NAME_SAID = {
  bad: "Use up to 14 letters, with numbers, spaces, - and \u2019 if you like.",
  reserved: "That name is kept for the game. Please choose another.",
  taken: "That username is taken. Please choose another.",
};

/** Throws, with the reason said kindly, if `name` can't be a new username. */
export async function checkNewName(name) {
  const problem = await nameProblem(clean(name));
  if (!problem) return;
  let said = NAME_SAID[problem] ?? NAME_SAID.bad;
  if (problem === "taken") {
    const free = await freeNamesLike(clean(name)).catch(() => []);
    if (free.length) said = `That username is taken. ${free.join(" or ")} is free.`;
  }
  throw new AccountError(said, "name");
}

async function nameProblem(name) {
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_name_problem", { p_name: name });
  if (error) throw new AccountError("Couldn't reach the game just now. Please try again.");
  return data ?? null;
}

/** Up to two free names close to a taken one: the same with a number after it. */
async function freeNamesLike(name) {
  const stem = name.slice(0, 11).trim();
  const tries = [2, 7, 10 + Math.floor(Math.random() * 90), 100 + Math.floor(Math.random() * 900)].map((n) => `${stem}${n}`);
  const problems = await Promise.all(tries.map(nameProblem));
  return tries.filter((_, i) => !problems[i]).slice(0, 2);
}

/**
 * An account was made on this page but its username was not: the name was
 * taken in the moment between, or the network went. The next try only has
 * to finish it.
 */
let halfway = false;
export const signUpHalfway = () => halfway;

/** A new account. Resolves with the profile, signed in. */
export async function signUp({ username, email, password }) {
  const mail = String(email ?? "").trim();
  if (!isEmail(mail)) throw new AccountError("Please put in your email.");
  if (String(password ?? "").length < 8) throw new AccountError("A password needs at least 8 characters.");
  await checkNewName(username);
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signUp({ email: mail, password });
  if (error) {
    if (!/registered|exists/i.test(error.message)) throw new AccountError(error.message);
    // Made before, perhaps on a try that never got as far as a username. The
    // right password shows it is theirs, and then it is finished, or as it was.
    try {
      await openSession(mail, password);
    } catch {
      throw new AccountError("There is already an account with that email. Tap \u201cAlready signed up?\u201d to sign in.");
    }
    const had = await fetchProfile();
    if (had) return had;
  } else if (!data.session) {
    throw new AccountError("Check your inbox to confirm your email, then come back and sign in.");
  }
  halfway = true;
  return finishSignUp(username);
}

/** Put the username on an account that has none yet. */
export async function finishSignUp(username) {
  await checkNewName(username);
  const sb = await getSupabase();
  const { data, error } = await sb.rpc("dani_create_profile", { p_name: clean(username) });
  if (error) {
    const why = /username (taken|reserved|bad)/i.exec(error.message)?.[1]?.toLowerCase();
    if (why) throw new AccountError(NAME_SAID[why], "name");
    throw new AccountError("Couldn't finish making your account. Please try again.");
  }
  halfway = false;
  return remember(data);
}

/** A session from the `login` function: a username or an email, and a password. */
async function openSession(who, password) {
  const sb = await getSupabase();
  const { data, error } = await sb.functions.invoke("login", { body: { username: clean(who), password } });
  if (error) {
    let said = "";
    try { said = (await error.context?.json?.())?.error ?? ""; } catch { /* not JSON */ }
    if (/no such username/i.test(said)) throw new AccountError("There's no player with that username.");
    if (/wrong email/i.test(said)) throw new AccountError("That email or password isn't right.");
    if (/wrong password/i.test(said)) throw new AccountError("That password isn't right.");
    if (/too many/i.test(said)) throw new AccountError("Too many tries. Please wait a quarter of an hour.");
    throw new AccountError("Couldn't sign in just now. Please try again.");
  }
  const { error: sessionError } = await sb.auth.setSession({
    access_token: data.access_token, refresh_token: data.refresh_token,
  });
  if (sessionError) throw new AccountError("Couldn't sign in just now. Please try again.");
}

/** Sign in with a username or an email, and a password. Resolves with the profile. */
export async function logIn(who, password) {
  await openSession(who, password);
  const profile = await fetchProfile();
  if (!profile) {
    // An account whose sign-up never got as far as a username.
    halfway = true;
    throw new AccountError("One last thing: choose a username.", "name");
  }
  return profile;
}

/** "Forgot your password?": a link by email, if there is such a player. */
export async function sendReset(who) {
  if (!clean(who)) throw new AccountError("Please put in your username or email.");
  const sb = await getSupabase();
  const { error } = await sb.functions.invoke("reset", { body: { username: clean(who) } });
  if (error?.context?.status === 429) throw new AccountError("Too many tries. Please wait an hour.");
  if (error) throw new AccountError("Couldn't send that just now. Please try again.");
}

/** Back from the link in that email: true if it opened, false if it was too old. */
export async function openReset() {
  const sb = await getSupabase();                    // reads the link's address itself
  const { data } = await sb.auth.getSession();
  return Boolean(data?.session);
}

/** A new password, from that link. Resolves with the profile, signed in. */
export async function newPassword(password) {
  if (String(password ?? "").length < 8) throw new AccountError("A password needs at least 8 characters.");
  const sb = await getSupabase();
  const { error } = await sb.auth.updateUser({ password });
  if (error) {
    throw new AccountError(/different from the old/i.test(error.message)
      ? "That is your old password. Please choose a new one."
      : "Couldn't change it. Please ask for a new link.");
  }
  return fetchProfile();
}

/** The account, its record, its scores and its reviews: gone for good. */
export async function deleteAccount() {
  const sb = await getSupabase();
  const { error } = await sb.rpc("dani_delete_account");
  if (error) throw new AccountError("Couldn't delete it just now. Please try again.");
  await logOut();
}

export async function logOut() {
  try { localStorage.removeItem(ME_KEY); } catch { /* private window */ }
  halfway = false;
  try { await (await getSupabase()).auth.signOut({ scope: "local" }); } catch { /* signed out here anyway */ }
}

/** The signed-in player's profile from the database (and kept here), or null. */
export async function fetchProfile() {
  if (!isSupabaseConfigured()) return null;
  const sb = await getSupabase();
  const { data: auth } = await sb.auth.getUser();
  const id = auth?.user?.id;
  if (!id) return null;
  const { data, error } = await sb.from("dani_profiles").select("*").eq("user_id", id).maybeSingle();
  if (error || !data) return null;
  return remember(data);
}

/** Write the record (and the icon) back. Kept here at once; the database when it can. */
export async function saveProfile({ stats, icon } = {}) {
  const cur = me();
  if (!cur) return;
  const changes = {};
  if (stats) changes.stats = stats;
  if (icon !== undefined) changes.icon = icon;
  remember({ ...cur, ...changes });
  try {
    const sb = await getSupabase();
    const { error } = await sb.from("dani_profiles").update(changes).eq("user_id", cur.id);
    if (error) console.error(error);
  } catch (e) {
    console.error(e);
  }
}

/** A player's public face: username, icon, best score, games, the day they joined. */
export async function publicProfile(usernameKey) {
  const sb = await getSupabase();
  const { data, error } = await sb.from("dani_public_profiles").select("*").eq("username_key", usernameKey).maybeSingle();
  if (error) throw new AccountError("Couldn't reach the game just now.");
  return data;
}

/** A written review of the game, kept for Dani. */
export async function sendReview(text) {
  const body = String(text ?? "").trim().slice(0, 4000);
  if (!body) throw new AccountError("Please write a few words first.");
  const sb = await getSupabase();
  const cur = me();
  if (!cur) throw new AccountError("Please sign in to write a review.");
  const { error } = await sb.from("dani_reviews").insert({ text: body, user_id: cur.id, username: cur.username });
  if (error && /enough reviews/i.test(error.message)) throw new AccountError("That's enough reviews for today. Thank you.");
  if (error) throw new AccountError("Couldn't send that just now. Please try again.");
}

/** "My pack doesn't have a code": sent to Dani, who replies with one. */
export async function requestPackCode({ name, email, situation }) {
  if (!clean(name)) throw new AccountError("Please put in your name.");
  if (!isEmail(email)) throw new AccountError("Please put in your email.");
  const sb = await getSupabase();
  const { error } = await sb.functions.invoke("pack-request", {
    body: { name: clean(name), email: String(email).trim(), situation: String(situation ?? "").trim() },
  });
  if (error?.context?.status === 429) throw new AccountError("That's enough requests for today. Dani has them.");
  if (error) throw new AccountError("Couldn't send that just now. Please try again.");
}
