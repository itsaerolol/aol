import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Config } from './config.ts';
import { appName, isBlocked, Projects, siteOf } from './classify.ts';
import { MAX_FRAME, openRaw } from './ingest.ts';
import { HOUR, MIN, parseStamp, SEC } from './time.ts';

export type Source = 'screen' | 'mic' | 'pc';
/** One thing that happened, with the exact words that prove it. The AI sees nothing else. */
export type Item = {
  start: number; end: number; ms: number; source: Source; app: string | null; site: string | null;
  project: string | null; title: string | null; text: string;
  /** When each line of the text was first seen. */
  seen?: number[];
};

const ITEM_CHARS = 1500;
/** Small parts. A small model reading a long page notices only the first few things. */
export const PART_CHARS = 4500;
const PART_ITEMS = 8;
const MAX_PARTS = 90;
/** A window seen for less than this was only passed through. */
const GLANCE = 15 * SEC;

const iso = (t: number) => new Date(t).toISOString().replace('Z', '');
export const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const luhn = (d: string) => [...d].reverse().reduce((n, c, i) => { const x = +c * (i % 2 ? 2 : 1); return n + (x > 9 ? x - 9 : x); }, 0) % 10 === 0;

/** Secrets never reach the AI, so they can never end up in a note. */
export function scrub(s: string): string {
  return s
    .replace(/\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[a-z]|AKIA|AIza|eyJ|SG\.|npm)[-_A-Za-z0-9.]{12,}/g, '[hidden]')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[hidden]')
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[hidden]' : m))
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[hidden]')
    .replace(/(\b(?:passwords?|passcode|passphrase|passwd|secret|api[ _-]?key|access[ _-]?token|pin)\s*(?:is|[:=])\s*)\S+/gi, '$1[hidden]')
    .replace(/(\b(?:(?:verification|security|login|log[- ]?in|sign[- ]?in|one[- ]time|access|confirmation)\s+(?:code|pin)|otp|code is)\b[^.\n]{0,30}?)\b\d{3}[- ]?\d{1,5}\b/gi, '$1[hidden]');
}

/** Another monitor can show a private window. If a snapshot mentions one at all, its text is left out. */
function touchesPrivate(config: Config, text: string): boolean {
  const t = text.toLowerCase();
  return config.blockedWindows.some((w) => { const p = w.trim().toLowerCase(); return p.length >= 4 && !p.includes('::') && t.includes(p); })
    || config.blockedSites.some((s) => { const i = t.indexOf(s); return i >= 0 && !/[a-z0-9-]/.test(t[i - 1] ?? ' ') && !/[a-z0-9-]/.test(t[i + s.length] ?? ' '); });
}

// Short lines are mostly menus, but "Order confirmed", "You: yes" and the address after a git push say a lot.
const SHORT = /^you: \S|^to \S+[:/]\S+\.git$|\S \b(submitted|received|confirmed|complete|completed|renewed|cancelled|canceled|rejected|approved|paid|booked|enrolled|delivered|shipped)\b/i;
/** Menus and buttons are short. Sentences are not. */
function sentences(text: string): string[] {
  return text.split(/\r?\n+/).flatMap((l) => l.length > 400 ? l.match(/.{1,300}(?:\s|$)|.{300}/g) ?? [] : [l])
    .map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => /\p{L}{3}/u.test(l) && ((l.length >= 18 && l.split(' ').length >= 3) || SHORT.test(l)));
}

type Row = {
  timestamp: string; app_name: string | null; window_name: string | null; browser_url: string | null;
  capture_trigger: string | null; document_path: string | null; text: string | null;
};
type Visit = Item & { lines: string[]; seen: number[]; size: number };

function screens(raw: DatabaseSync, from: number, to: number, config: Config, projects: Projects, seen: Set<string>): Item[] {
  const rows = raw.prepare(`SELECT timestamp, app_name, window_name, browser_url, capture_trigger, document_path,
    COALESCE(NULLIF(full_text, ''), accessibility_text, '') AS text FROM frames
    WHERE timestamp >= ? AND timestamp < ? AND COALESCE(focused, 1) = 1 ORDER BY timestamp, id`).all(iso(from), iso(to)) as unknown as Row[];
  const visits = new Map<string, Visit>();
  let lastText = '';
  rows.forEach((r, i) => {
    if (r.capture_trigger === 'idle') return;
    const t = parseStamp(r.timestamp);
    if (!Number.isFinite(t)) return;
    const app = appName(r.app_name);
    const title = (r.window_name ?? '').trim();
    const site = siteOf(r.browser_url);
    // Reading its own page back would let it repeat itself forever.
    if (isBlocked(config, `${app} ${r.app_name ?? ''}`, title, site) || /^vitoz\.localhost/.test(site ?? '') || title.startsWith('Vitoz Memory')) return;
    const next = i + 1 < rows.length ? parseStamp(rows[i + 1].timestamp) : t + 30 * SEC;
    const ms = Math.max(0, Math.min(next - t, MAX_FRAME));
    const key = `${app}\n${site}\n${title}`;
    let v = visits.get(key);
    if (!v) {
      const project = projects.find({ app, title, url: r.browser_url, path: r.document_path });
      v = { start: t, end: t, ms: 0, source: 'screen', app, site, project, title: scrub(title).slice(0, 160) || null, text: '', lines: [], seen: [], size: 0 };
      visits.set(key, v);
    }
    v.end = Math.max(v.end, t + ms);
    v.ms += ms;
    const text = r.text ?? '';
    if (text === lastText || v.size >= ITEM_CHARS || touchesPrivate(config, text)) return;
    lastText = text;
    for (const line of sentences(scrub(text))) {
      const p = plain(line);
      if (seen.has(p) || v.size >= ITEM_CHARS) continue;
      seen.add(p);
      v.lines.push(line);
      v.seen.push(t);
      v.size += line.length + 1;
    }
  });
  return [...visits.values()].filter((v) => v.ms >= GLANCE && (v.lines.length || v.title))
    .map(({ lines, size, ...v }) => ({ ...v, text: lines.join('\n').slice(0, ITEM_CHARS) }));
}

function speech(raw: DatabaseSync, from: number, to: number): Item[] {
  const rows = raw.prepare(`SELECT timestamp, transcription AS text, is_input_device AS mic, start_time AS s, end_time AS e
    FROM audio_transcriptions WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp, start_time, id`).all(iso(from), iso(to)) as any[];
  const out: Item[] = [];
  const open: Partial<Record<Source, Item>> = {};
  for (const r of rows) {
    const text = scrub(String(r.text ?? '').replace(/\s+/g, ' ').trim());
    const start = parseStamp(r.timestamp) + (r.s ?? 0) * SEC;
    if (!text || !Number.isFinite(start)) continue;
    const end = start + Math.max(SEC, Math.min(((r.e ?? r.s ?? 0) - (r.s ?? 0)) * SEC || (text.length / 15) * SEC, MIN));
    const source: Source = r.mic ? 'mic' : 'pc';
    const last = open[source];
    if (last && start - last.end < MIN && last.text.length + text.length < ITEM_CHARS) {
      if (!last.text.endsWith(text)) last.text += ` ${text}`;
      last.end = Math.max(last.end, end);
      last.ms = last.end - last.start;
    } else out.push(open[source] = { start, end, ms: end - start, source, app: null, site: null, project: null, title: null, text: text.slice(0, ITEM_CHARS) });
  }
  return out.filter((i) => i.text.split(' ').length >= 4);
}

export type Part = { hash: string; items: Item[] };
const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const HEARD = { mic: 'spoken near your mic', pc: 'played on the PC speakers', screen: 'on your screen' };

/** How a record looks to the AI. The checks later search this same text. */
export function show(i: Item, id: number): string {
  const where = [i.app, i.site, i.project && `project ${i.project}`].filter(Boolean).join(', ');
  const head = `[${id}] ${clock(i.start)}, ${Math.max(1, Math.round(i.ms / MIN))} min, ${HEARD[i.source]}${where ? `, ${where}` : ''}`;
  return [head, i.title && `Title: ${i.title}`, i.text].filter(Boolean).join('\n');
}

/** The day as numbered records, cut into parts small enough for a small model to read with care. */
export async function dayParts(config: Config, from: number, to: number): Promise<Part[]> {
  const raw = openRaw(config.rawDir);
  if (!raw) return [];
  try {
    const projects = new Projects(config.projects, config.projectRoots);
    const seen = new Set<string>();
    let items: Item[] = [];
    for (let at = from; at < to; at += HOUR) {
      const end = Math.min(at + HOUR, to);
      items.push(...screens(raw, at, end, config, projects, seen), ...speech(raw, at, end));
      await new Promise((r) => setImmediate(r));
    }
    // On a very full day, the shortest glances go first.
    let size = items.reduce((n, i) => n + show(i, 1).length, 0);
    if (size > MAX_PARTS * PART_CHARS * 0.9) {
      const drop = new Set<Item>();
      for (const i of [...items].sort((a, b) => a.ms - b.ms)) {
        if (size <= MAX_PARTS * PART_CHARS * 0.9) break;
        drop.add(i);
        size -= show(i, 1).length;
      }
      items = items.filter((i) => !drop.has(i));
    }
    items.sort((a, b) => a.start - b.start);
    const parts: Item[][] = [];
    let room = 0;
    for (const i of items) {
      const n = show(i, 99).length + 2;
      if (!parts.length || n > room || parts[parts.length - 1].length >= PART_ITEMS) { parts.push([]); room = PART_CHARS; }
      parts[parts.length - 1].push(i);
      room -= n;
    }
    return parts.map((p) => ({ items: p, hash: createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 24) }));
  } finally {
    raw.close();
  }
}
