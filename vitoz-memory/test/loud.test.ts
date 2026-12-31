// Who is at the mic: the model listens, code measures, and the two have to agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loudness } from '../src/media.ts';
import { dayParts, type Heard, type Senses } from '../src/evidence.ts';
import { DAY_6 } from './made-up-day-6.ts';
import { testConfig } from './helpers.ts';
import { dayRange } from '../src/time.ts';

test('loudness is measured on the talk, not on the pauses', () => {
  const tone = (amp: number, on = 1) => { const b = Buffer.alloc(16000 * 2); for (let i = 0; i < 16000 * on; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * amp * 32767), i * 2); return b; };
  const [loud, half, pause] = [loudness(tone(0.5))!, loudness(tone(0.05))!, loudness(tone(0.5, 0.4))!];
  assert.ok(Math.abs(loud - half - 20) < 0.5, `${loud} ${half}`);
  assert.ok(Math.abs(loud - pause) < 0.5, 'silence around it changes nothing');
  assert.equal(loudness(Buffer.alloc(16000)), null);
});

test('a soft voice the model took for you is unsure, and a loud one it missed comes back', async () => {
  const config = testConfig({ projects: [DAY_6.project] });
  const raw = DAY_6.make(config.rawDir).db;
  const clips = raw.prepare('SELECT DISTINCT audio_chunk_id AS id, transcription AS text FROM audio_transcriptions WHERE is_input_device=1 ORDER BY id').all() as { id: number; text: string }[];
  raw.close();
  const [mine, soft, missed] = clips.map((c) => c.id);
  const senses: Senses = {
    atOnce: 1, look: async () => null, loud: async (id) => (id === soft ? -34 : -16),
    hear: async (c): Promise<Heard> => ({ kind: 'talk', lines: [{ near: c.id !== missed, words: c.text }] }),
  };
  const read = async (s: Senses) => (await dayParts(config, ...dayRange(DAY_6.key), s)).flatMap((p) => p.items).filter((i) => i.source === 'mic').flatMap((i) => i.clips!);
  const got = await read(senses);
  assert.deepEqual([mine, soft, missed].map((id) => got.find((c) => c.id === id)?.unsure ?? false), [false, true, true]);
  const deaf = await read({ ...senses, loud: undefined });
  assert.ok(!deaf.some((c) => c.id === missed || c.unsure), 'without a measure the model alone decides');
});
