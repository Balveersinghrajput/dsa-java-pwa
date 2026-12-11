"use client";

import { useEffect, useState } from "react";

/**
 * Lesson content is ~80 KB (compressed) of text. Pages that only need a summary load it in
 * the background after they appear, instead of making the first paint wait for it.
 * Loaded once per visit and shared by every page.
 */
type ContentModule = typeof import("./index");

let mod: ContentModule | null = null;
let req: Promise<ContentModule> | null = null;

export const loadContent = () =>
  (req ??= import("./index")
    .then((m) => (mod = m))
    .catch((e) => {
      req = null; // offline: try again next time
      throw e;
    }));

/** The lesson content module, or null while it's still loading. */
export function useContent(): ContentModule | null {
  const [m, setM] = useState<ContentModule | null>(mod);
  useEffect(() => {
    if (m) return;
    let alive = true;
    loadContent()
      .then((x) => alive && setM(x))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [m]);
  return m;
}
