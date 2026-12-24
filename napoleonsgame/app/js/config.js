/**
 * Supabase connection.
 *
 * 1. supabase.com -> your project -> Settings -> API
 * 2. Copy "Project URL" and the "anon public" key into the two lines below
 * 3. Run the SQL from README.md in the Supabase SQL Editor
 *
 * The anon key is meant to sit in the browser, so it is safe here.
 * NEVER paste the service_role key into this file.
 *
 * Playing on your own works with these left empty.
 */

export const SUPABASE_URL = "https://fhvfypfperkrwrlqteah.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_lh4PoZPVtmp4FChNFKQWIA_BAN-BPQL";

/** Table names, so this can share a Supabase project with another game. */
export const T_ROOMS = "dani_rooms";
export const T_PLAYERS = "dani_players";
export const T_SCORES = "dani_scores";

/**
 * Whether "Forgot your password?" is offered. It needs an email sender set up
 * in Supabase first (README.md, "Password emails"); until then the link would
 * promise an email that never comes.
 */
export const RESET_READY = false;

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL?.trim() && SUPABASE_ANON_KEY?.trim());
}
