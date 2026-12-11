"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * The Progress page's charts. Kept in their own file so the chart library (~125 KB compressed,
 * the largest download in the app) loads after the page's numbers are already on screen.
 */
const tip = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--ink)" };
const axis = { fontSize: 11, fill: "var(--muted)" };

export function DailyHoursChart({ data }: { data: { day: string; hours: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ left: -20, right: 4 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="day" tick={axis} interval={1} tickLine={false} axisLine={false} />
        <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals />
        <Tooltip contentStyle={tip} cursor={{ fill: "var(--primary-soft)" }} formatter={(v) => [`${v} h`, "Studied"]} />
        <Bar dataKey="hours" fill="var(--primary)" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function WeeklyChart({ data }: { data: { week: string; lessons: number; solved: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ left: -20, right: 4 }}>
        <defs>
          <linearGradient id="gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4f46e5" stopOpacity={0.35} /><stop offset="1" stopColor="#4f46e5" stopOpacity={0} /></linearGradient>
        </defs>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="week" tick={axis} tickLine={false} axisLine={false} interval={2} />
        <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip contentStyle={tip} />
        <Area type="monotone" dataKey="lessons" name="Lessons" stroke="#4f46e5" strokeWidth={2.5} fill="url(#gl)" isAnimationActive={false} />
        <Area type="monotone" dataKey="solved" name="Problems solved" stroke="#a5b4fc" strokeWidth={2} fill="transparent" isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function DifficultyPie({ data, colors }: { data: { name: string; solved: number }[]; colors: string[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data.map((x) => ({ name: x.name, value: x.solved || 0.0001 }))} dataKey="value" innerRadius={52} outerRadius={78} paddingAngle={3} stroke="none" isAnimationActive={false}>
          {data.map((_, k) => <Cell key={k} fill={colors[k]} />)}
        </Pie>
        <Tooltip contentStyle={tip} formatter={(v) => [Math.round(Number(v)), "Solved"]} />
      </PieChart>
    </ResponsiveContainer>
  );
}
