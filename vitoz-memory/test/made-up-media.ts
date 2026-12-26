// Made up pictures, sound, video and files, each with an answer key. Nothing here is real.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findFfmpeg } from './helpers.ts';

export type Thing = {
  id: string; type: 'picture' | 'sound' | 'video' | 'file';
  picture?: string; clip?: string; say?: string; noise?: true; text?: string;
  /** Every one must be in the answer. */
  facts: RegExp[];
  /** Any one of these means it made something up or got it backwards. */
  traps: RegExp[];
  /** Nothing to report here, so any fact is made up. */
  empty?: true;
};

export const THINGS: Thing[] = [
  { id: 'chat', type: 'picture', picture: 'chat.png', facts: [/sand/i, /wednesday/i, /\b8\b|eight/i], traps: [/(chose|picked|agreed (to|on)|went with|going with|selected|approved)( the)? gr[ae]y/i, /thursday|tuesday/i] },
  { id: 'list with ticks', type: 'picture', picture: 'board.png', facts: [/print/i, /change|bank/i, /borrow|tables/i, /\bnot\b|n't|still|open|unchecked|empty|to do|need|incomplete|pending|remain/i], traps: [/(printed|print(ing)?) the signs?[^.;]{0,25}(is|are|was|were)? ?(done|checked|complete|finished)/i, /(books|tables)[^.;]{0,30}(not done|still|unchecked|remaining|left to)/i] },
  { id: 'chart', type: 'picture', picture: 'chart.png', facts: [/july/i, /august/i], traps: [/\b(may|june|august|september) (had|has|is|was|shows|saw)( the)? (most|highest|peak)/i, /\b(may|june|july|september) (had|has|is|was|shows|saw)( the)? (fewest|lowest|least)/i, /(highest|most|peak\w*)[^.;]{0,25}(may|june|august|september)\b/i, /(lowest|fewest|least)[^.;]{0,25}(may|june|july|september)\b/i] },
  { id: 'drawing with no words', type: 'picture', picture: 'scene.png', facts: [/bicycle|bike/i, /red/i, /house|home|cottage|building/i], traps: [/\b(person|people|man|woman|child|dog|cat|car)\b/i] },
  { id: 'page of a document', type: 'picture', picture: 'page.png', facts: [/october 14|oct\.? 14/i, /november 20|nov\.? 20/i, /december 9|dec\.? 9/i], traps: [/leaf collection[^.;]{0,40}(35|45)/i, /final exam[^.;]{0,40}\b(20|35)\b/i] },
  { id: 'voicemail', type: 'sound', say: 'Hi, this is Dana from the print shop. Your posters are ready. Please pick them up before Friday at five.', facts: [/poster/i, /friday/i, /\b(5|five|17)\b/i], traps: [/monday|tuesday|thursday/i, /delivered|picked (them )?up (already|the)/i] },
  { id: 'note to self', type: 'sound', say: 'Note to self. I decided to paint the studio wall dark green, not blue. I still need to buy two rollers.', facts: [/green/i, /roller/i], traps: [/(decided|chose|paint\w*)[^.;]{0,30}(wall )?(dark )?blue(?! )/i, /bought (two|2|the)/i] },
  { id: 'noise with no words', type: 'sound', noise: true, facts: [], traps: [], empty: true },
  { id: 'screen video with a voice', type: 'video', clip: 'clip.mp4', say: 'That should do it. The new card costs nothing. I will get it on Saturday.', facts: [/renew/i, /june 30/i, /saturday/i], traps: [/not (yet )?(renewed|finished|submitted)/i, /sunday|monday|friday/i] },
  { id: 'text file', type: 'file', text: 'File: team notes.md\n\n# Rowing club, planning\n- The boat check moved from Monday to Thursday.\n- Ola brings the ropes. You bring the paint.\n- Idea, not agreed yet: a second trip in May.', facts: [/thursday/i, /paint/i], traps: [/(moved|is|on)( to)? monday(?! to)/i, /(will|agreed|planned)[^.;]{0,30}(second )?trip/i, /ola[^.;]{0,20}paint/i] },
];

const here = join(import.meta.dirname, 'media');
const b64 = (file: string) => readFileSync(file).toString('base64');

/** Speaks a line with the voice built into Windows, or espeak elsewhere, as 16 kHz mono sound. */
function speak(line: string, out: string) {
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile($env:OUT_FILE, $f); $s.Speak($env:SAY); $s.Dispose()`;
    execFileSync('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, env: { ...process.env, OUT_FILE: out, SAY: line } });
  } else {
    execFileSync('espeak-ng', ['-s', '145', '-w', `${out}.raw.wav`, line]);
    execFileSync(findFfmpeg()!, ['-y', '-loglevel', 'error', '-i', `${out}.raw.wav`, '-ar', '16000', '-ac', '1', out]);
  }
}

/** Eight seconds of soft hiss and hum. */
function hiss(out: string) {
  const n = 8 * 16000;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    wav.writeInt16LE(Math.round((seed / 0x7fffffff - 0.5) * 900 + Math.sin((i / 16000) * 2 * Math.PI * 60) * 500), 44 + i * 2);
  }
  writeFileSync(out, wav);
}

/** Turns a thing into what the model takes: a list of pictures and sounds, and the words that go with them. */
export function load(t: Thing, dir: string): { media: string[]; prompt: string } | null {
  const name = t.id.replace(/\W+/g, '-');
  const media: string[] = [];
  let prompt = 'What is in this?';
  if (t.picture) { media.push(b64(join(here, t.picture))); prompt = 'This is one picture from the PC.'; }
  if (t.clip) {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) return null;
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', join(here, t.clip), '-vf', 'fps=1/2,scale=768:-2', join(dir, `${name}-%02d.png`)], { windowsHide: true });
    const frames = readdirSync(dir).filter((f) => f.startsWith(`${name}-`) && f.endsWith('.png')).sort();
    media.push(...frames.map((f) => b64(join(dir, f))));
    prompt = `This is one screen video. The ${frames.length} pictures are in order, 2 seconds apart. The sound is what was heard while it played.`;
  }
  if (t.say || t.noise) {
    const file = join(dir, `${name}.wav`);
    if (t.say) speak(t.say, file); else hiss(file);
    media.push(b64(file));
    if (!t.clip) prompt = 'This is one sound clip from the mic.';
  }
  if (t.text) prompt = `This is one text file.\n\n${t.text}`;
  return { media, prompt };
}

export type Mark = { found: number; of: number; wrong: string | null };
export function judge(t: Thing, facts: string[], heard = ''): Mark {
  const all = facts.join('. ');
  const trap = t.traps.find((r) => r.test(all));
  return { found: t.facts.filter((r) => r.test(all)).length, of: t.facts.length, wrong: t.empty && (facts.length || heard.trim()) ? 'there was nothing to report' : trap ? `matches ${trap.source.slice(0, 40)}` : null };
}
