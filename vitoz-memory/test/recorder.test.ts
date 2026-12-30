import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ledger } from '../src/ledger.ts';
import { type Machine, recorderArgs, screenshotsLeft, Supervisor, sweepScreenshots } from '../src/recorder.ts';
import { HOUR, MIN, SEC } from '../src/time.ts';
import { RawDb, temp, testConfig } from './helpers.ts';

const NOON = new Date(2026, 11, 28, 12).getTime();

function rig(over = {}, dir = temp()) {
  const exe = join(dir, 'screenpipe.exe');
  writeFileSync(exe, '');
  const world = {
    t: NOON, boot: NOON - 5 * HOUR, health: { frame_status: 'ok', audio_status: 'ok' } as any, frame: true, locked: false,
    starts: 0, stops: 0, retention: true, children: [] as any[], deaf: false, crash: false,
  };
  const m: Machine = {
    now: () => world.t, bootedAt: () => world.boot,
    start: () => {
      world.starts++;
      const c: any = Object.assign(new EventEmitter(), { pid: 1000 + world.starts, exitCode: null, signalCode: null });
      world.children.push(c);
      if (world.crash) queueMicrotask(() => { c.exitCode = 1; c.emit('exit', 1); });
      return c;
    },
    stop: (c: any) => { world.stops++; if (!world.deaf && c.emit) { c.signalCode = 'SIGKILL'; c.emit('exit', null); } },
    health: async () => world.health && { ...world.health, last_frame_timestamp: new Date(world.frame ? world.t : 0).toISOString() },
    retention: async () => world.retention, locked: async () => world.locked, freePort: async () => 40000,
  };
  const config = testConfig({ recorder: exe, ...over });
  const ledger = new Ledger(join(dir, 'vitoz.sqlite'));
  const make = () => new Supervisor(config, ledger, m, join(dir, 'state.json'));
  const s = make();
  const run = async (ms: number, sup = s) => { for (const end = world.t + ms; world.t < end;) { world.t += 10 * SEC; await sup.tick(); } };
  const states = () => ledger.spans(0, Infinity).map((x) => x.state);
  return { world, config, ledger, s, run, states, make, m };
}

test('starts, becomes healthy, and turns on the seven day cleanup', async () => {
  const { s, run, world } = rig();
  await s.tick();
  assert.equal(s.state, 'starting');
  await run(20 * SEC);
  assert.equal(s.state, 'recording');
  assert.equal(s.retentionOk, true);
  assert.equal(world.starts, 1);
});

test('warns when old raw data is not being deleted', async () => {
  const { s, run, world } = rig();
  world.retention = false;
  await run(MIN);
  assert.match(s.warnings()[0], /not being deleted/);
  world.retention = true;
  await run(2 * MIN);
  assert.deepEqual(s.warnings(), []);
});

test('a frozen recorder is restarted and the gap keeps its reason', async () => {
  const { s, run, world, ledger } = rig();
  await run(5 * MIN);
  world.health = null;
  await run(2 * MIN + 20 * SEC);
  assert.equal(world.stops, 1);
  world.health = { frame_status: 'ok', audio_status: 'ok' };
  await run(MIN);
  assert.equal(s.state, 'recording');
  assert.equal(world.starts, 2);
  assert.ok(ledger.spans(0, Infinity).some((x) => x.state === 'restarting' && x.detail === 'It stopped answering'));
});

test('a recorder that answers but sees nothing is also restarted', async () => {
  const { run, world } = rig();
  await run(5 * MIN);
  world.health = { frame_status: 'stale', audio_status: 'ok' };
  await run(3 * MIN);
  assert.equal(world.starts, 2);
});

test('a still or locked screen is not mistaken for a freeze', async () => {
  const { s, run, world } = rig();
  await run(5 * MIN);
  world.frame = false;
  world.locked = true;
  await run(HOUR);
  assert.equal(s.state, 'locked');
  assert.equal(world.starts, 1);
  world.locked = false;
  world.frame = true;
  await run(20 * SEC);
  assert.equal(s.state, 'recording');
});

test('keeps failing: slows down, says so, and still recovers', async () => {
  const { s, run, world } = rig();
  world.crash = true;
  await run(5 * MIN);
  assert.equal(s.state, 'attention');
  assert.match(s.detail!, /every 10 minutes/);
  const tries = world.starts;
  assert.ok(tries <= 4, `tried ${tries} times`);
  await run(8 * MIN);
  assert.ok(world.starts <= tries + 1);
  world.crash = false;
  await run(15 * MIN);
  assert.equal(s.state, 'recording');
});

test('pause survives a restart of the app', async () => {
  const { s, run, world, make } = rig();
  await run(MIN);
  await s.setPause(null);
  assert.equal(world.stops, 1);
  const again = make();
  assert.ok(again.pause);
  await run(3 * HOUR, again);
  assert.equal(again.state, 'paused');
  assert.equal(world.starts, 1);
  await again.resume();
  await run(20 * SEC, again);
  assert.equal(again.state, 'recording');
});

test('a timed pause ends by itself', async () => {
  const { s, run } = rig();
  await run(MIN);
  await s.setPause(15);
  await run(14 * MIN);
  assert.equal(s.state, 'paused');
  await run(2 * MIN);
  assert.equal(s.state, 'recording');
});

test('if the pause file is damaged it stays paused', () => {
  const dir = temp();
  writeFileSync(join(dir, 'state.json'), '{"pau');
  assert.ok(rig({}, dir).s.pause);
});

test('pausing while the recorder is being checked does not bring it back', async () => {
  const { s, run, world } = rig();
  await run(MIN);
  world.t += 10 * SEC;
  const tick = s.tick();
  await s.setPause(null);
  await tick;
  assert.equal(s.state, 'paused');
  assert.equal(s.child, null);
});

test('a recorder that ignores stop is stopped again and reported', async () => {
  const { s, run, world } = rig();
  await run(MIN);
  world.deaf = true;
  await s.setPause(null);
  await run(MIN);
  assert.ok(world.stops > 2);
  assert.match(s.warnings()[0], /would not stop/);
  await s.resume();
  assert.equal(world.starts, 1, 'never runs two at once');
});

test('quiet hours stop and start recording, across midnight too', async () => {
  const { s, run, world } = rig({ quiet: { on: true, from: '23:00', to: '06:00' } });
  await run(MIN);
  assert.equal(s.state, 'recording');
  world.t = new Date(2026, 11, 28, 23, 0, 5).getTime();
  await s.tick();
  assert.equal(s.state, 'quiet');
  assert.equal(world.stops, 1);
  world.t = new Date(2026, 11, 29, 6, 0, 5).getTime();
  await s.tick();
  await run(20 * SEC);
  assert.equal(s.state, 'recording');
});

test('sleep, shutdown and closing the app each get their own reason', async () => {
  const { s, run, world, states, make } = rig();
  await run(MIN);
  world.t += 2 * HOUR;
  await s.tick();
  assert.ok(states().includes('asleep'));
  assert.equal(world.starts, 1, 'waking up is not a freeze');
  await run(MIN);
  s.shutdown();
  world.t += HOUR;
  await run(MIN, make());
  assert.ok(states().includes('closed'));
  world.t += 8 * HOUR;
  world.boot = world.t - MIN;
  await run(MIN, make());
  assert.ok(states().includes('off'));
});

test('spans cover all time with no holes and no overlap', async () => {
  const { s, run, world, ledger, make } = rig();
  await run(3 * MIN);
  world.health = null;
  await run(5 * MIN);
  world.health = { frame_status: 'ok', audio_status: 'ok' };
  await run(5 * MIN);
  await s.setPause(5);
  await run(10 * MIN);
  world.t += HOUR;
  await run(MIN);
  world.t += HOUR;
  await run(MIN, make());
  const spans = ledger.spans(0, Infinity);
  for (let i = 1; i < spans.length; i++) assert.equal(spans[i].start, spans[i - 1].end);
});

test('the clock moving back never breaks the log', async () => {
  const { s, run, world, ledger } = rig();
  await run(5 * MIN);
  world.t -= 3 * MIN;
  await s.tick();
  await run(10 * MIN);
  const spans = ledger.spans(0, Infinity);
  for (const x of spans) assert.ok(x.end > x.start);
});

test('missing recorder is a clear message, not a crash loop', async () => {
  const { s, run, world } = rig({ recorder: '/nope/screenpipe.exe' });
  await run(MIN);
  assert.equal(s.state, 'attention');
  assert.match(s.detail!, /Run setup again/);
  assert.equal(world.starts, 0);
});

test('the recorder gets the block list, the time limit, and nothing that phones home', () => {
  const args = recorderArgs(testConfig(), 40001);
  const after = (f: string) => args[args.indexOf(f) + 1];
  assert.equal(after('--retention-days'), '7');
  assert.equal(after('--retention-mode'), 'all');
  assert.equal(after('--port'), '40001');
  for (const f of ['--disable-telemetry', '--disable-clipboard-capture', '--disable-keyboard-capture']) assert.ok(args.includes(f));
  const sites = args.filter((_, i) => args[i - 1] === '--ignored-urls');
  for (const site of ['chase.com', 'usaa.com', 'navyfederal.org', 'paypal.com']) assert.ok(sites.includes(site));
});

for (const nest of [['data', 'data'], ['data']]) {
  test(`screenshots in ${nest.join('/')} go after a minute, sound and other files stay`, () => {
    const dir = temp();
    const day = join(dir, ...nest, '2026-12-28');
    mkdirSync(day, { recursive: true });
    const [old, fresh, sound] = ['1798480000000_m1.jpg', '1798480000001_m65539.jpg', 'Mic (input)_2026-12-28_12-00-00.mp4'].map((f) => join(day, f));
    for (const f of [old, fresh, sound]) writeFileSync(f, 'x');
    const past = Date.now() / 1000 - 90;
    utimesSync(old, past, past);
    utimesSync(sound, past, past);
    assert.equal(sweepScreenshots(dir, Date.now()), 1);
    assert.deepEqual([old, fresh, sound].map((f) => existsSync(f)), [false, true, true]);
  });
}

test('says so if screenshots stay behind somewhere unexpected', () => {
  const dir = temp();
  const raw = new RawDb(dir);
  const picture = join(dir, 'somewhere-new.jpg');
  writeFileSync(picture, 'x');
  raw.frame(NOON - 10 * MIN, 'Code.exe', 'x', null, 'click', 1, null, join(dir, 'gone.jpg'));
  assert.equal(screenshotsLeft(dir, NOON), false);
  raw.frame(NOON - 9 * MIN, 'Code.exe', 'x', null, 'click', 1, null, picture);
  assert.equal(screenshotsLeft(dir, NOON), true);
});

test('a new recorder waits until the one from before is gone, even with the same number', async () => {
  const { s, run, world, make, m } = rig();
  await run(MIN);
  assert.equal(s.state, 'recording');
  let found: (yes: boolean) => void = () => {};
  const asked: number[] = [];
  m.leftover = (pid) => { asked.push(pid); return new Promise((r) => { found = r; }); };
  const [starts, stops] = [world.starts, world.stops];
  const next = make(); // the app was closed hard, so the old recorder may still run
  const tick = next.tick();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([asked, world.starts], [[1001], starts], 'nothing starts while it looks');
  found(true);
  await tick;
  assert.deepEqual([world.stops, world.starts], [stops + 1, starts + 1], 'first the old one goes, then the new one comes');
  await run(MIN, next);
  assert.deepEqual([next.state, world.stops], ['recording', stops + 1], 'and the new one is left alone');
});
