import type { Config } from './config.ts';
import { habits, keep } from './habits.ts';
import { openRaw } from './ingest.ts';
import type { Ledger } from './ledger.ts';
import { DAY, dayKey, dayRange, HOUR, parseStamp } from './time.ts';

/** Late speech text can land for a while after midnight. */
const SETTLE = 2 * HOUR;

function firstRaw(config: Config): number | null {
  const raw = openRaw(config.rawDir);
  if (!raw) return null;
  try {
    const t = (raw.prepare('SELECT MIN(timestamp) AS t FROM frames').get() as any)?.t;
    return t ? parseStamp(t) : null;
  } finally { raw.close(); }
}

/** Counts music, talk and typing for each day. Code does this, so it needs no AI and no notes. */
export async function countDays(ledger: Ledger, config: Config, now: number): Promise<number> {
  const first = firstRaw(config);
  if (first === null) return 0;
  let counted = 0;
  for (let at = dayRange(dayKey(first))[0]; at <= now;) {
    const key = dayKey(at);
    const [from, to] = dayRange(key);
    at = to;
    const have = ledger.habits(key, key)[0];
    // A finished day is counted once. A day that is being deleted would only come out smaller.
    if (have?.whole || (have && from < first && now - from >= config.rawDays * DAY)) continue;
    const h = habits(config, from, Math.min(to, now));
    if (h) { ledger.saveHabits(key, { ...keep(key, h), whole: now >= to + SETTLE }); counted++; }
    await new Promise((r) => setImmediate(r));
  }
  return counted;
}
