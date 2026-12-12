import { kvGet, kvUpdate } from "@/lib/server/kv";
import { progressKey, progressVersionKey, readAccount } from "@/lib/server/account";
import { getUser, sameOrigin } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rateLimit";
import { body, guard, json, tooMany } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 900_000; // stays under Upstash's 1 MB request limit

export interface StoredProgress {
  state: Record<string, unknown> | null;
  updatedAt: number; // ms, time of the last change on the device that saved it
  savedAt: number; // ms, server time
}

/** The signed-in user's progress saved on the server. */
async function handleGET() {
  const u = await getUser();
  if (!u) return json({ error: "Please sign in." }, 401);
  const [p, account] = await Promise.all([
    kvGet<StoredProgress>(progressKey(u.uid)), // each user only ever sees their own record
    readAccount(u.uid),
  ]);
  // With a single signed-in device there is nobody to follow, so the app checks for news less often.
  return json({ ...(p ?? { state: null, updatedAt: 0, savedAt: 0 }), devices: account.sessions.length });
}

/**
 * Saves progress.
 * The app sends `baseUpdatedAt`: the server version its changes are based on. If another
 * device saved since then, nothing is overwritten: the current copy comes back with 409,
 * the app merges both and saves again. (Older app versions without it: last change wins.)
 */
async function handlePUT(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Bad origin." }, 403);
  const u = await getUser();
  if (!u) return json({ error: "Please sign in." }, 401);
  const rl = rateLimit(`progress:${u.sid}`, 120, 60_000); // in memory: saves are frequent, and Redis commands are limited
  if (!rl.ok) return tooMany(rl.retryAfter);

  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BYTES) return json({ error: "Progress is too large to sync." }, 413);
  const b = await body<{ state: Record<string, unknown>; updatedAt: number; baseUpdatedAt?: number }>(req);
  const updatedAt = Number(b?.updatedAt);
  if (!b?.state || typeof b.state !== "object" || Array.isArray(b.state) || !Number.isFinite(updatedAt) || updatedAt <= 0) {
    return json({ error: "Invalid progress." }, 400);
  }
  if (JSON.stringify(b.state).length > MAX_BYTES) return json({ error: "Progress is too large to sync." }, 413);
  const baseUpdatedAt = b.baseUpdatedAt === undefined ? null : Number(b.baseUpdatedAt);
  if (baseUpdatedAt !== null && !Number.isFinite(baseUpdatedAt)) return json({ error: "Invalid progress." }, 400);

  let conflict: StoredProgress | null = null;
  const saved = await kvUpdate<StoredProgress>(progressKey(u.uid), () => ({ state: null, updatedAt: 0, savedAt: 0 }), (cur) => {
    const stale =
      baseUpdatedAt !== null
        ? !!cur.state && cur.updatedAt !== baseUpdatedAt // someone saved since this device last synced
        : !!cur.state && cur.updatedAt > updatedAt; // older app versions: last change wins
    if (stale) {
      conflict = cur;
      return cur;
    }
    return { state: b.state!, updatedAt, savedAt: Date.now() };
  }, (p) => [progressVersionKey(u.uid), p.updatedAt]);
  if (conflict) return json(conflict, 409);
  return json({ ok: true, updatedAt: saved.updatedAt, savedAt: saved.savedAt });
}

export const GET = guard(handleGET);
export const PUT = guard(handlePUT);
