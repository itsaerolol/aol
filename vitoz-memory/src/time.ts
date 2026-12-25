export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const hourOf = (t: number) => Math.floor(t / HOUR) * HOUR;

const two = (n: number) => String(n).padStart(2, '0');

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Local midnight to local midnight, so days with a clock change are 23 or 25 hours. */
export function dayRange(key: string): [number, number] {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(key);
  if (!m) throw new Error('bad day');
  const [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
  const start = new Date(y, mo, d);
  if (dayKey(start.getTime()) !== key) throw new Error('bad day');
  return [start.getTime(), new Date(y, mo, d + 1).getTime()];
}

/** The recorder writes RFC 3339. Older rows can hold plain UTC with a space. */
export function parseStamp(s: string): number {
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`;
  return Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
}

const minutes = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);

export function inQuietHours(q: { on: boolean; from: string; to: string }, t: number): boolean {
  if (!q.on) return false;
  const d = new Date(t);
  const now = d.getHours() * 60 + d.getMinutes();
  const [a, b] = [minutes(q.from), minutes(q.to)];
  return a < b ? now >= a && now < b : now >= a || now < b;
}
