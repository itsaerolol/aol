import type { Ledger, Note } from './ledger.ts';
import { allPlays } from './habits.ts';
import { whereOf } from './trust.ts';
import { DAY, dayKey, dayRange } from './time.ts';

/** How sure an answer is. Only your own mark on a note makes it certain. */
export type Basis = 'yours' | 'heard' | 'read';
export type Found = {
  id: number; day: string; text: string; kind: Note['kind']; basis: Basis;
  /** Where and when the proof was, never the words on your screen. */
  sources: { at: number; where: string }[];
};
export type Answer = {
  /** The days that were searched, or null for all of them. */
  from: string | null; to: string | null;
  /** The question named a time that could not be read. */
  lost: boolean;
  notes: Found[]; more: number;
  /** Active time in those days, by project, site and app. */
  time: { name: string; what: 'project' | 'site' | 'app'; ms: number; days: number; last: string }[]; active: number;
  songs: { song: string; artist: string; plays: number; last: number }[];
};

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const WEEK = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const noon = (t: number) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d; };
const back = (now: number, n: number) => dayKey(noon(now).getTime() - n * DAY);

const real = (k: string) => { try { dayRange(k); return true; } catch { return false; } };
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, 'a couple of': 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const MANY = `\\d{1,3}|${Object.keys(COUNT).sort((a, b) => b.length - a.length).join('|')}`;
const many = (s: string) => COUNT[s] ?? Number(s);
// "may" and "march" are also plain words, so alone they need an "in" before them.
const NAMES = MONTHS.map((x) => `${x.slice(0, 3)}(?:${x.slice(3)})?`).join('|').replace('sep(?:tember)?', 'sept?(?:ember)?');
const monthOf = (s: string) => MONTHS.findIndex((x) => x.startsWith(s.slice(0, 3)));

type Days = [from: string, to: string] | null;
/** Each way to name a day. Every one gives real dates, or null when it is not one after all. */
const WAYS: [RegExp, (m: RegExpExecArray, now: number) => Days][] = [
  [/\b(\d{4}-\d\d-\d\d)\b/, (m) => (real(m[1]) ? [m[1], m[1]] : null)],
  [/\b(?:on )?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d\d))?\b/, (m, now) => date(now, +m[1] - 1, +m[2], m[3])],
  [new RegExp(`\\b(?:on )?(${NAMES}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?: (\\d{4})\\b)?`), (m, now) => date(now, monthOf(m[1]), +m[2], m[3])],
  [new RegExp(`\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${NAMES})\\b(?: (\\d{4})\\b)?`), (m, now) => date(now, monthOf(m[2]), +m[1], m[3])],
  [new RegExp(`\\b(?:in|during|since|last|this) (${NAMES})\\b(?: (\\d{4})\\b)?`), (m, now) => month(now, monthOf(m[1]), m[2])],
  [new RegExp(`\\b(${MONTHS.filter((x) => x !== 'may' && x !== 'march').join('|')})\\b(?: (\\d{4})\\b)?`), (m, now) => month(now, monthOf(m[1]), m[2])],
  [/\b(?:in|during|since) (20\d\d)\b/, (m) => [`${m[1]}-01-01`, `${m[1]}-12-31`]],
  [new RegExp(`\\b(?:the )?(?:last|past|previous) (${MANY}) (day|week|month)s?\\b`), (m, now) => [back(now, Math.max(0, many(m[1]) * { day: 1, week: 7, month: 30 }[m[2]]! - 1)), back(now, 0)]],
  [new RegExp(`\\b(${MANY}) days? ago\\b`), (m, now) => [back(now, many(m[1])), back(now, many(m[1]))]],
  [new RegExp(`\\b(${MANY}) weeks? ago\\b`), (m, now) => { const n = monday(now) + many(m[1]) * 7; return [back(now, n), back(now, n - 6)]; }],
  [new RegExp(`\\b(${MANY}) months? ago\\b`), (m, now) => { const d = noon(now); return whole(d.getFullYear(), d.getMonth() - many(m[1])); }],
  [/\b(?:the )?day before yesterday\b/, (_, now) => [back(now, 2), back(now, 2)]],
  [/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/, (_, now) => [back(now, 0), back(now, 0)]],
  [/\b(?:yesterday|last night)\b/, (_, now) => [back(now, 1), back(now, 1)]],
  [/\b(?:over |on )?(last |this |the |past )?weekend\b/, (m, now) => {
    // The one that runs now, or the last one that is over.
    const sat = (noon(now).getDay() + 1) % 7;
    const n = sat < 2 && m[1] === 'last ' ? sat + 7 : sat;
    return [back(now, n), back(now, n - 1)];
  }],
  [/\bthis week\b/, (_, now) => [back(now, monday(now)), back(now, 0)]],
  [/\b(?:the )?past (week|month)\b/, (m, now) => [back(now, m[1] === 'week' ? 6 : 29), back(now, 0)]],
  [/\b(?:last|previous) week\b/, (_, now) => [back(now, monday(now) + 7), back(now, monday(now) + 1)]],
  [/\b(this|last|previous) month\b/, (m, now) => { const d = noon(now); return whole(d.getFullYear(), d.getMonth() - (m[1] === 'this' ? 0 : 1)); }],
  [/\b(this|last|previous) year\b/, (m, now) => { const y = noon(now).getFullYear() - (m[1] === 'this' ? 0 : 1); return [`${y}-01-01`, `${y}-12-31`]; }],
  [new RegExp(`\\b(?:on )?(?:last |this )?(${WEEK.join('|')})s?\\b`), (m, now) => { const ago = ((noon(now).getDay() - WEEK.indexOf(m[1]) + 7) % 7) || 7; return [back(now, ago), back(now, ago)]; }],
];
const monday = (now: number) => (noon(now).getDay() + 6) % 7;
const whole = (y: number, mo: number): [string, string] => [dayKey(new Date(y, mo, 1, 12).getTime()), dayKey(new Date(y, mo + 1, 0, 12).getTime())];
/** Without a year, the last time that day came by. */
function date(now: number, mo: number, n: number, year?: string): Days {
  let d = new Date(year ? (year.length === 2 ? 2000 : 0) + Number(year) : noon(now).getFullYear(), mo, n, 12);
  if (!year && d.getTime() > now + DAY) d = new Date(d.getFullYear() - 1, mo, n, 12);
  return d.getDate() === n && d.getMonth() === mo ? [dayKey(d.getTime()), dayKey(d.getTime())] : null;
}
function month(now: number, mo: number, year?: string): Days {
  const d = noon(now);
  return whole(year ? +year : mo > d.getMonth() ? d.getFullYear() - 1 : d.getFullYear(), mo);
}
/** The first day that is named, and of two at the same place the longer one. */
function firstDays(q: string, now: number): { at: number; size: number; days: [string, string] } | null {
  let best: { at: number; size: number; days: [string, string] } | null = null;
  for (const [re, get] of WAYS) {
    const m = re.exec(q);
    if (!m || (best && (m.index > best.at || (m.index === best.at && m[0].length <= best.size)))) continue;
    const days = get(m, now);
    if (days) best = { at: m.index, size: m[0].length, days };
  }
  return best;
}
const LOST = new RegExp(`\\b(ago|weekends?|weekdays?|\\d+\\/\\d+|\\d{4}-\\d\\d?-\\d\\d?|(last|past|previous|next) (\\w+ )?(days?|weeks?|months?|years?)|${MONTHS.filter((x) => x !== 'may' && x !== 'march').join('|')})\\b`);

/** Finds the days a question is about and takes those words out of it. Looks back, since a memory has no future. */
export function daysIn(question: string, now: number): { from: string | null; to: string | null; rest: string;
  /** It names a time that could not be read, so nobody should think those days were searched. */
  lost?: boolean } {
  const q = ` ${question.normalize('NFC').toLowerCase().replace(/[’']s\b/g, '').replace(/[^\p{L}\p{N}/-]+/gu, ' ').trim()} `;
  const today = back(now, 0);
  const one = firstDays(q, now);
  if (!one) return { from: null, to: null, rest: q.trim(), ...(LOST.test(q) ? { lost: true } : {}) };
  let [from, to] = one.days;
  let [start, end] = [one.at, one.at + one.size];
  if (/\bsince $/.test(q.slice(0, start)) || q.startsWith('since ', start)) to = today;
  // "Monday to Wednesday" and "Monday and Tuesday" are one stretch.
  const link = /^ (to|until|till|through|and|or|-) /.exec(q.slice(end));
  const two = link && firstDays(q.slice(end + link[0].length), now);
  if (link && two?.at === 0) {
    if (two.days[0] < from) {
      // From Friday to Tuesday, asked on a Thursday, began the week before. "Friday and Tuesday" has no order.
      if (link[1] === 'and' || link[1] === 'or') [from, to] = [two.days[0], to];
      else { from = back(dayRange(from)[0] + DAY / 2, 7); to = two.days[1]; }
    } else to = two.days[1];
    end += link[0].length + two.size;
  }
  start -= (/ (from|between|since|on|in|during) $/.exec(q.slice(0, start))?.[0].length ?? 1) - 1;
  return { from, to: to > today ? today : to, rest: `${q.slice(0, start)} ${q.slice(end)}`.trim() };
}

/** Words that ask, not words to look for. */
const ASKING = new Set(('a an the and or of to in on at for from with by as is are was were be been it its this that these those i me my mine we our you your did do does done doing have has had '
  + 'what when where which who whom why how much many long often show tell find list give about any anything everything something all some there then than not no yes can could would should will just also '
  + 'work worked working spend spent spending time day days week month happened happen going go went get got most main more last make made use used using happen summary summarize remember memory note notes each every project projects app apps site sites hour hours minute minutes play plays played playing ago').split(' '));
const MUSIC = /\b(listen(ed|ing)?( to)?|songs?|music|artists?|bands?|tracks?)\b/g;
const TIME = /\b(how (long|much time|many hours)|hours?|time)\b/;
/** Drops the endings that change from sentence to sentence, so "planning" finds "planned". */
export const stem = (w: string) => { const s = w.replace(/(ings?|ed|es|s|e)$/, ''); return s.length < 3 ? w : s.replace(/([^aeiouls])\1$/, '$1'); };
/** Accents go, on both sides, so "Beyonce" finds "Beyoncé" and the other way around. */
const split = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const words = (s: string | null | undefined) => split(s).map(stem);

const basisOf = (n: Note): Basis => (n.verdict === 'kept' ? 'yours' : n.proofs.length && n.proofs.every((p) => p.source === 'mic') ? 'heard' : 'read');
const PLACE = { mic: 'near your mic', pc: 'on a call' };

/** Looks through what is kept, with no AI. Everything it says is something already on the page. */
export function search(ledger: Ledger, question: string, now: number, over: { from?: string; to?: string; limit?: number;
  /** For other tools. A hit on a quote would tell them which words are in it. */
  noQuotes?: boolean } = {}): Answer {
  const asked = daysIn(question.slice(0, 500), now);
  const from = over.from ?? asked.from;
  const to = over.to ?? asked.to ?? (over.from ? dayKey(now) : null);
  const music = asked.rest.search(MUSIC) >= 0;
  const want = [...new Set(split(asked.rest.replace(MUSIC, ' ')).filter((w) => w.length > 1 && !ASKING.has(w)).map(stem))];
  const start = from ? dayRange(from)[0] : 0;
  const end = to ? dayRange(to)[1] : now + DAY;

  // A word is worth more when few notes have it.
  const all = ledger.notesIn(from ?? '0000-00-00', to ?? '9999-99-99').filter((n) => n.verdict === 'kept' || (n.verdict !== 'rejected' && (!n.trust || whereOf(n.trust.score) === 'in')));
  const cards = all.map((n) => ({ n, text: words(n.text), side: [n.parts?.topic, n.parts?.where, ...(n.parts?.who ?? []), ...(n.parts?.things ?? []), ...n.proofs.flatMap((p) => [p.project, p.app, p.site])].flatMap(words), quote: n.proofs.flatMap((p) => words(p.quote)) }));
  const hits = (list: string[], w: string) => list.some((x) => x === w || (w.length >= 4 && x.startsWith(w)));
  const rare = new Map(want.map((w) => [w, Math.log(1 + (cards.length + 1) / (1 + cards.filter((c) => hits(c.text, w) || hits(c.side, w)).length))]));
  const scored = cards.map((c) => {
    let [score, found] = [0, 0];
    for (const w of want) {
      const s = hits(c.text, w) ? 3 : hits(c.side, w) ? 2 : !over.noQuotes && hits(c.quote, w) ? 1 : 0;
      if (s) { found++; score += s * rare.get(w)!; }
    }
    return { n: c.n, score: score * (found / Math.max(1, want.length)) };
  });
  // With nothing left to look for, the question is about the days themselves.
  const fit = want.length ? scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || b.n.day.localeCompare(a.n.day))
    : from && !music ? scored.sort((a, b) => a.n.day.localeCompare(b.n.day) || (a.n.proofs[0]?.start ?? 0) - (b.n.proofs[0]?.start ?? 0)) : [];
  const best = want.length ? fit.filter((s) => s.score >= fit[0].score * 0.34) : fit;
  const limit = over.limit ?? 20;

  const time = new Map<string, Answer['time'][number] & { on: Set<string> }>();
  let active = 0;
  for (const b of want.length || from ? ledger.blocks(start, end) : []) {
    if (b.kind !== 'active') continue;
    const ms = Math.min(b.end, end) - Math.max(b.start, start);
    active += ms;
    for (const [what, name] of [['project', b.project], ['site', b.site], ['app', b.app]] as const) {
      if (!name) continue;
      if (want.length ? !want.every((w) => hits(words(name), w)) : what !== 'project' && (b.project || (what === 'app' && b.site))) continue;
      const key = `${what} ${name}`;
      const t = time.get(key) ?? { name, what, ms: 0, days: 0, last: '', on: new Set<string>() };
      t.ms += ms;
      t.last = dayKey(b.start);
      t.on.add(t.last);
      time.set(key, t);
    }
  }

  const songs = new Map<string, Answer['songs'][number]>();
  if (music || want.length) for (const p of allPlays(ledger.habits(dayKey(start), dayKey(end)), ledger.plays(start, end)).filter((p) => p.start >= start && p.start < end)) {
    if (want.length && !want.every((w) => hits([...words(p.song), ...words(p.artist)], w))) continue;
    const key = `${p.artist}\n${p.song}`.toLowerCase();
    const s = songs.get(key) ?? { song: p.song, artist: p.artist, plays: 0, last: 0 };
    s.plays++;
    s.last = Math.max(s.last, p.start);
    songs.set(key, s);
  }
  return {
    from, to, lost: !!asked.lost && !from,
    notes: best.slice(0, limit).map(({ n }) => ({ id: n.id, day: n.day, text: n.text, kind: n.kind, basis: basisOf(n), sources: n.proofs.slice(0, 3).map((p) => ({ at: p.start, where: p.source === 'screen' ? p.site ?? p.app ?? 'your screen' : PLACE[p.source] })) })),
    more: Math.max(0, best.length - limit),
    time: [...time.values()].map(({ on, ...t }) => ({ ...t, days: on.size })).filter((t) => t.ms >= 60_000).sort((a, b) => b.ms - a.ms).slice(0, 8), active: want.length && !TIME.test(question) ? 0 : active,
    songs: [...songs.values()].sort((a, b) => b.plays - a.plays || b.last - a.last).slice(0, 10),
  };
}
