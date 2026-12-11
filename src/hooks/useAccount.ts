"use client";

import { useEffect, useState } from "react";
import { fetchMe, forgetDeviceUser, toLogin, type Me } from "@/lib/api";

export type Account = Me;

let cache: Account | null = null;

/** The signed-in account (from the server — auth cookies are HttpOnly). */
export function useAccount() {
  const [account, setAccount] = useState<Account | null>(cache);
  useEffect(() => {
    let alive = true;
    void fetchMe().then(({ status, me }) => {
      if (!alive) return;
      if (me) {
        cache = me;
        setAccount(me);
      } else if (status === 401) toLogin(); // session ended (refresh already failed)
      // status 0 = offline: keep the cached value
    });
    return () => {
      alive = false;
    };
  }, []);
  return account;
}

export async function signOut() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  cache = null;
  forgetDeviceUser();
  location.href = "/login";
}
