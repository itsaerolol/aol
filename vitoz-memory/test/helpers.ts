import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { type Config, defaults } from '../src/config.ts';

export const temp = () => mkdtempSync(join(tmpdir(), 'vitoz-'));

/** The three tables we read, exactly as Screenpipe 0.4.15 (MIT) creates them. */
export const RAW_SCHEMA = `
CREATE TABLE IF NOT EXISTS frames (
  id INTEGER PRIMARY KEY AUTOINCREMENT, video_chunk_id INTEGER DEFAULT NULL, offset_index INTEGER NOT NULL DEFAULT 0,
  timestamp TIMESTAMP NOT NULL, name TEXT, app_name TEXT DEFAULT NULL, window_name TEXT DEFAULT NULL,
  focused BOOLEAN DEFAULT NULL, browser_url TEXT DEFAULT NULL, device_name TEXT NOT NULL DEFAULT '', sync_id TEXT,
  machine_id TEXT, synced_at DATETIME, snapshot_path TEXT DEFAULT NULL, accessibility_text TEXT DEFAULT NULL,
  accessibility_tree_json TEXT DEFAULT NULL, content_hash INTEGER DEFAULT NULL, simhash INTEGER DEFAULT NULL,
  capture_trigger TEXT DEFAULT NULL, text_source TEXT DEFAULT NULL, cloud_blob_id TEXT DEFAULT NULL,
  full_text TEXT DEFAULT NULL, elements_ref_frame_id INTEGER DEFAULT NULL, accessibility_redacted_at INTEGER,
  image_redacted_at INTEGER, document_path TEXT DEFAULT NULL);
CREATE INDEX IF NOT EXISTS idx_frames_timestamp ON frames(timestamp);
CREATE TABLE IF NOT EXISTS audio_chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, file_path TEXT NOT NULL, timestamp TIMESTAMP);
CREATE TABLE IF NOT EXISTS audio_transcriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, audio_chunk_id INTEGER NOT NULL, offset_index INTEGER NOT NULL,
  timestamp TIMESTAMP NOT NULL, transcription TEXT NOT NULL, device TEXT NOT NULL DEFAULT '',
  is_input_device BOOLEAN NOT NULL DEFAULT TRUE, speaker_id INTEGER, transcription_engine TEXT NOT NULL DEFAULT 'Whisper',
  start_time REAL, end_time REAL, text_length INTEGER, sync_id TEXT, synced_at DATETIME, redacted_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_audio_transcriptions_timestamp ON audio_transcriptions(timestamp);`;

/** Same text form the recorder writes: nine decimals and a UTC offset. */
export const stamp = (t: number) => new Date(t).toISOString().replace('Z', '123456+00:00');

type See = (h: number, m: number, minutes: number, app: string, title: string, url: string | null, text: string) => void;
type Say = (h: number, m: number, who: 'me' | 'speakers' | 'both', ...lines: string[]) => void;
/** Fills a made up day. "both" is a video that the mic hears too, a little worse. */
export function makeDay(dir: string, key: string, fill: (see: See, say: Say) => void): RawDb {
  const raw = new RawDb(dir);
  const [y, mo, d] = key.split('-').map(Number);
  const at = (h: number, m: number) => new Date(y, mo - 1, d, h, m).getTime();
  const frame = raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text) VALUES(?,?,?,?,?,1,?)');
  const heard = raw.db.prepare('INSERT INTO audio_transcriptions(audio_chunk_id,offset_index,timestamp,transcription,is_input_device,start_time,end_time) VALUES(1,0,?,?,?,0,10)');
  fill((h, m, minutes, app, title, url, text) => {
    for (let t = at(h, m); t < at(h, m) + minutes * 60_000; t += 30_000) frame.run(stamp(t), app, title, url, 'click', `Home\nBack\nMenu\nHelp\n${text}`);
  }, (h, m, who, ...lines) => lines.forEach((l, i) => {
    const t = stamp(at(h, m) + i * 12_000);
    if (who !== 'me') heard.run(t, l, 0);
    if (who !== 'speakers') heard.run(t, who === 'both' ? l.replace(/^\S+ /, '').replace(/[.!?]$/, '') : l, 1);
  }));
  return raw;
}

export class RawDb {
  db: DatabaseSync;
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(join(dir, 'db.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL;');
    this.db.exec(RAW_SCHEMA);
  }
  frame(t: number, app: string, title: string, url: string | null = null, trigger = 'click', focused: number | null = 1, path: string | null = null, picture: string | null = null) {
    this.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,document_path,snapshot_path) VALUES(?,?,?,?,?,?,?,?)')
      .run(stamp(t), app, title, url, trigger, focused, path, picture);
  }
  every(from: number, to: number, app: string, title: string, url: string | null = null, trigger = 'click', step = 30_000) {
    this.db.exec('BEGIN');
    for (let t = from; t < to; t += step) this.frame(t, app, title, url, trigger);
    this.db.exec('COMMIT');
  }
  speech(t: number, mic: boolean, start: number, end: number) {
    this.db.prepare('INSERT INTO audio_transcriptions(audio_chunk_id,offset_index,timestamp,transcription,is_input_device,start_time,end_time) VALUES(1,0,?,?,?,?,?)')
      .run(stamp(t), 'hello', mic ? 1 : 0, start, end);
  }
}

export function testConfig(over: Partial<Config> = {}): Config {
  return { ...defaults(), rawDir: temp(), projectRoots: [], quiet: { on: false, from: '04:00', to: '10:00' }, ...over };
}

/** ffmpeg from PATH, or the one the recorder brought along. */
export function findFfmpeg(): string | null {
  const file = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  const roots = [join(homedir(), 'VitozMemory', 'recorder'), join(homedir(), '.local'), join(homedir(), '.screenpipe'), join(local, 'screenpipe')];
  const near = (dir: string, deep: number): string | null => {
    let list;
    try { list = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    if (list.some((e) => e.isFile() && e.name === file)) return join(dir, file);
    for (const e of deep ? list : []) { const hit = e.isDirectory() && near(join(dir, e.name), deep - 1); if (hit) return hit; }
    return null;
  };
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  return dirs.map((d) => join(d, file)).find((f) => existsSync(f)) ?? roots.map((r) => near(r, 4)).find(Boolean) ?? null;
}
