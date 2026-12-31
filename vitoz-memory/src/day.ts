import type { Block, Ledger, Span, State } from './ledger.ts';
import { gameNames } from './games.ts';
import { merge } from './ingest.ts';
import { dayKey, dayRange, MIN } from './time.ts';

export type Segment = {
  start: number; end: number; kind: 'active' | 'away' | 'gap'; label: string; detail: string | null; state?: State;
  apps?: { name: string; ms: number }[];
};
export type Total = { name: string; ms: number };

const SMALL = 3 * MIN;
/** Shorter holes are the normal pause between two snapshots. */
const HOLE = MIN;

const REASONS: Record<State, string> = {
  recording: 'Nothing to save', locked: 'Screen locked', starting: 'Recorder starting', restarting: 'Recorder restarting',
  attention: 'Recorder not working', paused: 'Paused by you', quiet: 'Quiet hours', asleep: 'PC asleep', off: 'PC off',
  closed: 'PC off or Vitoz closed',
};
const HIDDEN = 'A blocked or private window was in front, or the screen could not be read.';

const label = (b: Block) => b.project ?? b.site ?? b.app;
const add = (m: Map<string, number>, k: string | null, ms: number) => { if (k) m.set(k, (m.get(k) ?? 0) + ms); };
const ranked = (m: Map<string, number>): Total[] =>
  [...m].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));

type Draft = { start: number; end: number; kind: 'active' | 'away'; parts: Block[]; label: string };

function relabel(d: Draft) {
  const by = new Map<string, number>();
  for (const p of d.parts) add(by, label(p), p.end - p.start);
  d.label = d.kind === 'away' ? 'Away' : ranked(by)[0].name;
}

/** Folds quick detours into the work around them, so a day reads as stretches and not as every alt tab. */
function stretches(blocks: Block[]): Draft[] {
  const list: Draft[] = blocks.map((b) => ({ start: b.start, end: b.end, kind: b.kind, parts: [b], label: b.kind === 'away' ? 'Away' : label(b) }));
  const joined = (a?: Draft, b?: Draft) => !!a && !!b && a.kind === b.kind && b.start - a.end <= HOLE;
  const fuse = (i: number) => {
    const [a, b] = [list[i], list[i + 1]];
    a.end = b.end;
    a.parts.push(...b.parts);
    list.splice(i + 1, 1);
    relabel(a);
  };
  const same = () => { for (let i = list.length - 2; i >= 0; i--) if (joined(list[i], list[i + 1]) && list[i].label === list[i + 1].label) fuse(i); };
  same();
  for (;;) {
    let pick = -1;
    for (let i = 0; i < list.length; i++) {
      const d = list[i].end - list[i].start;
      if (d < SMALL && (joined(list[i - 1], list[i]) || joined(list[i], list[i + 1])) && (pick < 0 || d < list[pick].end - list[pick].start)) pick = i;
    }
    if (pick < 0) break;
    const [before, after] = [joined(list[pick - 1], list[pick]), joined(list[pick], list[pick + 1])];
    const size = (d: Draft) => d.end - d.start;
    fuse(before && (!after || size(list[pick - 1]) >= size(list[pick + 1])) ? pick - 1 : pick);
    same();
  }
  return list;
}

/** Every minute of the day so far, either used, away, or missing with a reason. */
export function buildDay(ledger: Ledger, key: string, now: number) {
  const [from, dayEnd] = dayRange(key);
  const to = Math.min(dayEnd, now);
  const clip = <T extends { start: number; end: number }>(xs: T[]) =>
    xs.map((x) => ({ ...x, start: Math.max(x.start, from), end: Math.min(x.end, to) })).filter((x) => x.end > x.start);
  const blocks = clip(ledger.blocks(from, to));
  const spans = clip(ledger.spans(from, to));
  const talk = clip(ledger.talk(from, to));

  const segments: Segment[] = stretches(blocks).map((d) => {
    const apps = new Map<string, number>();
    for (const p of d.parts) add(apps, p.site ?? p.app, p.end - p.start);
    const longest = [...d.parts].sort((a, b) => b.end - b.start - (a.end - a.start)).find((p) => p.title);
    return {
      start: d.start, end: d.end, kind: d.kind, label: d.label,
      detail: d.kind === 'away' ? 'Screen on, nobody using it' : longest?.title ?? null,
      apps: d.kind === 'away' ? [] : ranked(apps).slice(0, 3),
    };
  });

  const since = ledger.firstDay() ?? now;
  const gaps: Segment[] = [];
  let at = from;
  for (const s of [...segments, { start: to, end: to } as Segment]) {
    if (s.start - at > HOLE) gaps.push(...explain(at, s.start, spans, since));
    at = Math.max(at, s.end);
  }
  const all = [...segments, ...gaps].sort((a, b) => a.start - b.start);

  const [apps, sites, projects, games] = [new Map(), new Map(), new Map(), new Map()] as Map<string, number>[];
  const known = gameNames(ledger);
  let active = 0;
  let away = 0;
  for (const b of blocks) {
    const ms = b.end - b.start;
    if (b.kind === 'away') { away += ms; continue; }
    active += ms;
    add(apps, b.app, ms);
    if (known.has(b.app)) add(games, b.app, ms);
    add(sites, b.site, ms);
    add(projects, b.project, ms);
  }
  const spoken = (source: string) => merge(talk.filter((t) => t.source === source).map((t) => [t.start, t.end])).reduce((n, [s, e]) => n + e - s, 0);
  return {
    day: key, start: from, end: dayEnd, now: to, segments: all,
    totals: {
      active, away, missing: gaps.reduce((n, g) => n + g.end - g.start, 0), mic: spoken('mic'), pc: spoken('pc'),
      apps: ranked(apps), sites: ranked(sites), projects: ranked(projects), games: ranked(games),
    },
  };
}

function explain(from: number, to: number, spans: Span[], since: number): Segment[] {
  const out: Segment[] = [];
  const push = (start: number, end: number, state: State | null, detail: string | null) => {
    if (end <= start) return;
    const text = state === 'closed' && detail ? 'Vitoz was closed' : state ? REASONS[state] : 'Before Vitoz was set up';
    const why = state === 'recording' ? HIDDEN : detail;
    const last = out[out.length - 1];
    if (last && last.label === text && last.detail === why) last.end = end;
    else out.push({ start, end, kind: 'gap', label: text, detail: why, state: state ?? 'closed' });
  };
  const unknown = (start: number, end: number) => {
    push(start, Math.min(end, since), null, null);
    push(Math.max(start, since), end, 'closed', null);
  };
  let at = from;
  for (const s of spans) {
    if (s.end <= from || s.start >= to) continue;
    unknown(at, s.start);
    push(Math.max(s.start, from), Math.min(s.end, to), s.state, s.detail);
    at = Math.max(at, Math.min(s.end, to));
  }
  // The last few seconds are only the wait for the next heartbeat.
  if (out.length && to - at < HOLE) out[out.length - 1].end = to;
  else unknown(at, to);
  // A few seconds of restarting inside an hour of quiet is noise.
  return out.filter((g) => g.end - g.start >= 5000 || out.length === 1);
}

export function buildDays(ledger: Ledger, now: number, count = 14) {
  const first = ledger.firstDay();
  const days = [];
  let [from] = dayRange(dayKey(now));
  for (let i = 0; i < count; i++) {
    const key = dayKey(from);
    if (first !== null && dayRange(key)[1] <= first) break;
    let active = 0;
    for (const b of ledger.blocks(from, dayRange(key)[1])) if (b.kind === 'active') active += b.end - b.start;
    days.push({ day: key, active });
    from = dayRange(dayKey(from - 1))[0];
  }
  return days;
}
