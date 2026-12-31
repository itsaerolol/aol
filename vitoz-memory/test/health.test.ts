// The recorder has to be trusted, so what Health says is measured, and tested both ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cutOff, health, oldestRaw, sweepOld } from '../src/health.ts';
import { Ledger } from '../src/ledger.ts';
import { CLOSED_BY, type Machine, NOT_STARTED, Supervisor } from '../src/recorder.ts';
import { DAY, HOUR, MIN, SEC } from '../src/time.ts';
import { RawDb, temp, testConfig } from './helpers.ts';

const now = new Date(2026, 10, 12, 15).getTime();
const live = { state: 'recording' as const, retention: true };
const line = (l: Ledger, c: ReturnType<typeof testConfig>, name: string) => health(l, c, now, live).find((x) => x.name === name)!;

test('old recordings go, new ones and everything else stay', { skip: process.platform === 'win32' }, () => {
  const c = testConfig();
  const day = join(c.rawDir, 'data', 'data', '2026-11-01');
  mkdirSync(day, { recursive: true });
  const outside = temp();
  const file = (dir: string, name: string, age: number) => { const f = join(dir, name); writeFileSync(f, 'x'); utimesSync(f, new Date(now - age), new Date(now - age)); return f; };
  const [old, sound, fresh, late, other, away] = [file(day, 'a.jpg', 9 * DAY), file(join(c.rawDir, 'data'), 'mic.mp4', 9 * DAY), file(day, 'b.jpg', 6 * DAY), file(day, 'c.jpg', 7.5 * DAY), file(day, 'settings.json', 30 * DAY), file(outside, 'photo.jpg', 90 * DAY)];
  symlinkSync(outside, join(c.rawDir, 'data', 'link'));
  assert.equal(sweepOld(c, now), 2);
  assert.deepEqual([old, sound, fresh, late, other, away].map(existsSync), [false, false, true, true, true, true]);
});

test('says plainly when raw data outlives its limit', () => {
  const c = testConfig();
  const l = new Ledger(':memory:');
  assert.equal(line(l, c, 'Deletes raw data').ok, null);
  const raw = new RawDb(c.rawDir);
  raw.frame(now - 3 * DAY, 'Code.exe', 'x');
  l.addSpan({ start: now - 3 * DAY, end: now, state: 'recording', detail: null });
  assert.equal(line(l, c, 'Deletes raw data').ok, null, 'nothing is due yet, so nothing is proven');
  l.addSpan({ start: now - 20 * DAY, end: now - 19 * DAY, state: 'recording', detail: null });
  assert.equal(line(l, c, 'Deletes raw data').ok, true);
  raw.speech(now - 9 * DAY, true, 0, 1);
  assert.equal(oldestRaw(c), now - 9 * DAY);
  assert.equal(line(l, c, 'Deletes raw data').ok, false);
  raw.db.close();
  l.close();
});

test('tells being closed apart from the PC being off, also with a fast startup', () => {
  const dir = temp();
  const c = testConfig({ recorder: join(dir, 'x.exe') });
  let t = now - 6 * HOUR;
  let signed: number | null = t - 30 * SEC;
  // The PC's own clock never stopped, as Windows does with Fast Startup.
  const m = { now: () => t, bootedAt: () => now - 9 * DAY, signedInAt: () => signed } as unknown as Machine;
  const l = new Ledger(join(dir, 'v.sqlite'));
  const open = () => new Supervisor(c, l, m, join(dir, 'state.json'));
  open();
  assert.match(line(l, c, 'Starts by itself').text, /30 s after you signed in/);
  l.mark('recording', t);
  l.mark('recording', t += HOUR);
  t += HOUR; signed = t - 20 * SEC; open();
  assert.deepEqual([l.lastSpan()!.state, l.lastSpan()!.detail], ['off', null], 'signed in again');
  l.mark('recording', t);
  t += 4 * MIN; open();
  assert.deepEqual([l.lastSpan()!.state, l.lastSpan()!.detail], ['closed', CLOSED_BY]);
  assert.equal(cutOff(l, 0, now).length, 1);
  const s = line(l, c, 'Stays open');
  assert.ok(s.ok === false && /once in the last week, for 4 min/.test(s.text), s.text);
  l.mark('recording', t);
  signed = null; t += HOUR; open();
  assert.equal(l.lastSpan()!.detail, null, 'no blame when it can not be told');
  l.close();
});

test('yesterday needs a reason for every gap', () => {
  const c = testConfig();
  const l = new Ledger(':memory:');
  const [a, b] = [new Date(2026, 10, 11).getTime(), new Date(2026, 10, 12).getTime()];
  l.addSpan({ start: a, end: a + 10 * HOUR, state: 'quiet', detail: null });
  l.addSpan({ start: a + 10 * HOUR, end: b, state: 'recording', detail: null });
  assert.deepEqual(line(l, c, 'Yesterday'), { ok: true, name: 'Yesterday', text: '14 h recorded. Every gap has a reason.' });
  l.addSpan({ start: a + 9 * HOUR, end: a + 10 * HOUR, state: 'closed', detail: null });
  assert.equal(line(l, c, 'Yesterday').ok, false);
  l.close();
});

test('time after signing in with no Vitoz says so, and an older start gets mended', () => {
  const dir = temp();
  const c = testConfig({ recorder: join(dir, 'x.exe') });
  let t = now - 20 * HOUR;
  let signed: number | null = t - 30 * SEC;
  const m = { now: () => t, bootedAt: () => 0, signedInAt: () => signed } as unknown as Machine;
  const l = new Ledger(join(dir, 'v.sqlite'));
  const open = () => new Supervisor(c, l, m, join(dir, 'state.json'));
  open();
  l.mark('recording', t);
  l.mark('recording', t += HOUR);
  const end = t;
  signed = t + 8 * HOUR;
  t = now;
  open();
  assert.deepEqual(l.spans(end, now).map((s) => [s.start, s.end, s.state, s.detail]), [[end, signed, 'off', null], [signed, now, 'closed', NOT_STARTED]]);
  assert.equal(line(l, c, 'Starts by itself').ok, false);
  assert.match(line(l, c, 'Starts by itself').text, /It opened 11 h after you signed in/);
  // What version 0.8 wrote for the same gap.
  l.db.exec('DELETE FROM spans WHERE state=\'closed\'');
  l.db.prepare("UPDATE spans SET end=? WHERE state='off'").run(now);
  l.mark('recording', now); l.mark('recording', t += 5 * MIN);
  t += 10 * SEC;
  open();
  assert.deepEqual(l.spans(end, now).map((s) => [s.start, s.end, s.state]).sort(), [[end, signed, 'off'], [signed, now, 'closed']]);
  l.close();
});
