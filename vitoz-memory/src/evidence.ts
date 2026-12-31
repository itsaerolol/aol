import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Config } from './config.ts';
import { appName, isAgent, isBlocked, isCall, isChat, Projects, siteOf } from './classify.ts';
import { MAX_FRAME, openRaw } from './ingest.ts';
import { DAY, HOUR, MIN, parseStamp, SEC } from './time.ts';

export type Source = 'screen' | 'mic' | 'pc';
/** One thing that happened, with the exact words that prove it. The AI sees nothing else. */
export type Item = {
  start: number; end: number; ms: number; source: Source; app: string | null; site: string | null;
  project: string | null; title: string | null; text: string;
  /** When each line of the text was first seen. */
  seen?: number[];
  /** Your AI agents write in this window, so what got done there is mostly their work. */
  agent?: boolean;
  /** What was open while this was said. Talk during a game is about the game. */
  during?: string;
  /** The game that was open, once it is known which programs are games. */
  game?: string;
  /** The recorder's picture for each line, the pictures of this window, and the sound clips behind some speech. */
  frames?: number[]; shots?: Shot[]; clips?: { id: number; text: string; unsure?: boolean }[];
  /** What a model saw in the pictures, with the picture that shows it. */
  saw?: (Shot & { text: string; by?: By })[];
};
export type Shot = { t: number; id: number };
/** Whose words or work a picture shows. Another window on the same screen can be in it. */
export const BY = ['person', 'ai', 'other', 'page'] as const;
export type By = typeof BY[number];
const WROTE = { ai: ' (from an AI agent)', other: ' (from someone else)', page: ' (from a page or document)' };
/** One sound clip, with what the PC's own speech reader made of it. */
export type Clip = { id: number; mic: boolean; text: string; during?: string };
export type Heard = { kind: 'talk' | 'call' | 'video' | 'game' | 'music' | 'noise'; lines: { near: boolean; words: string }[] };
/** A model that can see and hear. Null means it could not, and the text on this PC is used instead. */
export type Senses = { atOnce: number; look: (i: Item) => Promise<NonNullable<Item['saw']> | null>; hear: (c: Clip) => Promise<Heard | null>;
  /** How loud a clip is, in decibels. Code measures it, on this PC. */
  loud?: (clip: number) => Promise<number | null>; step?: (done: number, of: number) => void };

/** A model on this PC takes one thing at a time. One on the internet can take several. The order stays. */
export async function inParallel<T, R>(list: T[], n: number, run: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      try { out[i] = await run(list[i], i); } catch (e) { next = list.length; throw e; }
    }
  }));
  return out;
}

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

/** A picture can't be scrubbed like text. One that shows a secret or a private window is never sent. */
const clean = (config: Config, text: string) => scrub(text) === text && !touchesPrivate(config, text);
const MAX_SHOTS = 600;

const words4 = (line: string) => { const w = plain(line).split(' '); return w.slice(3).map((_, i) => w.slice(i, i + 4).join(' ')); };
/** How much of some words must have been in a chat before. A picture is told in a model's own words, so it needs less. */
type Old = (words: string, share?: number) => boolean;
const MOSTLY = 0.8;
const TOLD_AGAIN = 0.5;
/** A chat keeps showing old messages. What stood there on an earlier day did not happen today. */
async function oldChat(raw: DatabaseSync, config: Config, from: number): Promise<Old> {
  const rows = raw.prepare(`SELECT app_name, window_name, browser_url, COALESCE(NULLIF(full_text, ''), accessibility_text, '') AS text FROM frames
    WHERE timestamp >= ? AND timestamp < ? AND COALESCE(focused, 1) = 1 ORDER BY timestamp, id`);
  const read = new Set<string>();
  const known = new Set<string>();
  for (let at = from - config.rawDays * DAY; at < from; at += HOUR) {
    for (const r of rows.all(iso(at), iso(Math.min(at + HOUR, from))) as (Front & { text: string })[]) {
      const [app, site] = [appName(r.app_name, r.window_name), siteOf(r.browser_url)];
      if (!isChat(app, site) && !isAgent(app, (r.window_name ?? '').trim(), site, config.agentApps)) continue;
      for (const line of r.text.split(/\r?\n+/)) {
        if (read.has(line)) continue;
        read.add(line);
        for (const l of sentences(scrub(line))) for (const g of words4(l)) known.add(g);
      }
    }
    await new Promise((r) => setImmediate(r));
  }
  return (words, share = MOSTLY) => {
    const g = words4(words);
    // "Yes, do it" can be said every day. A new number makes it a new message.
    return g.length > 1 && g.every((x) => known.has(x) || !/\d/.test(x)) && g.filter((x) => known.has(x)).length / g.length >= share;
  };
}

type Row = {
  id: number; pic: number; look: string | null; timestamp: string; app_name: string | null; window_name: string | null; browser_url: string | null;
  capture_trigger: string | null; document_path: string | null; text: string | null;
};
type Visit = Item & { lines: string[]; seen: number[]; frames: number[]; shots: Shot[]; size: number; last: string | null };

function screens(raw: DatabaseSync, from: number, to: number, config: Config, projects: Projects, seen: Set<string>, old: Old): Item[] {
  const rows = raw.prepare(`SELECT id, (snapshot_path IS NOT NULL OR video_chunk_id IS NOT NULL) AS pic, CAST(content_hash AS TEXT) AS look, timestamp, app_name, window_name, browser_url, capture_trigger, document_path,
    COALESCE(NULLIF(full_text, ''), accessibility_text, '') AS text FROM frames
    WHERE timestamp >= ? AND timestamp < ? AND COALESCE(focused, 1) = 1 ORDER BY timestamp, id`).all(iso(from), iso(to)) as unknown as Row[];
  const visits = new Map<string, Visit>();
  let lastText = '';
  rows.forEach((r, i) => {
    if (r.capture_trigger === 'idle') return;
    const t = parseStamp(r.timestamp);
    if (!Number.isFinite(t)) return;
    const app = appName(r.app_name, r.window_name);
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
      v = { start: t, end: t, ms: 0, source: 'screen', app, site, project, title: scrub(title).slice(0, 160) || null, text: '', ...(isAgent(app, title, site, config.agentApps) ? { agent: true } : {}), lines: [], seen: [], frames: [], shots: [], size: 0, last: null };
      visits.set(key, v);
    }
    v.end = Math.max(v.end, t + ms);
    v.ms += ms;
    const text = r.text ?? '';
    if (r.pic && (r.look === null || r.look !== v.last) && v.shots.length < MAX_SHOTS && clean(config, text)) v.shots.push({ t, id: r.id });
    v.last = r.look;
    if (text === lastText || v.size >= ITEM_CHARS || touchesPrivate(config, text)) return;
    lastText = text;
    for (const line of sentences(scrub(text))) {
      const p = plain(line);
      if (seen.has(p) || v.size >= ITEM_CHARS) continue;
      seen.add(p);
      if (old(line)) continue;
      v.lines.push(line);
      v.seen.push(t);
      v.frames.push(r.pic ? r.id : 0);
      v.size += line.length + 1;
    }
  });
  return [...visits.values()].filter((v) => v.ms >= GLANCE && (v.lines.length || v.title || v.shots.length))
    .map(({ lines, size, last, ...v }) => ({ ...v, text: lines.join('\n').slice(0, ITEM_CHARS) }));
}

/** Videos, music and games play on the speakers too. Their words are never yours, so they only count around a call. */
const CALL_NEAR = 10 * MIN;
const ECHO_NEAR = 45 * SEC;
const pairs = (s: string) => { const w = plain(s).split(' '); return w.slice(1).map((x, i) => `${w[i]} ${x}`); };

function calls(raw: DatabaseSync, from: number, to: number): number[] {
  const rows = raw.prepare(`SELECT MIN(timestamp) AS t, app_name, browser_url FROM frames WHERE timestamp >= ? AND timestamp < ?
    GROUP BY substr(timestamp, 1, 16), app_name, browser_url`).all(iso(from - CALL_NEAR), iso(to + CALL_NEAR)) as { t: string; app_name: string | null; browser_url: string | null }[];
  return rows.filter((r) => isCall(appName(r.app_name), siteOf(r.browser_url))).map((r) => parseStamp(r.t));
}

export type Said = { start: number; end: number; mic: boolean; text: string; clip: number; secret: boolean; unsure?: boolean };
/** Speech with the echo of the speakers taken out of the mic. */
export function speechRows(raw: DatabaseSync, from: number, to: number): Said[] {
  const rows = (raw.prepare(`SELECT timestamp, transcription AS text, audio_chunk_id AS clip, is_input_device AS mic, start_time AS s, end_time AS e
    FROM audio_transcriptions WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp, start_time, id`).all(iso(from), iso(to)) as any[]).map((r) => {
    const said = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    const text = scrub(said);
    const start = parseStamp(r.timestamp) + (r.s ?? 0) * SEC;
    const end = start + Math.max(SEC, Math.min(((r.e ?? r.s ?? 0) - (r.s ?? 0)) * SEC || (text.length / 15) * SEC, MIN));
    return { start, end, mic: !!r.mic, text, clip: r.clip as number, secret: said !== text };
  }).filter((r) => r.text && Number.isFinite(r.start));
  const played = rows.filter((r) => !r.mic).map((r) => ({ at: r.start, pairs: pairs(r.text) }));
  /** Without headphones the mic hears the speakers, and a video would sound like you. */
  const echo = (text: string, at: number) => {
    const mine = pairs(text);
    if (mine.length < 3) return false;
    const near = new Set(played.filter((p) => Math.abs(p.at - at) <= ECHO_NEAR).flatMap((p) => p.pairs));
    return mine.filter((p) => near.has(p)).length / mine.length >= 0.5;
  };
  return rows.filter((r) => !r.mic || !echo(r.text, r.start));
}

type Front = { app_name: string | null; window_name: string | null; browser_url: string | null };
async function speech(raw: DatabaseSync, from: number, to: number, config: Config, voice: Voice, senses?: Senses): Promise<Item[]> {
  const onCall = calls(raw, from, to);
  const front = raw.prepare(`SELECT app_name, window_name, browser_url FROM frames
    WHERE timestamp <= ? AND timestamp >= ? AND COALESCE(focused, 1) = 1 ORDER BY timestamp DESC LIMIT 1`);
  /** What was open at a moment. Null for nothing, false for something private. */
  const openAt = (t: number): string | null | false => {
    const f = front.get(iso(t), iso(t - 5 * MIN)) as Front | undefined;
    if (!f) return null;
    const [app, title] = [appName(f.app_name, f.window_name), (f.window_name ?? '').trim()];
    return isBlocked(config, `${app} ${f.app_name ?? ''}`, title, siteOf(f.browser_url)) ? false : scrub([app, title].filter(Boolean).join(', ')).slice(0, 100);
  };
  let rows = speechRows(raw, from, to).filter((r) => r.mic || onCall.some((t) => Math.abs(t - r.start) <= CALL_NEAR));
  if (senses) rows = await listen(rows, senses, voice, config, openAt);
  const out: Item[] = [];
  const open: Partial<Record<Source, Item>> = {};
  for (const { start, end, mic, text, clip, unsure } of rows) {
    const source: Source = mic ? 'mic' : 'pc';
    const last = open[source];
    if (last && start - last.end < MIN && last.text.length + text.length < ITEM_CHARS) {
      if (!last.text.endsWith(text)) { last.text += ` ${text}`; last.clips!.push({ id: clip, text, ...(unsure ? { unsure } : {}) }); }
      last.end = Math.max(last.end, end);
      last.ms = last.end - last.start;
    } else out.push(open[source] = { start, end, ms: end - start, source, app: null, site: null, project: null, title: null, text: text.slice(0, ITEM_CHARS), clips: [{ id: clip, text, ...(unsure ? { unsure } : {}) }] });
  }
  return out.filter((i) => i.text.split(' ').length >= 4).map((i) => {
    const during = openAt(i.start);
    return during ? { ...i, during } : i;
  });
}

/** Someone across the room is much softer than you are at your own mic. */
type Voice = (clip: number) => 'close' | 'soft' | null;
/** This many decibels below your usual loudness counts as close, and from the second number on as someone else. Between them loudness says nothing. */
const [CLOSE, SOFT] = [4, 8];
/** A day with less talk than this can't show what is usual. */
const FEW_CLIPS = 4;
async function voices(raw: DatabaseSync, from: number, to: number, senses?: Senses): Promise<Voice> {
  const loud = new Map<number, number>();
  if (senses?.loud) {
    const ids = [...new Set(speechRows(raw, from, to).filter((r) => r.mic && r.text.split(' ').length >= 4).map((r) => r.clip))];
    await inParallel(ids, 4, async (id) => { const db = await senses.loud!(id); if (db !== null) loud.set(id, db); });
  }
  if (loud.size < FEW_CLIPS) return () => null;
  // Most talk at the mic is yours, and you are the loudest there. The very loudest can be a bump.
  const usual = [...loud.values()].sort((a, b) => a - b)[Math.floor(loud.size * 0.8)];
  return (id) => { const db = loud.get(id); return db === undefined ? null : db >= usual - CLOSE ? 'close' : db <= usual - SOFT ? 'soft' : null; };
}

/** Lets a model hear each clip itself. It knows a game or a song from talk, and who is close to the mic. */
async function listen(rows: Said[], senses: Senses, voice: Voice, config: Config, openAt: (t: number) => string | null | false): Promise<Said[]> {
  const clips = new Map<number, Said[]>();
  for (const r of rows) clips.set(r.clip, [...(clips.get(r.clip) ?? []), r]);
  const heard = await inParallel([...clips.values()], senses.atOnce, async (list): Promise<Said[]> => {
    const [{ clip, mic, start }] = list;
    const text = list.map((r) => r.text).join(' ');
    const during = openAt(start);
    // Sound can't be scrubbed either.
    if (during === false || list.some((r) => r.secret) || !clean(config, text)) return list;
    const h = await senses.hear({ id: clip, mic, text, ...(during ? { during } : {}) });
    if (!h) return list;
    const end = Math.max(...list.map((r) => r.end));
    const real = h.kind === 'talk' || h.kind === 'call';
    // The model and the loudness both say who is close. When they disagree, the person decides.
    // A clip can hold two voices, so loudness only counts against a model that heard nobody close, or everybody.
    const at = mic && h.kind === 'talk' ? voice(clip) : null;
    const missed = at === 'close' && !h.lines.some((l) => l.near);
    return h.lines.map((l) => ({ start, end, mic: mic && (l.near || missed), text: scrub(l.words.replace(/\s+/g, ' ').trim()), clip, secret: false, ...(missed || (at === 'soft' && l.near) ? { unsure: true } : {}) }))
      .filter((r) => r.text && (r.mic || real));
  });
  return heard.flat().sort((a, b) => a.start - b.start);
}

/** Every window with pictures gets looked at, so a game or a drawing counts even with no words on screen. */
async function lookAt(items: Item[], senses: Senses): Promise<Item[]> {
  let done = 0;
  const of = items.filter((i) => i.shots?.length).length;
  return inParallel(items, senses.atOnce, async (i) => {
    if (!i.shots?.length) return i;
    const saw = await senses.look(i);
    senses.step?.(++done, of);
    return saw?.length ? { ...i, saw } : i;
  });
}

export type Part = { hash: string; items: Item[] };
/** Marks everything that was on screen or said while a game was open. */
export function markGames(parts: Part[], names: string[]): void {
  for (const i of parts.flatMap((p) => p.items)) {
    const game = names.find((n) => i.app === n || i.during === n || i.during?.startsWith(`${n}, `));
    if (game) i.game = game;
  }
}
const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const HEARD = { mic: 'spoken near your mic', pc: 'said by someone else', screen: 'on your screen' };

/** How a record looks to the AI. The checks later search this same text. */
export function show(i: Item, id: number): string {
  const where = [i.app, i.site, i.project && `project ${i.project}`].filter(Boolean).join(', ');
  const head = `[${id}] ${clock(i.start)}, ${Math.max(1, Math.round(i.ms / MIN))} min, ${i.agent ? 'in a window where your AI agents write' : HEARD[i.source]}${where ? `, ${where}` : ''}${i.during ? `, while this was open: ${i.during}` : ''}`;
  const saw = i.saw?.length ? ['In the pictures of it:', ...i.saw.map((s) => `- ${s.text}${s.by && s.by !== 'person' ? WROTE[s.by] : ''}`)] : [];
  return [head, i.title && `Title: ${i.title}`, i.text, ...saw].filter(Boolean).join('\n');
}

/** The day as numbered records, cut into parts small enough for a small model to read with care. */
export async function dayParts(config: Config, from: number, to: number, senses?: Senses): Promise<Part[]> {
  const raw = openRaw(config.rawDir);
  if (!raw) return [];
  try {
    const projects = new Projects(config.projects, config.projectRoots);
    const seen = new Set<string>();
    const old = await oldChat(raw, config, from);
    const voice = await voices(raw, from, to, senses);
    let items: Item[] = [];
    for (let at = from; at < to; at += HOUR) {
      const end = Math.min(at + HOUR, to);
      items.push(...screens(raw, at, end, config, projects, seen, old), ...await speech(raw, at, end, config, voice, senses));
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
    if (senses) items = (await lookAt(items, senses)).map((i) => (i.saw ? { ...i, saw: i.saw.filter((s) => !old(s.text, TOLD_AGAIN)) } : i));
    // A window with nothing to read or see says nothing.
    items = items.filter((i) => i.text || i.title || i.saw?.length);
    const parts: Item[][] = [];
    let room = 0;
    for (const i of items) {
      const n = show(i, 99).length + 2;
      if (!parts.length || n > room || parts[parts.length - 1].length >= PART_ITEMS) { parts.push([]); room = PART_CHARS; }
      parts[parts.length - 1].push(i);
      room -= n;
    }
    return parts.map((p) => ({ items: p, hash: createHash('sha256').update(JSON.stringify(p, (k, v) => (['frames', 'shots', 'clips'].includes(k) ? undefined : v))).digest('hex').slice(0, 24) }));
  } finally {
    raw.close();
  }
}
