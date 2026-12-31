import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import type { Config } from './config.ts';
import { openRaw } from './ingest.ts';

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

/** What a piece of base64 holds, from its first bytes. */
export function typeOf(data: string): 'image/png' | 'image/jpeg' | 'audio/wav' | 'audio/mp3' | 'video/mp4' | null {
  if (data.startsWith('iVBOR')) return 'image/png';
  if (data.startsWith('/9j/')) return 'image/jpeg';
  if (data.startsWith('UklGR')) return 'audio/wav';
  if (data.startsWith('SUQz') || data.startsWith('//')) return 'audio/mp3';
  return Buffer.from(data.slice(0, 16), 'base64').subarray(4, 8).toString() === 'ftyp' ? 'video/mp4' : null;
}

const WIDTH = 1280;
/** One picture a second, so a clip is never longer than this many seconds. */
export const CLIP = 40;

/** Pictures, sound and video of the day, as the recorder keeps them. Each is found by its number, since the recorder moves its files. */
/** The loudest quarter of all tenths of a second, taken together. 8000 samples a second, 16 bit. */
export function loudness(b: Buffer): number | null {
  const step = 800;
  const parts: number[] = [];
  for (let i = 0; i + step <= b.length / 2; i += step) {
    let sum = 0;
    for (let k = i; k < i + step; k++) sum += (b.readInt16LE(k * 2) / 32768) ** 2;
    parts.push(sum / step);
  }
  const top = parts.sort((x, y) => y - x).slice(0, Math.max(1, Math.round(parts.length / 4)));
  const mean = top.reduce((x, y) => x + y, 0) / (top.length || 1);
  return mean > 1e-9 ? Math.round(100 * Math.log10(mean)) / 10 : null;
}

export class Media {
  private root: string;
  private config: Config;
  private tool: string | null | undefined;
  constructor(config: Config) { this.config = config; this.root = resolve(config.rawDir); }

  private get ffmpeg() { return this.tool === undefined ? (this.tool = findFfmpeg()) : this.tool; }
  get ready() { return !!this.ffmpeg; }

  /** Only files inside the recorder's own folder, whatever its database says. */
  private inside(path: unknown): string | null {
    const p = resolve(String(path ?? '').replace(/^\\\\\?\\/, ''));
    const from = relative(this.root, p);
    return path && from && !from.startsWith('..') && !isAbsolute(from) && existsSync(p) ? p : null;
  }

  private row(sql: string, id: number): any {
    const raw = openRaw(this.config.rawDir);
    try { return raw?.prepare(sql).get(id) ?? null; } catch { return null; } finally { raw?.close(); }
  }

  private run(args: string[]): Promise<Buffer | null> {
    if (!this.ffmpeg) return Promise.resolve(null);
    return new Promise((ok) => execFile(this.ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 48 * 1024 * 1024, encoding: 'buffer' },
      (e, out) => ok(!e && out.length ? out : null)));
  }

  /** One picture of the screen as JPEG. After a while the recorder packs its pictures into videos, so it may come from one. */
  async picture(id: number): Promise<Buffer | null> {
    const r = this.row('SELECT snapshot_path AS p, video_chunk_id AS v, offset_index AS n FROM frames WHERE id=?', id);
    const shot = this.inside(r?.p);
    if (shot) {
      const small = await this.run(['-i', shot, '-vf', `scale='min(${WIDTH},iw)':-2`, '-frames:v', '1', '-q:v', '4', '-f', 'mjpeg', 'pipe:1']);
      return small ?? (/\.jpe?g$/i.test(shot) ? readFileSync(shot) : null);
    }
    const video = r?.v ? this.inside(this.row('SELECT file_path AS p FROM video_chunks WHERE id=?', r.v)?.p) : null;
    return video ? this.run(['-i', video, '-vf', `select=eq(n\\,${Number(r.n) || 0}),scale='min(${WIDTH},iw)':-2`, '-frames:v', '1', '-q:v', '4', '-f', 'mjpeg', 'pipe:1']) : null;
  }

  /** One sound clip, small, in a form every model and browser takes. */
  async sound(id: number): Promise<Buffer | null> {
    const file = this.inside(this.row('SELECT file_path AS p FROM audio_chunks WHERE id=?', id)?.p);
    if (!file) return null;
    const as = (...how: string[]) => this.run(['-i', file, '-vn', '-ac', '1', '-ar', '16000', ...how, 'pipe:1']);
    return await as('-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3') ?? as('-f', 'wav');
  }

  /** How loud the speech in a clip is, in decibels below the loudest a clip can hold. Pauses don't count. */
  async loud(id: number): Promise<number | null> {
    const file = this.inside(this.row('SELECT file_path AS p FROM audio_chunks WHERE id=?', id)?.p);
    const b = file && await this.run(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1']);
    return b ? loudness(b) : null;
  }

  /** Pictures in order as a silent video, one a second. */
  async video(pictures: Buffer[]): Promise<Buffer | null> {
    if (!this.ffmpeg || pictures.length < 2) return null;
    const dir = mkdtempSync(join(tmpdir(), 'vitoz-clip-'));
    try {
      pictures.forEach((p, i) => writeFileSync(join(dir, `${String(i).padStart(3, '0')}.jpg`), p, { mode: 0o600 }));
      const out = join(dir, 'clip.mp4');
      const size = `scale=${WIDTH}:720:force_original_aspect_ratio=decrease,pad=${WIDTH}:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p`;
      for (const codec of [['libx264', '-preset', 'veryfast', '-crf', '28'], process.platform === 'win32' ? ['h264_mf', '-b:v', '1500k'] : ['h264_videotoolbox']]) {
        await this.run(['-y', '-framerate', '1', '-i', join(dir, '%03d.jpg'), '-vf', size, '-c:v', ...codec, '-movflags', '+faststart', out]);
        if (existsSync(out)) { const b = readFileSync(out); if (b.length) return b; }
      }
      return null;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
