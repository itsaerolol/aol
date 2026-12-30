import type { Ledger } from './ledger.ts';
import { allPlays } from './habits.ts';
import { DAY, dayKey, dayRange, HOUR, MIN } from './time.ts';

/** Something you tend to do. Counted by code from saved times, never by an AI, and only a guess until you say so. */
export type Pattern = {
  key: string; text: string;
  /** The days that show it, and how many days could have. */
  days: string[]; of: number;
};
export type Shown = Pattern & { verdict: '' | 'kept' | 'rejected'; now: boolean };

const WEEKS = 4;
/** Fewer separate days than this can be chance. */
export const LEAST = 3;
const MOSTLY = 0.6;
/** Music has to go with one project more than with the rest. */
const STANDS_OUT = 1.3;
/** How likely it may be that a pattern is only luck. Seven weekdays give luck seven tries. */
const LUCK = 0.02;
const LUCK_WEEKLY = 0.002;
/** Less than this on a day was only passing by. */
const ENOUGH = 20 * MIN;
/** The day turns while you sleep, not at midnight. */
const TURN = 5;

const PARTS = [['in the morning', 5, 12], ['in the afternoon', 12, 17], ['in the evening', 17, 22], ['late at night', 22, 29]] as const;
const partOf = (t: number) => { const h = new Date(t).getHours(); return PARTS.findIndex(([, a, b]) => (h < TURN ? h + 24 : h) >= a && (h < TURN ? h + 24 : h) < b); };
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const living = (t: number) => dayKey(new Date(t).setHours(new Date(t).getHours() - TURN));
const weekday = (key: string) => new Date(dayRange(key)[0]).getDay();
const clock = (min: number) => new Date(2026, 0, 1, 0, min).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const choose = (n: number, k: number) => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c; };
/** The chance of this many hits or more in n tries, when each one hits with chance p. */
export const luck = (hits: number, n: number, p: number) => { let s = 0; for (let k = hits; k <= n; k++) s += choose(n, k) * p ** k * (1 - p) ** (n - k); return s; };
/** The chance that this many of the days fall on one weekday, when they could fall on any. */
export const luckOf = (hits: number, here: number, did: number, all: number) => { let s = 0; for (let k = hits; k <= Math.min(here, did); k++) s += (choose(here, k) * choose(all - here, did - k)) / choose(all, did); return s; };

type Stretch = { start: number; end: number };
/** Cuts a stretch at each full hour, so every piece has one day and one part of the day. */
function* pieces(s: Stretch): Generator<Stretch> {
  for (let at = s.start; at < s.end;) {
    const next = Math.min(s.end, new Date(at).setMinutes(60, 0, 0));
    yield { start: at, end: next };
    at = next;
  }
}
/** Time of one thing, by day and by part of the day. */
type Use = Map<string, number[]>;
function count(use: Use, s: Stretch) {
  for (const p of pieces(s)) {
    const day = living(p.start);
    if (!use.has(day)) use.set(day, [0, 0, 0, 0]);
    use.get(day)![partOf(p.start)] += p.end - p.start;
  }
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const total = (use: Use) => [...use.values()].reduce((a, d) => a.map((x, i) => x + d[i]), [0, 0, 0, 0]);
const on = (use: Use, least = ENOUGH) => [...use].filter(([, d]) => sum(d) >= least).map(([k]) => k).sort();

export function patterns(ledger: Ledger, now: number): Pattern[] {
  // Today is not over, so it proves nothing yet.
  const to = dayRange(living(now))[0] + TURN * HOUR;
  const from = to - WEEKS * 7 * DAY;
  const blocks = ledger.blocks(from, to).filter((b) => b.kind === 'active').map((b) => ({ ...b, start: Math.max(b.start, from), end: Math.min(b.end, to) }));
  const all: Use = new Map();
  const projects = new Map<string, Use>();
  for (const b of blocks) {
    count(all, b);
    if (b.project) { if (!projects.has(b.project)) projects.set(b.project, new Map()); count(projects.get(b.project)!, b); }
  }
  const seen = on(all);
  if (seen.length < LEAST) return [];
  const usual = total(all).map((x) => x / sum(total(all)));

  const habits = ledger.habits(dayKey(from), dayKey(to));
  const plays = allPlays(habits, ledger.plays(from, to)).filter((p) => p.start >= from && p.start < to);
  const music: Use = new Map();
  const artists = new Map<string, Use>();
  for (const p of plays) {
    count(music, p);
    if (p.artist) { if (!artists.has(p.artist)) artists.set(p.artist, new Map()); count(artists.get(p.artist)!, p); }
  }
  const games = new Map<string, Use>();
  for (const d of habits) for (const g of d.games) {
    if (!games.has(g.name)) games.set(g.name, new Map());
    // Only the total and the ends are kept, so the time counts where the game began.
    count(games.get(g.name)!, { start: g.from, end: g.from + Math.min(g.ms, HOUR) });
  }

  const out: Pattern[] = [];
  const when = (key: string, use: Use, least: number, say: (part: string) => string, base = usual) => {
    const days = on(use, least);
    if (days.length < LEAST) return;
    const t = total(use);
    const best = t.indexOf(Math.max(...t));
    const fits = days.filter((k) => { const d = use.get(k)!; return d[best] === Math.max(...d); });
    if (fits.length >= LEAST && fits.length / days.length >= MOSTLY && t[best] / sum(t) >= MOSTLY && luck(fits.length, days.length, base[best]) <= LUCK) out.push({ key: `when:${key}:${best}`, text: say(PARTS[best][0]), days: fits, of: days.length });
  };
  const weekly = (key: string, use: Use, least: number, say: (day: string) => string) => {
    const days = on(use, least);
    const rate = (w: (n: number) => boolean) => { const could = seen.filter((k) => w(weekday(k))); return { could: could.length, did: could.filter((k) => days.includes(k)) }; };
    for (let w = 0; w < 7; w++) {
      const here = rate((n) => n === w);
      if (here.did.length >= LEAST && here.did.length / here.could >= 0.75 && luckOf(here.did.length, here.could, rate(() => true).did.length, seen.length) <= LUCK_WEEKLY) out.push({ key: `weekly:${key}:${w}`, text: say(WEEKDAYS[w]), days: here.did, of: here.could });
    }
  };
  // If you only use the PC in the evening, everything happens in the evening. That is said once, not for each thing.
  when('pc', all, ENOUGH, (p) => `You mostly use the PC ${p}.`, [0.3, 0.3, 0.3, 0.3]);
  for (const [name, use] of projects) {
    when(`project:${name}`, use, ENOUGH, (p) => `You mostly work on ${name} ${p}.`);
    weekly(`project:${name}`, use, ENOUGH, (d) => `You work on ${name} on ${d}.`);
  }
  for (const [name, use] of games) {
    when(`game:${name}`, use, 1, (p) => `You mostly play ${name} ${p}.`);
    weekly(`game:${name}`, use, 1, (d) => `You play ${name} on ${d}.`);
  }
  when('music', music, 10 * MIN, (p) => `You mostly listen to music ${p}.`);
  weekly('music', music, 10 * MIN, (d) => `You listen to music on ${d}.`);
  for (const [name, use] of artists) when(`artist:${name}`, use, 3 * MIN, (p) => `You mostly play ${name} ${p}.`);

  // Music that goes with one project, and not just music all day.
  const songs = [...plays].sort((a, b) => a.start - b.start);
  let first = 0;
  const heard = [...blocks].sort((a, b) => a.start - b.start).map((b) => {
    // Songs are short, so one that began six hours before is over.
    while (first < songs.length && songs[first].start < b.start - 6 * HOUR) first++;
    let ms = 0;
    for (let i = first; i < songs.length && songs[i].start < b.end; i++) ms += Math.max(0, Math.min(b.end, songs[i].end) - Math.max(b.start, songs[i].start));
    return { project: b.project, day: living(b.start), ms: b.end - b.start, music: Math.min(ms, b.end - b.start) };
  });
  const share = (list: typeof heard) => sum(list.map((b) => b.music)) / Math.max(1, sum(list.map((b) => b.ms)));
  const base = share(heard);
  if (base > 0) for (const [name, use] of projects) {
    const mine = Map.groupBy(heard.filter((b) => b.project === name), (b) => b.day);
    const days = on(use);
    const fits = days.filter((k) => share(mine.get(k) ?? []) >= 0.5);
    if (fits.length >= LEAST && fits.length / days.length >= MOSTLY && share([...mine.values()].flat()) >= base * STANDS_OUT) out.push({ key: `with:music:${name}`, text: `You play music while you work on ${name}.`, days: fits, of: days.length });
  }

  // When the day begins and ends. You turn the PC on, off and let it sleep, so those count. A time that the recorder set, like the end of quiet hours, says nothing about you.
  const dark = ledger.spans(from - DAY, to + DAY).filter((s) => s.state !== 'recording' && s.state !== 'locked' && s.state !== 'closed' && s.state !== 'off' && s.state !== 'asleep' && s.end - s.start >= 10 * MIN);
  const edge = (t: number, side: 'start' | 'end') => dark.some((s) => Math.abs((side === 'start' ? s.end : s.start) - t) <= 15 * MIN);
  const ends = new Map<string, Stretch>();
  for (const b of blocks) { const k = living(b.start); const e = ends.get(k); ends.set(k, e ? { start: Math.min(e.start, b.start), end: Math.max(e.end, b.end) } : { start: b.start, end: b.end }); }
  const minutes = (t: number, day: string) => Math.round((t - dayRange(day)[0]) / MIN);
  for (const [who, name, fits] of [['week', 'On weekdays', (n: number) => n > 0 && n < 6], ['weekend', 'On weekends', (n: number) => n === 0 || n === 6]] as const) for (const [side, say] of [['start', 'your day at the PC starts'], ['end', 'you leave the PC']] as const) {
    const list = seen.filter((k) => fits(weekday(k)) && !edge(ends.get(k)![side], side)).map((k) => ({ k, at: minutes(ends.get(k)![side], k) }));
    if (list.length < LEAST) continue;
    const mid = median(list.map((x) => x.at));
    const close = list.filter((x) => Math.abs(x.at - mid) <= 45);
    if (close.length >= LEAST && close.length / list.length >= 0.75) out.push({ key: `${side}:${who}`, text: `${name}, ${say} around ${clock(Math.round(median(close.map((x) => x.at)) / 15) * 15)}.`, days: close.map((x) => x.k), of: list.length });
  }
  return out.sort((a, b) => b.days.length / b.of * Math.log(1 + b.days.length) - a.days.length / a.of * Math.log(1 + a.days.length) || a.key.localeCompare(b.key));
}

const HALF = 12 * 60;
/** A time in the words can move. Your word holds for about that time, not for a very different one. */
function sameTime(a: string, b: string): boolean {
  const [x, y] = [a, b].map((t) => { const m = /around (\d+):(\d\d)\s(AM|PM)/.exec(t); return m ? (Number(m[1]) % 12) * 60 + Number(m[2]) + (m[3] === 'PM' ? HALF : 0) : null; });
  if (x === null || y === null) return true;
  const d = Math.abs(x - y);
  return Math.min(d, 2 * HALF - d) <= 45;
}

/** What the page shows: new guesses, the ones you agreed with, and never one you turned down. */
export function shown(ledger: Ledger, now: number): Shown[] {
  const said = ledger.patternWords();
  const found = patterns(ledger, now);
  for (const p of found) { const s = said.get(p.key); if (s && !sameTime(s.text, p.text)) said.delete(p.key); }
  const kept = [...said].filter(([, s]) => s.verdict === 'kept');
  return [
    ...kept.map(([key, s]) => { const f = found.find((p) => p.key === key); return { ...(f ?? { key, text: s.text, days: [], of: 0 }), verdict: 'kept' as const, now: !!f }; }),
    ...found.filter((p) => !said.has(p.key)).slice(0, 8).map((p) => ({ ...p, verdict: '' as const, now: true })),
  ];
}
