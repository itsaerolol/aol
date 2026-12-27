// Lays out a made up day the way the recorder does, with real picture and sound files next to its database.
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFfmpeg, RawDb, stamp } from './helpers.ts';
import { speak, type Voice } from './made-up-media.ts';

const PICTURES = join(import.meta.dirname, 'media', 'days');
let spoken = '';
const made = new Map<string, string>();
/** Each line is spoken once for all rounds. */
function voice(line: string, who: Voice): string {
  spoken ||= mkdtempSync(join(tmpdir(), 'vitoz-voices-'));
  const k = `${who}:${line}`;
  if (!made.has(k)) { const f = join(spoken, `${made.size}.wav`); speak(line, f, who); made.set(k, f); }
  return made.get(k)!;
}

/** Pictures by name, in order. The text is what the PC could read, so "" stands for a game or a canvas. */
export type Watch = (h: number, m: number, minutes: number, app: string, title: string, url: string | null, text: string, ...pictures: string[]) => void;
/** What was really said, and what the PC's own speech reader made of it. */
export type Listen = (h: number, m: number, who: Voice, said: string, read: string, from?: 'mic' | 'pc') => void;

export function recordDay(dir: string, key: string, fill: (see: Watch, say: Listen) => void): RawDb {
  const raw = new RawDb(dir);
  const files = join(dir, 'data');
  mkdirSync(files, { recursive: true });
  const [y, mo, d] = key.split('-').map(Number);
  const at = (h: number, m: number) => new Date(y, mo - 1, d, h, m).getTime();
  const frame = raw.db.prepare('INSERT INTO frames(timestamp,app_name,window_name,browser_url,capture_trigger,focused,full_text,snapshot_path,content_hash) VALUES(?,?,?,?,?,1,?,?,?)');
  const chunk = raw.db.prepare('INSERT INTO audio_chunks(file_path,timestamp) VALUES(?,?)');
  const heard = raw.db.prepare('INSERT INTO audio_transcriptions(audio_chunk_id,offset_index,timestamp,transcription,is_input_device,start_time,end_time) VALUES(?,0,?,?,?,0,8)');
  let n = 0;
  fill((h, m, minutes, app, title, url, text, ...pictures) => {
    const steps = Math.max(minutes * 2, pictures.length);
    for (let i = 0; i < steps; i++) {
      const at0 = Math.floor((i * pictures.length) / steps);
      if (i === 0 || at0 !== Math.floor(((i - 1) * pictures.length) / steps)) {
        n++;
        if (pictures.length) copyFileSync(join(PICTURES, `${pictures[at0]}.jpg`), join(files, `${n}.jpg`));
      }
      const to = pictures.length ? join(files, `${n}.jpg`) : null;
      frame.run(stamp(at(h, m) + (i * minutes * 60_000) / steps), app, title, url, text ? 'click' : 'visual', text, to, n);
    }
  }, (h, m, who, said, read, from = who === 'speakers' ? 'pc' : 'mic') => {
    let id: number | bigint = 0;
    if (findFfmpeg()) {
      const to = join(files, `${from} (${from === 'mic' ? 'input' : 'output'})_${h}-${m}-${n++}.wav`);
      copyFileSync(voice(said, who), to);
      id = chunk.run(to, stamp(at(h, m))).lastInsertRowid;
    }
    heard.run(id, stamp(at(h, m)), read, from === 'mic' ? 1 : 0);
  });
  return raw;
}
