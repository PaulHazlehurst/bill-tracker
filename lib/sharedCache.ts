// SERVER-ONLY. One shared copy of outside data (table api_cache, migration
// 0010), so every person and every copy of the app reuses the same answer
// instead of asking congress.gov again.
//
// Best-effort everywhere: if the table isn't there yet, or the database is
// slow, the caller just fetches as before. A failed fetch never overwrites a
// good saved copy, and `cached()` hands back a stale copy rather than an
// error when the outside service is down.

import { createAdminClient } from "@/lib/supabase/server";

type Admin = any;

function admin(): Admin | null {
  try {
    return process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : null;
  } catch {
    return null;
  }
}

export async function readCache<T>(key: string, db: Admin | null = admin()): Promise<{ value: T; fetchedAt: Date } | null> {
  if (!db) return null;
  try {
    const { data, error } = await db.from("api_cache").select("value, fetched_at").eq("key", key).maybeSingle();
    if (error || !data) return null;
    return { value: data.value as T, fetchedAt: new Date(data.fetched_at) };
  } catch {
    return null;
  }
}

export async function writeCache(key: string, value: unknown, db: Admin | null = admin()): Promise<void> {
  if (!db) return;
  try {
    await db.from("api_cache").upsert({ key, value, fetched_at: new Date().toISOString() }, { onConflict: "key" });
    // Search results pile up; clear anything over a week old now and then.
    if (Math.random() < 0.02) {
      await db.from("api_cache").delete().like("key", "search:%").lt("fetched_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
    }
  } catch {
    // Saving is a bonus; never break the page over it.
  }
}

/** True when a saved copy is younger than `ttlMs`. Pure. */
export function isFresh(fetchedAt: Date, ttlMs: number, now = Date.now()): boolean {
  return now - fetchedAt.getTime() < ttlMs;
}

/**
 * Returns the saved copy if it's fresh; otherwise runs `load`, saves the
 * result and returns it. If `load` fails and there's an older copy, the older
 * copy is returned instead of the error.
 */
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const db = admin();
  const hit = await readCache<T>(key, db);
  if (hit && isFresh(hit.fetchedAt, ttlMs)) return hit.value;
  try {
    const value = await load();
    await writeCache(key, value, db);
    return value;
  } catch (err) {
    if (hit) return hit.value;
    throw err;
  }
}
