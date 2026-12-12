import type { AppState, StudyTimer } from "@/types";

/**
 * The study timer: one per account, shared by all devices.
 *
 * A session runs from the first Start until End day, with any number of Stop / Resume in
 * between. `began` identifies it, so two devices that both end the same session log its
 * minutes once, and a device that was offline can't bring back a session that is over.
 * All times are server times (see clock.ts).
 */
const KEEP_ENDED = 20;

export const freshTimer = (day: string): StudyTimer => ({ startedAt: null, elapsedMs: 0, day, began: 0, at: 0, ended: [] });

const live = (t: StudyTimer) => !!t.startedAt || t.elapsedMs > 0;

export const timerElapsed = (t: StudyTimer, now: number) => t.elapsedMs + (t.startedAt ? Math.max(0, now - t.startedAt) : 0);

export function startTimer(t: StudyTimer, now: number, today: string): StudyTimer {
  if (t.startedAt) return t;
  return live(t) ? { ...t, startedAt: now, at: now } : { ...t, startedAt: now, at: now, began: now, day: today };
}

export function stopTimer(t: StudyTimer, now: number): StudyTimer {
  return t.startedAt ? { ...t, startedAt: null, elapsedMs: timerElapsed(t, now), at: now } : t;
}

/** Ends the study day: logs the session's minutes and resets the timer. */
export function endTimer(s: AppState, now: number, today: string): AppState {
  const t = s.timer;
  if (!live(t)) return s;
  const min = Math.round(timerElapsed(t, now) / 60000);
  const day = t.day || today;
  return {
    ...s,
    studyLog: min > 0 ? { ...s.studyLog, [day]: (s.studyLog[day] ?? 0) + min } : s.studyLog,
    timer: { ...freshTimer(today), at: now, ended: [...t.ended, { began: t.began, day, min }].slice(-KEEP_ENDED) },
  };
}

/** Both devices used the timer since they last synced: work out the one timer they share. */
export function mergeTimer(l: StudyTimer, r: StudyTimer, preferLocal: boolean): StudyTimer {
  const ended = new Map(l.ended.map((e) => [e.began, e]));
  for (const e of r.ended) if (e.min >= (ended.get(e.began)?.min ?? 0)) ended.set(e.began, e);
  const rest = { ended: [...ended.values()].sort((a, b) => a.began - b.began).slice(-KEEP_ENDED) };

  const localWins = l.at === r.at ? preferLocal : l.at > r.at;
  const [last, other] = localWins ? [l, r] : [r, l]; // the latest button press decides
  const open = (t: StudyTimer) => live(t) && !ended.has(t.began); // once ended anywhere, a session is over everywhere
  if (!open(last)) return { ...(open(other) ? other : { ...last, startedAt: null, elapsedMs: 0 }), ...rest };
  if (!open(other) || other.began === last.began) return { ...last, ...rest };

  // Started separately (one was offline): one timer continues, and time from before it began still counts.
  const studied = timerElapsed(other, last.at);
  return { ...last, elapsedMs: last.elapsedMs + Math.min(studied, Math.max(0, last.began - other.began)), ...rest };
}

/**
 * Study minutes per day. Each device added its own sessions on top of `base`, so both count,
 * except a session that both of them logged (ended on both, or saved but the answer got lost).
 */
export function mergeStudyLog(base: AppState | undefined, l: AppState, r: AppState): AppState["studyLog"] {
  const known = new Set(base?.timer.ended.map((e) => e.began));
  const fresh = (s: AppState, day: string) => s.timer.ended.filter((e) => e.day === day && !known.has(e.began));
  const out: AppState["studyLog"] = {};
  for (const day of new Set([...Object.keys(l.studyLog), ...Object.keys(r.studyLog)])) {
    const [B, L, R] = [base, l, r].map((s) => s?.studyLog[day] ?? 0);
    const [fl, fr] = [fresh(l, day), fresh(r, day)];
    let min: number;
    if (!base) min = Math.max(L, R); // first sync: can't tell what is shared, so don't double count
    else if (L === B) min = R;
    else if (R === B || (L === R && !(fl.length && fr.length))) min = L;
    else {
      const twice = fl.reduce((sum, e) => sum + Math.min(e.min, fr.find((x) => x.began === e.began)?.min ?? 0), 0);
      min = L + R - B - twice;
    }
    if (min > 0) out[day] = min;
  }
  return out;
}
