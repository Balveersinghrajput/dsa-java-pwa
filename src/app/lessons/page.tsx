"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { BookOpenText, Bookmark, Check, ChevronDown, Clock, Lock, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { phases, plan, type PlanDay } from "@/data/curriculum";
import { fmtShort, fmtMinutes } from "@/lib/schedule";
import { level, useDerived } from "@/lib/derive";
import { useAppState } from "@/lib/store";
import { EmptyState, PageHeader, Segmented, cardCls, st } from "@/components/ui";

type Status = "all" | "done" | "upcoming" | "missed";
type Derived = ReturnType<typeof useDerived>;

function LessonsInner() {
  const { state, toggleBookmark } = useAppState();
  const d = useDerived();
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [phase, setPhase] = useState<number | "all">(() => {
    const n = Number(params.get("phase"));
    return params.get("phase") !== null && phases.some((p) => p.id === n) ? n : "all";
  });
  const [status, setStatus] = useState<Status>((["done", "upcoming", "missed"].includes(params.get("status") ?? "") ? params.get("status") : "all") as Status);

  // Every phase with its day range and progress, so all of them (Sorting, Graphs, DP…) are one tap away.
  const phaseStats = useMemo(
    () =>
      phases
        .map((p) => {
          const days = plan.filter((x) => x.phase.id === p.id);
          return { p, first: days[0]?.day ?? 0, last: days.at(-1)?.day ?? 0, total: days.length, done: days.filter((x) => d.done.has(x.day)).length };
        })
        .filter((x) => x.total > 0),
    [d.done, plan.length, phases.length], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const statOf = (id: number) => phaseStats.find((x) => x.p.id === id);

  // Keep the chosen phase/status in the address bar so "Back" from a lesson returns to the same view.
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    if (phase === "all") u.delete("phase");
    else u.set("phase", String(phase));
    if (status === "all") u.delete("status");
    else u.set("status", status);
    const qs = u.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [phase, status]);

  // Scroll the selected chip into view on small screens.
  const chipBar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    chipBar.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [phase]);

  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return plan.filter((x) => {
      if (phase !== "all" && x.phase.id !== phase) return false;
      const done = d.done.has(x.day);
      if (status === "done" && !done) return false;
      if (status === "upcoming" && (done || x.day < d.today)) return false;
      if (status === "missed" && (done || x.day >= d.today)) return false;
      if (!query) return true;
      return `${x.topic.title} ${x.phase.title} ${x.phase.short} ${x.concepts.join(" ")} day ${x.day}`.toLowerCase().includes(query);
    });
  }, [q, phase, status, d.done, d.today, plan.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // "All phases" view: lessons grouped by phase. The current phase starts open; a search or
  // status filter opens every phase with matches. Tapping a phase header flips it.
  const groups = useMemo(() => {
    const out: { id: number; days: PlanDay[] }[] = [];
    for (const x of list) {
      const last = out.at(-1);
      if (last && last.id === x.phase.id) last.days.push(x);
      else out.push({ id: x.phase.id, days: [x] });
    }
    return out;
  }, [list]);
  const currentPhase = plan[d.focus - 1]?.phase.id;
  const filtering = q.trim() !== "" || status !== "all";
  const openByDefault = (id: number) => filtering || id === currentPhase;
  const [flipped, setFlipped] = useState<Set<number>>(new Set());
  useEffect(() => setFlipped(new Set()), [q, status, phase]);
  const isOpen = (id: number) => openByDefault(id) !== flipped.has(id);
  const flip = (id: number) =>
    setFlipped((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allOpen = groups.every((g) => isOpen(g.id));
  const setAll = (open: boolean) => setFlipped(new Set(groups.filter((g) => openByDefault(g.id) !== open).map((g) => g.id)));

  const card = (x: PlanDay, k: number) => <LessonCard key={x.day} x={x} k={k} d={d} marked={state.bookmarks.includes(`lesson:${x.day}`)} onBookmark={() => toggleBookmark(`lesson:${x.day}`)} />;
  const selected = phase === "all" ? undefined : statOf(phase);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="All Lessons" subtitle={`${plan.length} day-by-day lessons across ${phaseStats.length} phases · ${state.doneDays.length} completed`} action={<a href="/roadmap#customise" className="press inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13.5px] font-semibold hover:border-primary-faint">+ Add your own topic</a>} />
      {d.catchUp && (
        <p className="rise mb-4 flex items-center gap-2 rounded-xl border border-amber/30 bg-amber-soft px-4 py-3 text-[13.5px]"><Lock className="h-4 w-4 flex-none text-amber" /> You have {d.missed.length} missed days, so lessons after Day {d.firstUndone} are locked until you catch up. You can still open them to preview.</p>
      )}

      <div className="rise flex flex-wrap items-center gap-2 sm:gap-3" style={st(1)}>
        <label className="flex h-11 w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-4 shadow-card focus-within:border-primary lg:w-auto lg:flex-1">
          <Search className="h-4 w-4 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lessons, concepts, phases…" className="h-full flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted" />
        </label>
        <Segmented options={[{ id: "all", label: "All" }, { id: "done", label: "Done" }, { id: "upcoming", label: "Upcoming" }, { id: "missed", label: "Missed" }]} value={status} onChange={setStatus} />
      </div>

      {/* Phase bar: scrolls sideways on phones, wraps on wider screens. */}
      <div ref={chipBar} role="group" aria-label="Filter by phase" className="rise no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0" style={st(1.5)}>
        <PhaseChip active={phase === "all"} onClick={() => setPhase("all")} label="All phases" count={`${state.doneDays.length}/${plan.length}`} />
        {phaseStats.map((x) => (
          <PhaseChip key={x.p.id} active={phase === x.p.id} onClick={() => setPhase(x.p.id)} label={x.p.short} title={`Phase ${x.p.id} · ${x.p.title} · Days ${x.first}–${x.last}`} colour={x.p.colour} count={`${x.done}/${x.total}`} complete={x.done === x.total} current={x.p.id === currentPhase} />
        ))}
      </div>

      {selected && (
        <div className={`rise mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 p-4 ${cardCls}`} style={{ ...st(2), borderLeft: `4px solid ${selected.p.colour}` }}>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">Phase {selected.p.id}{selected.p.id === currentPhase && " · you are here"}</p>
            <h2 className="text-[17px] font-bold text-ink">{selected.p.title}</h2>
            <p className="text-[12.5px] text-muted">Days {selected.first}–{selected.last} · {selected.total} lessons · {selected.p.topics.length} topics</p>
          </div>
          <div className="w-full sm:w-56">
            <div className="flex justify-between text-[12px] font-semibold text-ink-2"><span>{selected.done}/{selected.total} done</span><span>{Math.round((selected.done / selected.total) * 100)}%</span></div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-primary" style={{ width: `${(selected.done / selected.total) * 100}%` }} /></div>
          </div>
        </div>
      )}

      {list.length === 0 ? (
        <div className="mt-6"><EmptyState icon={<BookOpenText className="h-5 w-5" />} title="No lessons match" text="Try a different search, status or phase." /></div>
      ) : phase !== "all" ? (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{list.map(card)}</div>
      ) : (
        <div className="mt-4 space-y-3">
          {groups.length > 1 && (
            <div className="flex justify-end">
              <button onClick={() => setAll(!allOpen)} className="press rounded-lg px-2.5 py-1 text-[12.5px] font-semibold text-primary hover:bg-primary-soft">{allOpen ? "Collapse all" : "Expand all"}</button>
            </div>
          )}
          {groups.map((g) => {
            const x = statOf(g.id);
            if (!x) return null;
            const open = isOpen(g.id);
            return (
              <section key={g.id} className="[contain-intrinsic-size:auto_480px] [content-visibility:auto]">
                <button onClick={() => flip(g.id)} aria-expanded={open} className={`press flex w-full items-center gap-3 p-3.5 text-left ${cardCls} hover:border-primary-faint`} style={{ borderLeft: `4px solid ${x.p.colour}` }}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold text-ink"><span className="text-muted">Phase {x.p.id} · </span>{x.p.title}</p>
                    <p className="text-[12.5px] text-muted">
                      Days {x.first}–{x.last} · {filtering ? `${g.days.length} matching · ` : ""}{x.done}/{x.total} done
                      {x.p.id === currentPhase && <span className="ml-2 rounded bg-primary px-1.5 py-0.5 align-middle text-[10px] font-bold whitespace-nowrap text-white">YOU ARE HERE</span>}
                    </p>
                  </div>
                  <div className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-surface-2 sm:block"><div className="h-full rounded-full bg-primary" style={{ width: `${(x.done / x.total) * 100}%` }} /></div>
                  <ChevronDown className={`h-4 w-4 flex-none text-muted transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
                {open && <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{g.days.map(card)}</div>}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PhaseChip({ active, onClick, label, count, title, colour, complete, current }: { active: boolean; onClick: () => void; label: string; count: string; title?: string; colour?: string; complete?: boolean; current?: boolean }) {
  return (
    <button onClick={onClick} aria-pressed={active} title={title} className={`press inline-flex h-9 flex-none items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold whitespace-nowrap ${active ? "border-primary bg-primary text-white" : "border-line bg-surface text-ink-2 hover:border-primary-faint"}`}>
      {colour && <span className="h-2 w-2 rounded-full" style={{ background: active ? "currentColor" : colour }} />}
      {label}
      {current && !active && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="current phase" />}
      <span className={`text-[11.5px] font-medium ${active ? "text-white/80" : "text-muted"}`}>{complete ? <Check className="inline h-3.5 w-3.5" strokeWidth={3} /> : count}</span>
    </button>
  );
}

function LessonCard({ x, k, d, marked, onBookmark }: { x: PlanDay; k: number; d: Derived; marked: boolean; onBookmark: () => void }) {
  const done = d.done.has(x.day);
  const isToday = x.day === d.today;
  const missed = !done && x.day < d.today;
  const locked = d.isLocked(x.day);
  const solved = x.problems.filter((p) => d.solved.has(p.slug)).length;
  return (
    <div className={`rise lift relative flex flex-col p-4 ${cardCls} ${isToday ? "ring-2 ring-primary" : ""}`} style={st(Math.min(k, 12) * 0.6)}>
      <div className="flex items-center gap-2">
        <span className={`grid h-9 w-9 place-items-center rounded-xl text-[12px] font-bold ${done ? "bg-primary text-white" : isToday ? "bg-primary-soft text-primary ring-1 ring-primary" : missed ? "bg-rose-soft text-rose" : "bg-surface-2 text-ink-2 ring-1 ring-line"}`}>
          {done ? <Check className="h-4 w-4" strokeWidth={3} /> : x.day}
        </span>
        <div className="min-w-0 flex-1 text-[12px] text-muted">
          <span className="font-semibold text-ink-2">Day {x.day}</span> · {fmtShort(d.calendar[x.day - 1])}
          {isToday && <span className="ml-1.5 rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold text-white">TODAY</span>}
          {missed && <span className="ml-1.5 rounded bg-rose-soft px-1.5 py-0.5 text-[10px] font-bold text-rose">MISSED</span>}
        </div>
        <button onClick={onBookmark} aria-pressed={marked} aria-label={marked ? "Remove bookmark" : "Bookmark lesson"} className={`press grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-2 ${marked ? "text-primary" : "text-muted"}`}>
          <Bookmark className={`h-4 w-4 ${marked ? "fill-current" : ""}`} />
        </button>
      </div>
      {locked && <span className="absolute top-3 right-12 inline-flex items-center gap-1 rounded-md bg-amber-soft px-1.5 py-0.5 text-[10.5px] font-bold text-amber"><Lock className="h-3 w-3" />LOCKED</span>}
      <Link href={`/lessons/${x.day}`} className="mt-3 block flex-1" title={locked ? "Preview — complete your missed days to unlock" : undefined}>
        <span className="block text-[15px] leading-snug font-bold text-ink hover:text-primary">{x.topic.title}{x.topic.days > 1 && <span className="font-medium text-muted"> · part {x.part}/{x.topic.days}</span>}{x.sub && <span className="font-medium text-primary"> · split {x.sub.index}/{x.sub.of}</span>}{x.topic.custom && <span className="ml-1.5 rounded bg-primary-soft px-1.5 py-0.5 align-middle text-[10px] font-bold text-primary">CUSTOM</span>}</span>
        <span className="mt-1 line-clamp-2 text-[12.5px] text-muted">{x.concepts.join(" · ") || "Practice & revision day"}</span>
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-[12px] text-ink-2">
        <span className="rounded-md bg-surface-2 px-2 py-0.5 font-semibold">{x.phase.short}</span>
        <span>{level(x)}</span>
        <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{fmtMinutes(d.dayMinutes)}</span>
        <span className="ml-auto font-semibold">{solved}/{x.problems.length} solved</span>
      </div>
    </div>
  );
}

export default function LessonsPage() {
  return (
    <Suspense>
      <LessonsInner />
    </Suspense>
  );
}
