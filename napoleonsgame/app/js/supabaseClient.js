import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";

let client = null;

/**
 * The library is fetched only when a room is actually created or joined, so
 * playing on your own downloads nothing and works offline.
 */
export async function getSupabase() {
  if (!isSupabaseConfigured()) {
    throw new Error(
      "This game is not connected yet. Paste your Supabase project URL and anon key into js/config.js (see README.md)."
    );
  }
  if (!client) {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.58.0");
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return client;
}
