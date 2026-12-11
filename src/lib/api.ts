"use client";

/**
 * fetch() for our own API. When the 15-minute access token has expired the
 * server answers 401; we then refresh once (shared by all parallel calls) and
 * retry. If refreshing fails the user is sent to the login page.
 */
let refreshing: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

export function toLogin() {
  const next = location.pathname + location.search;
  location.href = `/login${next && next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`;
}

export async function api(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, { credentials: "same-origin", ...init });
  if (res.status !== 401 || url.startsWith("/api/auth/login")) return res;
  if (await refreshSession()) return fetch(url, { credentials: "same-origin", ...init });
  toLogin();
  return res;
}

/** JSON helper: throws Error(message) on failure. */
export async function apiJson<T = Record<string, unknown>>(url: string, data?: unknown, method = data === undefined ? "GET" : "POST"): Promise<T> {
  const res = await api(url, {
    method,
    headers: data === undefined ? undefined : { "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Request failed (${res.status})`);
  return json as T;
}

/** The signed-in account, as /api/auth/me returns it. */
export interface Me {
  id: string;
  role: "admin" | "user";
  name: string;
  email: string;
  accessExpires: number;
  sessionExpires: number | null;
  since: number | null;
}

let meReq: Promise<{ status: number; me: Me | null }> | null = null;

/**
 * One /api/auth/me request per page load, shared by everything that needs it
 * (the store, the menu, the profile page). status 0 = offline / network error.
 */
export function fetchMe(): Promise<{ status: number; me: Me | null }> {
  meReq ??= (async () => {
    try {
      let r = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (r.status === 401 && (await refreshSession())) r = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      return { status: r.status, me: r.ok ? ((await r.json()) as Me) : null };
    } catch {
      meReq = null; // offline: let a later call try again
      return { status: 0, me: null };
    }
  })();
  return meReq;
}

/** Which account this device last loaded (lets the app show saved progress instantly). */
export const DEVICE_USER_KEY = "dsa-uid";
/** Call on sign-in and sign-out so the next load never shows the previous person's progress. */
export function forgetDeviceUser() {
  try {
    localStorage.removeItem(DEVICE_USER_KEY);
  } catch {
    /* private mode */
  }
}
