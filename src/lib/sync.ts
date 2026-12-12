"use client";

import { useEffect, useRef, useState } from "react";
import { refreshSession } from "./api";
import { learnClock } from "./clock";
import { idbGet, idbSet } from "./db";
import { mergeStates, sameState } from "./merge";
import { BUILD, updateIfNewer } from "./version";
import type { AppState } from "@/types";

/**
 * Keeps progress in sync with the server so it follows you to every device.
 *
 *  - The device keeps working offline (IndexedDB is still the first copy).
 *  - Changes are pushed ~1.5 s later (the study timer right away); the server copy is
 *    pulled on load, on focus and when coming back online.
 *  - While the app is on screen it also asks every few seconds whether another device
 *    saved something, so a timer started or stopped on the phone follows on the laptop.
 *  - Each device remembers the last server copy it agreed with (the "base"). When both
 *    this device and another one changed things, the two are MERGED (see merge.ts),
 *    so work done on either device is kept. Saving tells the server which copy the
 *    changes are based on; if someone saved in between, we merge again first.
 */
export type SyncStatus = "idle" | "syncing" | "synced" | "offline" | "signed-out" | "error";

const META = "dsa-sync-changed-at";
const PUBLIC = ["/login", "/forgot", "/reset", "/signup"];

const MIN = 60_000;
const ACTIVE = 5 * MIN;
/** How long to wait between checks for news: quick when you have several devices and use this one. */
const checkEvery = (idle: number, devices: number) => (devices < 2 ? 15_000 : idle < ACTIVE ? 2_000 : idle < 60 * MIN ? 5_000 : 15_000);

/** Which account this device's local data belongs to ("admin" keeps the original keys). */
let currentUid = "admin";
export const setSyncUser = (uid: string) => (currentUid = uid);
const metaKey = () => (currentUid === "admin" ? META : `${META}:${currentUid}`);
const baseKey = () => (currentUid === "admin" ? "sync-base" : `sync-base:${currentUid}`);

export const readChangedAt = () => Number(globalThis.localStorage?.getItem(metaKey()) || 0);
export const writeChangedAt = (t: number) => {
  try {
    localStorage.setItem(metaKey(), String(t));
  } catch {
    /* private mode */
  }
};

/** fetch with one silent token refresh on 401 (never redirects; sync is a background job). */
async function call(url: string, init?: RequestInit) {
  let res = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  if (res.status === 401 && (await refreshSession())) res = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  return res;
}

interface Remote {
  state: AppState | null;
  updatedAt: number;
  devices?: number; // signed-in devices of this account
}
/** The last server copy this device agreed with. */
interface Base {
  state: AppState;
  updatedAt: number;
}
class SignedOut extends Error {}

export function useServerSync(state: AppState | null, changedAt: React.RefObject<number>, adopt: (s: unknown, at: number) => void) {
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const ready = useRef(false); // first pull finished
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(state);
  latest.current = state;
  const base = useRef<Base | null>(null);
  const baseLoaded = useRef(false);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true)); // one sync job at a time
  const sentTimer = useRef(state?.timer); // study timer as of the last change we handled
  const devices = useRef(2); // signed-in devices (until the server tells us)
  const lastUse = useRef(Date.now()); // last tap, key or change on this device

  const enabled = () => typeof location !== "undefined" && !PUBLIC.includes(location.pathname);

  const loadBase = async () => {
    if (baseLoaded.current) return;
    baseLoaded.current = true;
    try {
      base.current = (await idbGet<Base>(baseKey())) ?? null;
    } catch {
      base.current = null;
    }
  };
  const saveBase = (b: Base) => {
    base.current = b;
    void idbSet(baseKey(), b).catch(() => {});
  };

  /** Saves `s` as the next version after the server copy we know. Returns the newer server copy on conflict. */
  const upload = async (s: AppState, at: number): Promise<Remote | null> => {
    const baseAt = base.current?.updatedAt ?? 0;
    const updatedAt = Math.max(at, baseAt + 1);
    const res = await call("/api/progress", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: s, updatedAt, baseUpdatedAt: baseAt }) });
    if (res.status === 409) return (await res.json()) as Remote;
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) throw new Error(String(res.status));
    const r = (await res.json().catch(() => ({}))) as { updatedAt?: number };
    saveBase({ state: s, updatedAt: r.updatedAt ?? updatedAt });
    return null;
  };

  /** Both sides changed: merge them, show the result here, and save it (merging again if someone saved meanwhile). */
  const reconcile = async (remote: Remote) => {
    let local = latest.current;
    for (let i = 0; i < 4 && local; i++) {
      if (!remote.state) {
        const again = await upload(local, Math.max(changedAt.current, Date.now()));
        if (!again) return;
        remote = again;
        continue;
      }
      const merged = mergeStates(base.current?.state ?? null, local, remote.state, changedAt.current >= remote.updatedAt);
      saveBase({ state: remote.state, updatedAt: remote.updatedAt }); // the server copy is now the common starting point
      const at = Math.max(Date.now(), remote.updatedAt + 1);
      if (!sameState(merged, local)) adopt(merged, at);
      if (sameState(merged, remote.state)) return; // the server already has everything
      const again = await upload(merged, at);
      if (!again) return;
      local = latest.current; // includes anything changed here while we were saving
      remote = again;
    }
  };

  /** Runs sync jobs one after another and keeps the status line honest. Resolves to whether it worked. */
  const run = (job: () => Promise<void>) => {
    chain.current = chain.current.then(async () => {
      if (!enabled()) return false;
      if (!navigator.onLine) {
        setStatus("offline");
        return false;
      }
      setStatus("syncing");
      try {
        await job();
        setStatus("synced");
        setLastSynced(Date.now());
        return true;
      } catch (e) {
        setStatus(e instanceof SignedOut ? "signed-out" : navigator.onLine ? "error" : "offline");
        return false;
      }
    });
    return chain.current;
  };

  const pull = () =>
    run(async () => {
      await loadBase();
      const res = await call("/api/progress");
      if (res.status === 401) throw new SignedOut();
      if (!res.ok) throw new Error(String(res.status));
      const remote = (await res.json()) as Remote;
      ready.current = true;
      devices.current = remote.devices ?? 2;
      const local = latest.current;
      if (!local) return;
      const b = base.current;
      if (!remote.state) {
        // Nothing on the server yet: this device's copy becomes the first one.
        const conflict = await upload(local, Math.max(changedAt.current, Date.now()));
        if (conflict) await reconcile(conflict);
      } else if (sameState(local, remote.state)) {
        if (!b || b.updatedAt !== remote.updatedAt) saveBase({ state: remote.state, updatedAt: remote.updatedAt });
      } else if (b && b.updatedAt === remote.updatedAt) {
        // Only this device changed since the last sync.
        const conflict = await upload(local, changedAt.current);
        if (conflict) await reconcile(conflict);
      } else if (b ? sameState(local, b.state) : !changedAt.current) {
        // Only the other device changed (or this device is new and hasn't changed anything).
        adopt(remote.state, remote.updatedAt);
        saveBase({ state: remote.state, updatedAt: remote.updatedAt });
      } else {
        await reconcile(remote); // both changed: merge
      }
    });

  const push = () =>
    run(async () => {
      await loadBase();
      const s = latest.current;
      if (!s || (base.current && sameState(s, base.current.state))) return; // already on the server
      const conflict = await upload(s, changedAt.current);
      if (conflict) await reconcile(conflict);
    });

  // First pull once local state has loaded.
  const loaded = state !== null;
  useEffect(() => {
    if (loaded) void pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Push local changes (debounced, but Start / Stop / End day go out at once).
  useEffect(() => {
    if (!state) return;
    lastUse.current = Date.now();
    const pressed = state.timer !== sentTimer.current;
    sentTimer.current = state.timer;
    if (!ready.current) return void pull(); // first pull hasn't succeeded yet (e.g. was offline)
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void push(), pressed ? 0 : 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Follow the other devices while the app is on screen.
  useEffect(() => {
    if (!loaded) return;
    let next: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let busy = false;
    let fails = 0;
    let seen = -1; // last version we fetched
    const idle = () => Date.now() - lastUse.current;
    const plan = (ms = Math.min(MIN, checkEvery(idle(), devices.current) * 2 ** fails)) => {
      clearTimeout(next);
      if (!stopped) next = setTimeout(check, ms);
    };
    const check = async () => {
      if (busy || document.visibilityState !== "visible") return; // becoming visible starts it again
      busy = true;
      try {
        if (navigator.onLine && enabled()) {
          if (!ready.current && !(await pull())) throw new Error("first sync failed");
          const sent = Date.now();
          const res = await call("/api/progress/live");
          if (!res.ok) throw new Error(String(res.status));
          const { v, now, build } = (await res.json()) as { v: number; now: number; build?: string };
          learnClock(now, sent, Date.now());
          await chain.current; // our own save may be the news
          if (v !== (base.current?.updatedAt ?? 0) && v !== seen) {
            if (!(await pull())) throw new Error("sync failed");
            seen = v;
          }
          // A newer version of the app is out: switch to it once everything here is saved.
          if (build !== BUILD && latest.current && sameState(latest.current, base.current?.state)) updateIfNewer(build);
        }
        fails = 0;
      } catch {
        fails = Math.min(fails + 1, 4); // offline or signed out: ask less and less often
      } finally {
        busy = false;
        plan();
      }
    };
    const onUse = () => {
      const slow = idle() > ACTIVE;
      lastUse.current = Date.now();
      if (slow) plan(0); // back at this device: catch up now
    };
    const onVis = () => {
      if (document.visibilityState !== "visible") return clearTimeout(next);
      lastUse.current = Date.now();
      plan();
    };
    plan(0);
    const events = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
    for (const e of events) window.addEventListener(e, onUse, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      clearTimeout(next);
      for (const e of events) window.removeEventListener(e, onUse);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Pull when the tab comes back; push right away when it's hidden or closed.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") void pull();
      else flush();
    };
    const flush = () => {
      const s = latest.current;
      if (!s || !ready.current || !enabled() || (base.current && sameState(s, base.current.state))) return;
      const baseAt = base.current?.updatedAt ?? 0;
      const body = JSON.stringify({ state: s, updatedAt: Math.max(changedAt.current, baseAt + 1), baseUpdatedAt: baseAt });
      // keepalive lets the request finish after the page is gone (limited to 64 KB).
      // If another device saved meanwhile the server refuses it, and the next visit merges.
      if (body.length < 60_000) fetch("/api/progress", { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive: true, credentials: "same-origin" }).catch(() => {});
    };
    const onOnline = () => void pull();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { status, lastSynced, syncNow: pull };
}
