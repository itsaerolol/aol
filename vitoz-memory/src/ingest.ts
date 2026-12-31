import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Block, Ledger, Span, Talk } from './ledger.ts';
import { appName, isBlocked, Projects, siteOf } from './classify.ts';
import { HOUR, hourOf, MIN, parseStamp, SEC } from './time.ts';

/** The recorder saves at least every 30 s, or every 2 min to save power. Longer than this means it saw nothing. */
export const MAX_FRAME = 150 * SEC;
/** This long with no click, key, scroll or movement on screen counts as away. */
export const AWAY_AFTER = 10 * MIN;
const MARGIN = AWAY_AFTER + MAX_FRAME;
/** Late rows can still land in an hour this long after it ends. */
const SETTLE = 15 * MIN;

type Raw = {
  timestamp: string; app_name: string | null; window_name: string | null; browser_url: string | null;
  capture_trigger: string | null; document_path: string | null;
};
export type Frame = {
  t: number; idle: boolean; hidden: boolean; app: string; site: string | null; project: string | null; title: string | null;
};

const iso = (t: number) => new Date(t).toISOString().replace('Z', '');

export function openRaw(rawDir: string): DatabaseSync | null {
  const path = join(rawDir, 'db.sqlite');
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec('PRAGMA busy_timeout=5000');
  return db;
}

export function readFrames(raw: DatabaseSync, from: number, to: number, config: Config, projects: Projects): Frame[] {
  const rows = raw.prepare(`SELECT timestamp, app_name, window_name, browser_url, capture_trigger, document_path FROM frames
    WHERE timestamp >= ? AND timestamp < ? AND COALESCE(focused, 1) = 1 ORDER BY timestamp, id`)
    .all(iso(from), iso(to)) as unknown as Raw[];
  return rows.map((r) => {
    const title = (r.window_name ?? '').trim();
    const app = appName(r.app_name, title);
    const site = siteOf(r.browser_url);
    const hidden = isBlocked(config, `${app} ${r.app_name ?? ''}`, title, site);
    return {
      t: parseStamp(r.timestamp), idle: r.capture_trigger === 'idle', hidden, app, site: hidden ? null : site,
      project: hidden ? null : projects.find({ app, title, url: r.browser_url, path: r.document_path }),
      title: hidden ? null : title.slice(0, 200) || null,
    };
  }).filter((f) => Number.isFinite(f.t));
}

/** Marks frames that belong to a long quiet run. The run may start or end outside the hour being written. */
export function awayFrames(frames: Frame[]): Set<Frame> {
  const away = new Set<Frame>();
  let run: Frame[] = [];
  const flush = () => {
    if (run.length > 1 && run[run.length - 1].t - run[0].t >= AWAY_AFTER) run.forEach((f) => away.add(f));
    run = [];
  };
  for (const f of frames) {
    if (!f.idle || (run.length && f.t - run[run.length - 1].t > MAX_FRAME)) flush();
    if (f.idle) run.push(f);
  }
  flush();
  return away;
}

/** Turns snapshots into stretches of time. Nothing counts past the moment the recorder stopped. */
export function toBlocks(frames: Frame[], from: number, to: number, stops: Span[]): Block[] {
  const away = awayFrames(frames);
  const out: Block[] = [];
  let titles = new Map<string, number>();
  const settle = () => {
    const last = out[out.length - 1];
    if (last && titles.size) last.title = [...titles].sort((a, b) => b[1] - a[1])[0][0];
    titles = new Map();
  };
  frames.forEach((f, i) => {
    if (f.hidden) return;
    let end = Math.min(frames[i + 1]?.t ?? Infinity, f.t + MAX_FRAME);
    const stop = stops.find((s) => s.end > f.t && s.start < end);
    if (stop) end = Math.max(f.t, stop.start);
    const [s, e] = [Math.max(f.t, from), Math.min(end, to)];
    if (e <= s) return;
    const kind = away.has(f) ? 'away' : 'active';
    const last = out[out.length - 1];
    const same = last && last.end === s && last.kind === kind && last.app === f.app && last.site === f.site && last.project === f.project;
    if (same) last.end = e;
    else {
      settle();
      out.push({ start: s, end: e, kind, app: f.app, site: f.site, project: f.project, title: null });
    }
    if (f.title) titles.set(f.title, (titles.get(f.title) ?? 0) + e - s);
  });
  settle();
  return out;
}

export function merge(parts: [number, number][], gap = 0): [number, number][] {
  const out: [number, number][] = [];
  for (const [s, e] of parts.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + gap) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

function readTalk(raw: DatabaseSync, from: number, to: number): Talk[] {
  const rows = raw.prepare(`SELECT timestamp, is_input_device AS mic, start_time AS s, end_time AS e, length(transcription) AS n
    FROM audio_transcriptions WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp`).all(iso(from - MIN), iso(to)) as any[];
  const parts = { mic: [] as [number, number][], pc: [] as [number, number][] };
  for (const r of rows) {
    const at = parseStamp(r.timestamp);
    const begin = at + (r.s ?? 0) * SEC;
    const length = r.e != null && r.s != null ? (r.e - r.s) * SEC : (r.n / 15) * SEC;
    const part: [number, number] = [Math.max(begin, from), Math.min(begin + Math.min(Math.max(length, 0), MIN), to)];
    parts[r.mic ? 'mic' : 'pc'].push(part);
  }
  return (['mic', 'pc'] as const).flatMap((source) => merge(parts[source], 2 * SEC).map(([start, end]) => ({ start, end, source })));
}

export type IngestResult = { hours: number; behind: number };

/**
 * Reads the day one hour at a time. An hour is wiped and rewritten in one step, so running it twice changes nothing
 * and a crash halfway loses nothing. The cursor only moves once an hour is saved and settled.
 */
export async function ingest(ledger: Ledger, config: Config, now: number, maxHours = 48): Promise<IngestResult> {
  const raw = openRaw(config.rawDir);
  if (!raw) return { hours: 0, behind: 0 };
  try {
    const saved = Number(ledger.get('cursor')) || 0;
    const first = (raw.prepare('SELECT MIN(timestamp) AS t FROM frames').get() as any)?.t as string | null;
    if (!first) return { hours: 0, behind: 0 };
    const projects = new Projects(config.projects, config.projectRoots);
    let hour = Math.max(saved, hourOf(parseStamp(first)));
    let hours = 0;
    for (; hour <= now && hours < maxHours; hour += HOUR, hours++) {
      const end = hour + HOUR;
      const frames = readFrames(raw, hour - MARGIN, Math.min(end + MARGIN, now), config, projects);
      const stops = ledger.spans(hour - MARGIN, end + MARGIN).filter((s) => !['recording', 'starting'].includes(s.state));
      const blocks = toBlocks(frames, hour, Math.min(end, now), stops);
      const talk = readTalk(raw, hour, end);
      ledger.tx(() => {
        ledger.replaceHour(hour, blocks, talk);
        if (now >= end + SETTLE) ledger.set('cursor', String(end));
      });
      await new Promise((r) => setImmediate(r));
    }
    ledger.set('ingested', String(now));
    ledger.forgetTitles(now, config.rawDays);
    return { hours, behind: Math.max(0, Math.ceil((now - hour) / HOUR)) };
  } finally {
    raw.close();
  }
}
