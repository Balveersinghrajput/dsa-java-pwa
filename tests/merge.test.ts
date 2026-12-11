import { describe, expect, it } from "vitest";
import { freshState, normalise } from "@/lib/store";
import { mergeStates, sameState } from "@/lib/merge";
import { plan } from "@/data/curriculum";
import type { AppState } from "@/types";

const base = (): AppState => normalise({ ...freshState(), name: "Balveer", startDate: "2026-11-01", doneDays: [1, 2], doneAt: { 1: "2026-11-01", 2: "2026-11-02" }, solved: ["two-sum"], bookmarks: ["lesson:1"], studyLog: { "2026-12-10": 60 } });
const edit = (s: AppState, fn: (s: AppState) => Partial<AppState>): AppState => ({ ...s, ...fn(s) });

describe("merging progress from two devices", () => {
  it("keeps work done on both devices (offline phone + laptop)", () => {
    const b = base();
    const phone = edit(b, (s) => ({ doneDays: [...s.doneDays, 3], doneAt: { ...s.doneAt, 3: "2026-12-11" } }));
    const laptop = edit(b, (s) => ({ notes: { ...s.notes, "lesson:2": { text: "two pointers idea", updated: "2026-12-11T10:00:00Z" } } }));
    const m = mergeStates(b, phone, laptop, false);
    expect(m.doneDays).toEqual([1, 2, 3]);
    expect(m.doneAt[3]).toBe("2026-12-11");
    expect(m.notes["lesson:2"].text).toBe("two pointers idea");
  });

  it("respects something removed on purpose on one device", () => {
    const b = base();
    const phone = edit(b, (s) => ({ bookmarks: [], solved: [...s.solved, "valid-anagram"] })); // un-bookmarked, solved another
    const laptop = edit(b, (s) => ({ doneDays: s.doneDays.filter((d) => d !== 2) })); // un-completed Day 2
    const m = mergeStates(b, phone, laptop, true);
    expect(m.bookmarks).toEqual([]);
    expect(m.solved.sort()).toEqual(["two-sum", "valid-anagram"]);
    expect(m.doneDays).toEqual([1]);
    expect(m.doneAt[2]).toBeUndefined();
  });

  it("adds up study minutes logged on the same day on both devices", () => {
    const b = base();
    const phone = edit(b, (s) => ({ studyLog: { ...s.studyLog, "2026-12-10": 80 } })); // +20
    const laptop = edit(b, (s) => ({ studyLog: { ...s.studyLog, "2026-12-10": 100 } })); // +40
    expect(mergeStates(b, phone, laptop, true).studyLog["2026-12-10"]).toBe(120);
  });

  it("keeps the newer edit of the same note, and an edit beats a deletion", () => {
    const b = edit(base(), () => ({ notes: { "lesson:1": { text: "v1", updated: "2026-12-10T00:00:00Z" }, "lesson:2": { text: "keep me", updated: "2026-12-10T00:00:00Z" } } }));
    const phone = edit(b, () => ({ notes: { "lesson:1": { text: "phone v2", updated: "2026-12-11T09:00:00Z" } } })); // also deleted lesson:2
    const laptop = edit(b, () => ({ notes: { "lesson:1": { text: "laptop v2", updated: "2026-12-11T08:00:00Z" }, "lesson:2": { text: "keep me, edited", updated: "2026-12-11T08:00:00Z" } } }));
    const m = mergeStates(b, phone, laptop, false);
    expect(m.notes["lesson:1"].text).toBe("phone v2");
    expect(m.notes["lesson:2"].text).toBe("keep me, edited");
  });

  it("merges saved problems one by one", () => {
    const p = (id: string, title: string, updated: string) => ({ id, title, category: "Arrays", difficulty: "Easy" as const, status: "solved" as const, favorite: false, tags: [], notes: "", code: "x", created: "2026-12-01T00:00:00Z", updated });
    const b = edit(base(), () => ({ savedProblems: [p("a", "A", "2026-12-01T00:00:00Z"), p("b", "B", "2026-12-01T00:00:00Z")] }));
    const phone = edit(b, () => ({ savedProblems: [p("c", "C new", "2026-12-11T00:00:00Z"), p("a", "A edited", "2026-12-11T00:00:00Z"), p("b", "B", "2026-12-01T00:00:00Z")] }));
    const laptop = edit(b, () => ({ savedProblems: [p("a", "A", "2026-12-01T00:00:00Z")] })); // deleted B
    const m = mergeStates(b, phone, laptop, false);
    expect(m.savedProblems.map((x) => x.title).sort()).toEqual(["A edited", "C new"]);
  });

  it("lines up day numbers when one device split a day", () => {
    const b = base();
    const key = plan[2].key.split(".")[0]; // Day 3
    const phone = normalise(edit(b, () => ({ splits: { [key]: 2 } }))); // Day 3 becomes 3 + 4; later days move by one
    const laptop = edit(b, (s) => ({ doneDays: [...s.doneDays, 5], doneAt: { ...s.doneAt, 5: "2026-12-11" } })); // Day 5 on the old numbering
    const m = mergeStates(b, phone, laptop, false);
    expect(m.splits[key]).toBe(2);
    expect(m.planKeys.length).toBe(plan.length + 1);
    expect(m.doneDays).toEqual([1, 2, 6]); // old Day 5 is Day 6 now
  });

  it("combines everything when there is no common base yet", () => {
    const a = edit(base(), () => ({ solved: ["two-sum", "a"] }));
    const c = edit(base(), () => ({ solved: ["two-sum", "c"] }));
    expect(mergeStates(null, a, c, true).solved.sort()).toEqual(["a", "c", "two-sum"]);
  });

  it("returns the same data when nothing differs", () => {
    const b = base();
    expect(sameState(mergeStates(b, b, { ...b }, true), b)).toBe(true);
  });
});
