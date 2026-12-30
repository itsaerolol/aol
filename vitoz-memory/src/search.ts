import type { Ledger, Note } from './ledger.ts';
import { allPlays } from './habits.ts';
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
  notes: Found[]; more: number;
  /** Active time in those days, by project, site and app. */
  time: { name: string; what: 'project' | 'site' | 'app'; ms: number; days: number; last: string }[]; active: number;
  songs: { song: string; artist: string; plays: number; last: number }[];
};

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const WEEK = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const noon = (t: number) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d; };
const back = (now: number, n: number) => dayKey(noon(now).getTime() - n * DAY);

/** Finds the days a question is about and takes those words out of it. Looks back, since a memory has no future. */
export function daysIn(question: string, now: number): { from: string | null; to: string | null; rest: string } {
  const q = ` ${question.toLowerCase().replace(/[’']s\b/g, '').replace(/[^\p{L}\p{N}/-]+/gu, ' ').trim()} `;
  const today = back(now, 0);
  const cut = (m: RegExpExecArray, from: string, to: string) => ({ from, to: to > today ? today : to, rest: `${q.slice(0, m.index)} ${q.slice(m.index + m[0].length)}`.trim() });
  const week = noon(now).getDay();
  const monday = (week + 6) % 7;
  let m: RegExpExecArray | null;
  if ((m = /\b(\d{4}-\d\d-\d\d)(?: (?:to|until|through) (\d{4}-\d\d-\d\d))?\b/.exec(q))) {
    const real = (k: string) => { try { dayRange(k); return true; } catch { return false; } };
    if (real(m[1]) && (!m[2] || real(m[2]))) return cut(m, m[1], m[2] ?? m[1]);
  }
  if ((m = /\b(?:last|past|previous) (\d{1,3}) days\b/.exec(q))) return cut(m, back(now, Math.max(0, +m[1] - 1)), today);
  if ((m = /\b(today|tonight|this (?:morning|afternoon|evening))\b/.exec(q))) return cut(m, today, today);
  if ((m = /\b(yesterday|last night)\b/.exec(q))) return cut(m, back(now, 1), back(now, 1));
  if ((m = /\bthis week\b/.exec(q))) return cut(m, back(now, monday), today);
  if ((m = /\blast week\b/.exec(q))) return cut(m, back(now, monday + 7), back(now, monday + 1));
  if ((m = /\b(this|last) month\b/.exec(q))) {
    const d = noon(now);
    const [y, mo] = [d.getFullYear(), d.getMonth() - (m[1] === 'last' ? 1 : 0)];
    return cut(m, dayKey(new Date(y, mo, 1, 12).getTime()), dayKey(new Date(y, mo + 1, 0, 12).getTime()));
  }
  // "may" and "march" are also plain words, so a month needs its number.
  const names = MONTHS.map((x) => `${x.slice(0, 3)}(?:${x.slice(3)})?`).join('|').replace('sep(?:tember)?', 'sept?(?:ember)?');
  if ((m = new RegExp(`\\b(?:on )?(${names}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?: (\\d{4})\\b)?`).exec(q)) || (m = new RegExp(`\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${names})\\b(?: (\\d{4})\\b)?`).exec(q))) {
    const [mon, n] = /^\d/.test(m[1]) ? [m[2], +m[1]] : [m[1], +m[2]];
    const month = MONTHS.findIndex((x) => x.startsWith(mon.slice(0, 3)));
    let d = new Date(m[3] ? +m[3] : noon(now).getFullYear(), month, n, 12);
    if (!m[3] && d.getTime() > now + DAY) d = new Date(d.getFullYear() - 1, month, n, 12);
    if (d.getDate() === n) return cut(m, dayKey(d.getTime()), dayKey(d.getTime()));
  }
  if ((m = new RegExp(`\\b(?:on )?(?:last |this )?(${WEEK.join('|')})\\b`).exec(q))) {
    const ago = ((week - WEEK.indexOf(m[1]) + 7) % 7) || 7;
    return cut(m, back(now, ago), back(now, ago));
  }
  return { from: null, to: null, rest: q.trim() };
}

/** Words that ask, not words to look for. */
const ASKING = new Set(('a an the and or of to in on at for from with by as is are was were be been it its this that these those i me my mine we our you your did do does done doing have has had '
  + 'what when where which who whom why how much many long often show tell find list give about any anything everything something all some there then than not no yes can could would should will just also '
  + 'work worked working spend spent spending time day days week month happened happen going go went get got most main more last make made use used using happen summary summarize remember memory note notes each every project projects app apps site sites').split(' '));
const MUSIC = /\b(listen(ed|ing)?( to)?|songs?|music|artists?|bands?|tracks?)\b/g;
const TIME = /\b(how (long|much time|many hours)|hours?|time)\b/;
/** Drops the endings that change from sentence to sentence, so "planning" finds "planned". */
export const stem = (w: string) => { const s = w.replace(/(ings?|ed|es|s|e)$/, ''); return s.length < 3 ? w : s.replace(/([^aeiouls])\1$/, '$1'); };
const words = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFKD').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);

const basisOf = (n: Note): Basis => (n.verdict === 'kept' ? 'yours' : n.proofs.length && n.proofs.every((p) => p.source === 'mic') ? 'heard' : 'read');
const PLACE = { mic: 'near your mic', pc: 'on a call' };

/** Looks through what is kept, with no AI. Everything it says is something already on the page. */
export function search(ledger: Ledger, question: string, now: number, over: { from?: string; to?: string; limit?: number } = {}): Answer {
  const asked = daysIn(question.slice(0, 500), now);
  const from = over.from ?? asked.from;
  const to = over.to ?? asked.to ?? (over.from ? dayKey(now) : null);
  const music = asked.rest.search(MUSIC) >= 0;
  const want = [...new Set(asked.rest.replace(MUSIC, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !ASKING.has(w)).map(stem))];
  const start = from ? dayRange(from)[0] : 0;
  const end = to ? dayRange(to)[1] : now + DAY;

  // A word is worth more when few notes have it.
  const all = ledger.notesIn(from ?? '0000-00-00', to ?? '9999-99-99').filter((n) => n.verdict !== 'rejected');
  const cards = all.map((n) => ({ n, text: words(n.text), side: [n.parts?.topic, n.parts?.where, ...(n.parts?.who ?? []), ...(n.parts?.things ?? []), ...n.proofs.flatMap((p) => [p.project, p.app, p.site])].flatMap(words), quote: n.proofs.flatMap((p) => words(p.quote)) }));
  const hits = (list: string[], w: string) => list.some((x) => x === w || (w.length >= 4 && x.startsWith(w)));
  const rare = new Map(want.map((w) => [w, Math.log(1 + (cards.length + 1) / (1 + cards.filter((c) => hits(c.text, w) || hits(c.side, w)).length))]));
  const scored = cards.map((c) => {
    let [score, found] = [0, 0];
    for (const w of want) {
      const s = hits(c.text, w) ? 3 : hits(c.side, w) ? 2 : hits(c.quote, w) ? 1 : 0;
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
    from, to,
    notes: best.slice(0, limit).map(({ n }) => ({ id: n.id, day: n.day, text: n.text, kind: n.kind, basis: basisOf(n), sources: n.proofs.slice(0, 3).map((p) => ({ at: p.start, where: p.source === 'screen' ? p.site ?? p.app ?? 'your screen' : PLACE[p.source] })) })),
    more: Math.max(0, best.length - limit),
    time: [...time.values()].map(({ on, ...t }) => ({ ...t, days: on.size })).filter((t) => t.ms >= 60_000).sort((a, b) => b.ms - a.ms).slice(0, 8), active: want.length && !TIME.test(question) ? 0 : active,
    songs: [...songs.values()].sort((a, b) => b.plays - a.plays || b.last - a.last).slice(0, 10),
  };
}
