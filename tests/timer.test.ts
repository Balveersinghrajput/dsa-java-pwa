import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshState, normalise } from "@/lib/store";
import { mergeStates } from "@/lib/merge";
import { endTimer, startTimer, stopTimer, timerElapsed } from "@/lib/timer";
import type { AppState } from "@/types";

const DAY = "2026-12-12";
const T0 = Date.parse("2026-12-12T09:00:00Z");
const at = (min: number) => T0 + min * 60_000;

const state = (): AppState => normalise({ ...freshState(), name: "Learner", startDate: "2026-11-01", studyLog: { [DAY]: 30 } });
const start = (s: AppState, min: number): AppState => ({ ...s, timer: startTimer(s.timer, at(min), DAY) });
const stop = (s: AppState, min: number): AppState => ({ ...s, timer: stopTimer(s.timer, at(min)) });
const end = (s: AppState, min: number) => endTimer(s, at(min), DAY);
const note = (s: AppState): AppState => ({ ...s, bookmarks: ["lesson:9"] }); // an unrelated change, so both sides differ
const minutes = (s: AppState, min: number) => timerElapsed(s.timer, at(min)) / 60_000;

/** Either device may be the one that merges; the result must be the same. */
function merge(base: AppState | null, a: AppState, b: AppState) {
  const one = mergeStates(base, a, b, true);
  const two = mergeStates(base, b, a, false);
  expect(two.timer).toEqual(one.timer);
  expect(two.studyLog).toEqual(one.studyLog);
  return one;
}

describe("one study timer", () => {
  it("starts, stops, resumes and logs the day", () => {
    let s = start(state(), 0);
    expect(start(s, 5).timer).toBe(s.timer); // already running
    s = start(stop(s, 10), 20);
    expect(minutes(s, 25)).toBe(15);
    s = end(s, 25);
    expect(s.studyLog[DAY]).toBe(45);
    expect(s.timer).toMatchObject({ startedAt: null, elapsedMs: 0, ended: [{ began: at(0), day: DAY, min: 15 }] });
    expect(end(s, 26)).toBe(s); // nothing running: nothing logged
  });
});

describe("the timer shared by phone and laptop", () => {
  it("follows Start, Stop and End day pressed on the other device", () => {
    const b = state();
    const phone = start(b, 0);
    const laptop = merge(b, note(b), phone);
    expect(minutes(laptop, 10)).toBe(10);
    const stopped = merge(phone, note(phone), stop(phone, 12));
    expect(stopped.timer.startedAt).toBeNull();
    expect(minutes(stopped, 60)).toBe(12);
    const ended = merge(phone, note(phone), end(phone, 12));
    expect(minutes(ended, 60)).toBe(0);
    expect(ended.studyLog[DAY]).toBe(42);
  });

  it("uses the latest press when both were pressed", () => {
    const b = start(state(), 0);
    const m = merge(b, stop(b, 20), stop(b, 25));
    expect(minutes(m, 60)).toBe(25);
    const resumed = merge(b, stop(b, 20), start(stop(b, 10), 30));
    expect(resumed.timer.startedAt).toBe(at(30));
  });

  it("logs a session once when both devices end it", () => {
    const b = start(state(), 0);
    const m = merge(b, end(b, 40), end(b, 45));
    expect(m.studyLog[DAY]).toBe(30 + 45);
    expect(m.timer.startedAt).toBeNull();
    expect(m.timer.ended).toHaveLength(1);
  });

  it("adds separate sessions from both devices, even equally long ones", () => {
    const b = state();
    const m = merge(b, end(start(b, 0), 25), end(start(b, 60), 85));
    expect(m.studyLog[DAY]).toBe(30 + 25 + 25);
    const next = { ...b, studyLog: {} };
    expect(merge(next, end(start(next, 0), 20), end(start(next, 60), 70)).studyLog[DAY]).toBe(30); // first study of the day
  });

  it("doesn't count minutes again when a save got through but its answer was lost", () => {
    const b = start(state(), 0);
    const saved = end(b, 40); // on the server; this device still thinks `b` is the last copy
    const later = end(start(saved, 50), 70);
    expect(merge(b, later, saved).studyLog[DAY]).toBe(30 + 40 + 20);
  });

  it("an ended session stays ended when an offline device still had it running", () => {
    const b = start(state(), 0);
    const m = merge(b, stop(b, 90), end(b, 30)); // laptop: End day at 30; phone, offline, pressed Stop at 90
    expect(minutes(m, 100)).toBe(0);
    expect(m.studyLog[DAY]).toBe(60);
  });

  it("keeps a new session started after the other device ended the old one", () => {
    const b = start(state(), 0);
    const m = merge(b, start(end(b, 20), 25), end(b, 22));
    expect(m.timer.startedAt).toBe(at(25));
    expect(m.studyLog[DAY]).toBe(30 + 22);
  });

  it("joins timers started separately without counting the overlap twice", () => {
    const b = state();
    expect(minutes(merge(b, start(b, 0), start(b, 10)), 30)).toBe(30); // both running
    expect(minutes(merge(b, stop(start(b, 0), 40), start(b, 60)), 70)).toBe(50); // 40 offline + 10 running
    const stopped = merge(b, start(b, 10), stop(start(b, 0), 30)); // the last press was Stop
    expect(stopped.timer.startedAt).toBeNull();
    expect(minutes(stopped, 90)).toBe(30);
  });

  it("merges with copies saved before the timer was shared", () => {
    const old = { ...state(), timer: { startedAt: at(0), elapsedMs: 0, day: DAY } } as unknown as AppState;
    const m = mergeStates(old, note(normalise(old)), { ...old, solved: ["two-sum"] }, true);
    expect(minutes(m, 10)).toBe(10);
    expect(m.studyLog[DAY]).toBe(30);
  });
});

describe("the server's clock", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    vi.useFakeTimers({ now: T0 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("corrects a device whose clock is wrong, and remembers it", async () => {
    const { learnClock, serverNow } = await import("@/lib/clock");
    learnClock(T0 + 180_000, T0 - 200, T0 + 200); // this device is 3 minutes slow
    expect(serverNow()).toBe(T0 + 180_000);
    vi.resetModules();
    expect((await import("@/lib/clock")).serverNow()).toBe(T0 + 180_000);
  });

  it("leaves a correct clock alone and ignores bad answers", async () => {
    const { learnClock, serverNow } = await import("@/lib/clock");
    learnClock(T0 + 300, T0 - 200, T0 + 200);
    learnClock(undefined, T0, T0);
    learnClock(NaN, T0, T0);
    expect(serverNow()).toBe(T0);
  });
});
