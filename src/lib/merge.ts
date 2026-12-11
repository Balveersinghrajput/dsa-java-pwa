import type { AppState } from "@/types";
import { planKeysFor, type PlanConfig } from "@/data/curriculum";
import { remapDays } from "./planRemap";

/**
 * Combines progress from two devices instead of keeping only the newer copy.
 *
 * It is a three-way merge: `base` is the last copy both sides agreed on (the last
 * version this device synced). Comparing each side with it tells "removed on purpose"
 * apart from "never had it", so:
 *  - lists (completed days, solved problems, bookmarks…) keep what either side added
 *    and drop what either side removed;
 *  - records (notes, tasks, saved problems…) merge item by item;
 *  - study minutes logged for the same day on both devices are added up;
 *  - when both sides changed the same single value, the newer edit wins
 *    (notes and saved problems by their own "updated" time, otherwise the device
 *    that changed last). An edit beats a deletion, so nothing you wrote is lost.
 * Without a base (first sync after this update) the two copies are simply combined.
 */

type Json = unknown;
type Obj = Record<string, Json>;

const isObj = (v: Json): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** JSON with sorted keys, so the same data always compares equal whatever order it was built in. */
export function canon(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
const same = (a: Json, b: Json) => a === b || canon(a) === canon(b);
export const sameState = (a: AppState | null | undefined, b: AppState | null | undefined) => same(a ?? null, b ?? null);

interface Ctx {
  preferLocal: boolean; // tie-break when both sides changed the same value
}

/** Fields with their own rule when both devices changed them. */
function ruleFor(path: string[]): "counter" | "max" | "whole" | null {
  const [top] = path;
  if (top === "studyLog" && path.length === 2) return "counter"; // minutes studied that day
  if (top === "videoProgress" && path.length === 2) return "max"; // how much of a video was watched
  if (top === "timer" && path.length === 1) return "whole"; // the study timer belongs to one device at a time
  return null;
}

const stamp = (o: Obj) => {
  const t = o.updated ?? o.updatedAt;
  const n = typeof t === "number" ? t : typeof t === "string" ? Date.parse(t) : NaN;
  return Number.isFinite(n) ? n : null;
};

function merge3(b: Json, l: Json, r: Json, path: string[], ctx: Ctx): Json {
  if (same(l, r)) return l;
  if (b !== undefined && same(l, b)) return r; // only the other device changed it
  if (b !== undefined && same(r, b)) return l; // only this device changed it
  // Both changed it (or there's no common base yet).
  if (l === undefined) return r; // an edit beats a deletion
  if (r === undefined) return l;

  const rule = ruleFor(path);
  if (rule === "counter" && typeof l === "number" && typeof r === "number") {
    const base = typeof b === "number" ? b : null;
    // Each device added its own minutes on top of the base: count both. Without a base, don't double count.
    return base === null ? Math.max(l, r) : Math.max(l, r, l + r - base);
  }
  if (rule === "max" && typeof l === "number" && typeof r === "number") return Math.max(l, r);
  if (rule === "whole") return ctx.preferLocal ? l : r;

  if (isObj(l) && isObj(r)) {
    // Notes and saved problems carry their own edit time: keep the newer one whole.
    const tl = stamp(l);
    const tr = stamp(r);
    if (tl !== null && tr !== null && tl !== tr) return tl > tr ? l : r;
    const out: Obj = {};
    const bo = isObj(b) ? b : {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
      const v = merge3(bo[k], l[k], r[k], [...path, k], ctx);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  if (Array.isArray(l) && Array.isArray(r)) {
    const ba = Array.isArray(b) ? b : [];
    const withIds = [...l, ...r].every((x) => isObj(x) && (typeof x.id === "string" || typeof x.id === "number"));
    return withIds && l.length + r.length > 0 ? mergeById(ba as Obj[], l as Obj[], r as Obj[], path, ctx) : mergeSet(ba, l, r);
  }

  return ctx.preferLocal ? l : r; // two different single values: the device that changed last wins
}

/** Lists of plain values (or small records without ids): keep additions from both sides, drop removals from either. */
function mergeSet(b: Json[], l: Json[], r: Json[]): Json[] {
  const B = new Set(b.map(canon));
  const L = new Set(l.map(canon));
  const R = new Set(r.map(canon));
  const out: Json[] = [];
  const seen = new Set<string>();
  for (const x of [...l, ...r]) {
    const k = canon(x);
    if (seen.has(k)) continue;
    seen.add(k);
    if (B.has(k) && (!L.has(k) || !R.has(k))) continue; // removed on one side
    out.push(x);
  }
  return out;
}

/** Lists of records with ids (saved problems, your own links, custom topics): merge item by item. */
function mergeById(b: Obj[], l: Obj[], r: Obj[], path: string[], ctx: Ctx): Obj[] {
  const index = (a: Obj[]) => new Map(a.map((x) => [String(x.id), x]));
  const B = index(b);
  const L = index(l);
  const R = index(r);
  const out: Obj[] = [];
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const bi = B.get(id);
    const li = L.get(id);
    const ri = R.get(id);
    if (li && ri) out.push(merge3(bi, li, ri, [...path, "[]"], ctx) as Obj);
    else {
      const only = (li ?? ri)!;
      // Deleted on the other side: drop it, unless this side changed it since (an edit beats a deletion).
      if (bi && same(bi, only)) continue;
      out.push(only);
    }
  }
  return out;
}

const PLAN_FIELDS = ["customPhases", "customTopics", "extraConcepts", "splits"] as const;
const cfgOf = (s: AppState): PlanConfig => ({ customPhases: s.customPhases, customTopics: s.customTopics, extraConcepts: s.extraConcepts, splits: s.splits });
const keysOf = (s: AppState) => (s.planKeys?.length ? s.planKeys : planKeysFor(cfgOf(s)));

/**
 * Merges this device's progress (`local`) with the server copy (`remote`).
 * `localIsNewer` breaks ties when both changed the same single value.
 */
export function mergeStates(base: AppState | null, local: AppState, remote: AppState, localIsNewer: boolean): AppState {
  if (sameState(local, remote)) return local;
  const ctx: Ctx = { preferLocal: localIsNewer };

  // 1) Agree on the plan first (custom topics, split days), because day numbers depend on it.
  const plan = {} as Pick<AppState, (typeof PLAN_FIELDS)[number]>;
  for (const f of PLAN_FIELDS) (plan as Obj)[f] = merge3(base?.[f], local[f], remote[f], [f], ctx);
  const keys = planKeysFor(plan);

  // 2) Put every copy on the same day numbering, then merge everything else.
  const align = (s: AppState) => remapDays({ ...s, ...plan }, keysOf(s), keys);
  const B = base ? align(base) : undefined;
  const L = align(local);
  const R = align(remote);
  const merged = merge3(B, L, R, [], ctx) as AppState;

  // 3) Keep related fields consistent.
  const done = new Set(merged.doneDays);
  const doneAt: AppState["doneAt"] = {};
  for (const [day, iso] of Object.entries(merged.doneAt ?? {})) if (done.has(Number(day))) doneAt[Number(day)] = iso;
  return { ...merged, ...plan, version: 2, planKeys: keys, doneDays: [...done].sort((a, b) => a - b), doneAt };
}
