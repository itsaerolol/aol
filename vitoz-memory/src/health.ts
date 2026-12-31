import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { openRaw } from './ingest.ts';
import type { Ledger, State } from './ledger.ts';
import { CLOSED_BY } from './recorder.ts';
import { DAY, dayKey, dayRange, MIN, parseStamp } from './time.ts';

/** The recorder cleans up once in a while, not on the minute. A day late is fine. More is not. */
const GRACE = DAY;
const RECORDING = /\.(jpe?g|png|mp4|webm|mkv|wav|m4a|mp3|flac|ogg)$/i;

/** The oldest thing the recorder still has. Asks the data itself, not the recorder's word for it. */
export function oldestRaw(config: Config): number | null {
  const raw = openRaw(config.rawDir);
  if (!raw) return null;
  try {
    const first = (t: string) => { if (!raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)) return NaN; const r = raw.prepare(`SELECT MIN(timestamp) AS t FROM ${t}`).get() as { t: string | null }; return r.t ? parseStamp(r.t) : NaN; };
    const all = [first('frames'), first('audio_transcriptions')].filter(Number.isFinite);
    return all.length ? Math.min(...all) : null;
  } finally { raw.close(); }
}

/** Deletes pictures, sound and video that outlived the limit, in case the recorder's own cleanup missed them. */
export function sweepOld(config: Config, now: number): number {
  let gone = 0;
  const walk = (dir: string, deep: number) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, f.name);
      // A link could lead out of this folder, so it is never followed.
      if (f.isDirectory() && deep < 4) walk(path, deep + 1);
      else if (f.isFile() && RECORDING.test(f.name)) {
        try { if (now - statSync(path).mtimeMs > config.rawDays * DAY + GRACE) { rmSync(path); gone++; } } catch { /* in use, next time */ }
      }
    }
  };
  walk(join(config.rawDir, 'data'), 0);
  return gone;
}

export type Start = { at: number; signedIn: number | null; away: number };
export type Line = { ok: boolean | null; name: string; text: string };

const clock = (t: number) => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const date = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const long = (ms: number) => { const m = Math.round(ms / MIN); return ms < MIN ? `${Math.max(1, Math.round(ms / 1000))} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

/** Closed while you were signed in, so it was not the PC. Anything under two minutes is an update or a restart. */
export const cutOff = (ledger: Ledger, from: number, to: number) => ledger.spans(from, to).filter((s) => s.state === 'closed' && s.detail === CLOSED_BY && s.end - s.start > 2 * MIN);

/** A few lines that say if the recorder can be trusted, each one measured. Null means not known yet. */
export function health(ledger: Ledger, config: Config, now: number, live: { state: State; retention: boolean | null }): Line[] {
  const out: Line[] = [];
  const start: Start | null = JSON.parse(ledger.get('start') ?? 'null');
  const from = now - 7 * DAY;

  if (start?.signedIn && start.signedIn <= start.at) {
    const after = start.at - start.signedIn;
    // Nothing ran between the last recording and signing in, so the start at sign-in did not happen.
    if (after >= 10 * MIN && start.at - start.away < start.signedIn) out.push({ ok: false, name: 'Starts by itself', text: `It opened ${long(after)} after you signed in, ${clock(start.at)}.` });
    else if (after < 10 * MIN) out.push({ ok: true, name: 'Starts by itself', text: `Last time ${long(after)} after you signed in, ${clock(start.at)}.` });
    // Opened hours after signing in means an update or a comeback, which says nothing about signing in.
    else out.push({ ok: null, name: 'Starts by itself', text: `Not seen yet. It last opened ${clock(start.at)}, long after you signed in.` });
  } else out.push({ ok: null, name: 'Starts by itself', text: 'Not seen yet.' });

  const cuts = cutOff(ledger, from, now);
  const lost = cuts.reduce((n, s) => n + s.end - s.start, 0);
  out.push(cuts.length ? { ok: false, name: 'Stays open', text: `Something closed it ${cuts.length === 1 ? 'once' : `${cuts.length} times`} in the last week, for ${long(lost)} in all. The last time was ${clock(cuts.at(-1)!.start)}.` }
    : start?.signedIn ? { ok: true, name: 'Stays open', text: 'Nothing closed it in the last week.' } : { ok: null, name: 'Stays open', text: 'Windows has not said yet when you signed in.' });

  const oldest = oldestRaw(config);
  const limit = config.rawDays * DAY + GRACE;
  if (oldest === null) out.push({ ok: null, name: 'Deletes raw data', text: 'There is no raw data yet.' });
  else if (now - oldest > limit) out.push({ ok: false, name: 'Deletes raw data', text: `Raw data from ${date(oldest)} is still here. It should leave after ${config.rawDays} days.` });
  else if ((ledger.firstDay() ?? now) < now - limit) out.push({ ok: true, name: 'Deletes raw data', text: `The oldest is from ${date(oldest)}, within the ${config.rawDays} days.` });
  else out.push({ ok: live.retention === false ? false : null, name: 'Deletes raw data', text: `Nothing is ${config.rawDays} days old yet. The first of it leaves around ${date(oldest + config.rawDays * DAY)}.` });

  // The last whole day: every minute is recorded, or has a reason.
  const key = dayKey(dayRange(dayKey(now))[0] - 12 * 60 * MIN);
  const [a, b] = dayRange(key);
  const clip = (s: { start: number; end: number }) => Math.max(0, Math.min(s.end, b) - Math.max(s.start, a));
  const known = ledger.spans(a, b);
  if (known.length) {
    const bad = known.filter((s) => s.state === 'closed' || s.state === 'attention').reduce((n, s) => n + clip(s), 0);
    const on = known.filter((s) => s.state === 'recording' || s.state === 'locked').reduce((n, s) => n + clip(s), 0);
    out.push({ ok: bad < 5 * MIN, name: 'Yesterday', text: `${long(on)} recorded. ${bad < 5 * MIN ? 'Every gap has a reason.' : `${long(bad)} went missing with no good reason.`}` });
  }
  return out;
}
