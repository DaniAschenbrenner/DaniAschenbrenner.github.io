import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js?v=6e16a2a";

let client = null;                         // a promise of it, so two asking at once share one

/**
 * The library is fetched only when a room is actually created or joined, so
 * playing on your own downloads nothing and works offline. It is our own copy
 * (js/vendor/, version 2.58.0 as published on npm, unchanged), so signing in
 * depends on nobody else's website. It puts itself on the page as `supabase`.
 */
export async function getSupabase() {
  if (!isSupabaseConfigured()) {
    throw new Error(
      "This game is not connected yet. Paste your Supabase project URL and anon key into js/config.js (see README.md)."
    );
  }
  client ??= import("./vendor/supabase-2.58.0.js?v=6e16a2a")
    .then(() => globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
    .catch((e) => { client = null; throw e; });       // offline, say: try again next time
  return client;
}
