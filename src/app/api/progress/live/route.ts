import { cookies } from "next/headers";
import { kvGet, kvSetNew } from "@/lib/server/kv";
import { progressKey, progressVersionKey } from "@/lib/server/account";
import { ACCESS_COOKIE, readAccessToken } from "@/lib/server/token";
import { guard, json } from "@/lib/server/http";
import { BUILD } from "@/lib/version";
import type { StoredProgress } from "../route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Did another device save something?" Open apps ask every few seconds, so this costs a single
 * tiny database read: it checks the token's signature and expiry only and returns no progress,
 * just its version, the app's version and the server's clock. Reading the progress itself still does the full check.
 */
async function handleGET() {
  const u = readAccessToken((await cookies()).get(ACCESS_COOKIE)?.value);
  if (!u) return json({ error: "Please sign in." }, 401);
  let v = await kvGet<number>(progressVersionKey(u.uid));
  if (v === null) {
    // Progress saved before versions were stored separately.
    v = (await kvGet<StoredProgress>(progressKey(u.uid)))?.updatedAt ?? 0;
    await kvSetNew(progressVersionKey(u.uid), v);
  }
  return json({ v, now: Date.now(), build: BUILD });
}

export const GET = guard(handleGET);
