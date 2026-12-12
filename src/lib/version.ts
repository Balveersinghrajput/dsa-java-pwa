/** The version of the app this page (or server) was built from: the first 7 letters of the git commit. */
export const BUILD = process.env.NEXT_PUBLIC_BUILD || "dev";

const KEY = "dsa-updated-to";
let knownAt: string | null = null; // page we were on when the new version was first noticed

/**
 * Apps kept open for days (home-screen app, pinned tab) would keep running old code, so when the
 * server has a newer version the page reloads itself, but only when nothing can be lost: on the
 * dashboard or right after moving to another page, and never while typing or watching a video.
 */
export function updateIfNewer(serverBuild: unknown) {
  if (typeof serverBuild !== "string" || !serverBuild || serverBuild === BUILD) return;
  const page = location.pathname;
  const moved = knownAt !== null && knownAt !== page;
  knownAt = page;
  if (page !== "/" && !moved) return;
  if (document.activeElement?.matches("input, textarea, select, iframe, [contenteditable=true]")) return;
  try {
    if (sessionStorage.getItem(KEY) === serverBuild) return; // already tried: never reload in a loop
    sessionStorage.setItem(KEY, serverBuild);
  } catch {
    return;
  }
  location.reload();
}
