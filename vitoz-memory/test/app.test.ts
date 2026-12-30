// The whole thing for real: the app, its guard, a stand-in recorder, the page and its doors.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeOllama, honest } from './fake-ollama.ts';
import { temp } from './helpers.ts';

const home = temp();
const raw = join(home, 'raw');
const ollama = await fakeOllama((s, p) => (s.startsWith('You write') ? { notes: [{ record: 1, quote: 'main.ts my-app', note: 'Worked on my-app.', group: 'projects' }] } : honest(s, p)), { models: [] });
const main = join(import.meta.dirname, '..', 'src', 'main.ts');
let port = 0;
let app: ChildProcess;
const key = 'k'.repeat(32);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T> | T, ms = 40000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v as NonNullable<T>;
  }
  // What the app wrote down says more than a timeout.
  const read = (f: string) => { try { return readFileSync(join(home, f), 'utf8').trim().split('\n').slice(-25).join('\n'); } catch { return 'none'; } };
  throw new Error(`never happened: ${what}\nstate ${read('state.json')}\nstatus ${JSON.stringify(await status().catch((e) => String(e)))}\nlog\n${read('logs/vitoz.log')}`);
}

function call(path: string, o: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  return new Promise<{ code: number; headers: any; text: string; json: any }>((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { host: `vitoz.localhost:${port}`, ...o.headers } }, async (res) => {
      let text = '';
      for await (const c of res) text += c;
      let json = null;
      try { json = JSON.parse(text); } catch { /* a page */ }
      resolve({ code: res.statusCode!, headers: res.headers, text, json });
    });
    r.on('error', reject);
    r.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
}
const cookie = { cookie: `vitoz=${key}` };
const post = (path: string, body: unknown, headers = {}) =>
  call(path, { method: 'POST', body, headers: { ...cookie, 'content-type': 'application/json', origin: `http://vitoz.localhost:${port}`, ...headers } });
const status = async () => (await call('/api/status', { headers: cookie })).json;
const recorderPid = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).pid as number | null;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

before(async () => {
  port = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => r(p)); }); });
  writeFileSync(join(home, 'config.json'), JSON.stringify({
    key, port, rawDir: raw, recorder: process.execPath, recorderArgs: [join(import.meta.dirname, 'fake-recorder.ts')],
    quiet: { on: false, from: '04:00', to: '10:00' }, projectRoots: [], projects: [{ name: 'My app', words: ['my-app'] }],
  }));
  app = spawn(process.execPath, [main, 'guard'], { env: { ...process.env, VITOZ_HOME: home, VITOZ_OLLAMA: ollama.url }, stdio: 'ignore' });
  await until('recording', async () => (await status()).state === 'recording');
});
after(async () => {
  const pid = (await status().catch(() => null))?.pid;
  app.kill('SIGTERM');
  ollama.close();
  if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* already closed */ }
});

test('records, reads the day, and shows it', async () => {
  const s = await status();
  assert.equal(s.retention, true);
  assert.equal(s.settings.rawDays, 7);
  await post('/api/settings', { keepScreenshots: false }); // also makes it read now
  const day = await until('time on the page', async () => {
    const d = (await call('/api/day', { headers: cookie })).json;
    return d.totals.active > 0 && d;
  });
  assert.equal(day.totals.projects[0].name, 'My app');
  assert.equal(day.totals.apps[0].name, 'VS Code');
});

test('gets a model, writes notes for today, and shows the proof', async () => {
  const notes = async () => (await call('/api/day', { headers: cookie })).json.notes;
  await until('the missing model is noticed', async () => (await notes()).ready === 'no-model');
  assert.equal((await post('/api/notes/model', {})).code, 200);
  await until('the model is here', async () => (await notes()).ready === 'yes');
  assert.deepEqual((await call('/api/models', { headers: cookie })).json.models.map((m: any) => m.name), ['gemma4:e4b']);
  await wait(15000); // a window has to be up for a while before it counts
  await post('/api/notes', {});
  const n = await until('notes', async () => { const x = await notes(); return x.made && x; });
  assert.equal(n.list[0].text, 'Worked on my-app.');
  assert.equal(n.list[0].proofs[0].app, 'VS Code');
  const { id } = n.list[0];
  const mine = await post('/api/note', { id, do: 'edit', text: 'Tidied up my-app.' });
  assert.deepEqual([mine.json.list[0].text, mine.json.list[0].was], ['Tidied up my-app.', 'Worked on my-app.']);
  assert.equal((await post('/api/note', { id, do: 'edit', text: '' })).code, 400);
  assert.equal((await post('/api/note', { id, do: 'shout' })).code, 400);
  assert.equal((await post('/api/note', { id: 999, do: 'keep' })).code, 404);
  assert.equal((await call('/api/note', { method: 'POST', body: { id, do: 'forget' } })).code, 401);
  assert.equal((await post('/api/note', { id, do: 'back' })).json.list[0].text, 'Worked on my-app.');
  assert.equal((await post('/api/note', { id, do: 'reject' })).json.list[0].verdict, 'rejected');
  assert.equal((await call('/api/about', { headers: cookie })).json.reviews.wrong, 1);
  assert.equal((await post('/api/notes', { day: '2020-01-01' })).code, 400);
  assert.equal((await post('/api/notes', { day: '2999-01-01' })).code, 400);
  assert.equal((await post('/api/notes', { day: 'x' })).code, 400);
  assert.match((await post('/api/settings', { notes: { model: 'big:cloud' } })).json.error, /cloud/);
  assert.match((await post('/api/settings', { notes: { at: '9' } })).json.error, /time/);
  assert.equal((await call('/api/notes', { method: 'POST', body: {} })).code, 401);
});

test('the page needs the key', async () => {
  assert.equal((await call('/')).code, 401);
  assert.equal((await call('/api/day')).code, 401);
  assert.equal((await call('/?k=wrong')).code, 401);
  const door = await call(`/?k=${key}`);
  assert.equal(door.code, 303);
  assert.match(door.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  assert.equal((await call('/', { headers: cookie })).code, 200);
  assert.ok(!JSON.stringify(await status()).includes(key));
});

test('other sites cannot use it', async () => {
  assert.equal((await call('/', { headers: { ...cookie, host: `evil.com:${port}` } })).code, 403);
  assert.equal((await call('/', { headers: { ...cookie, host: `localhost.evil.com:${port}` } })).code, 403);
  assert.equal((await post('/api/pause', { minutes: null }, { origin: 'http://evil.com' })).code, 403);
  assert.equal((await post('/api/pause', { minutes: null }, { 'content-type': 'text/plain' })).code, 415);
  assert.equal((await call('/api/pause', { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: {} })).code, 403);
  assert.equal((await call('/../src/main.ts', { headers: cookie })).code, 404);
  assert.equal((await status()).pause, null);
});

test('pause really ends the recorder, resume brings it back', async () => {
  const pid = recorderPid()!;
  assert.ok(alive(pid));
  assert.equal((await post('/api/pause', { minutes: null })).json.state, 'paused');
  await until('recorder gone', () => !alive(pid));
  await wait(1500);
  assert.equal(recorderPid(), null);
  await post('/api/resume', {});
  await until('recording again', async () => (await status()).state === 'recording');
  assert.notEqual(recorderPid(), pid);
});

test('a crashed recorder comes back', async () => {
  const pid = recorderPid()!;
  process.kill(pid, 'SIGKILL');
  await until('new recorder', async () => recorderPid() && recorderPid() !== pid && (await status()).state === 'recording');
});

test('a crashed app comes back, with one recorder, and keeps the day', async () => {
  const old = recorderPid()!;
  const serve = (await status()).pid as number;
  const before = (await call('/api/day', { headers: cookie })).json.totals.active;
  process.kill(serve, 'SIGKILL');
  // Windows can give the new recorder the number of the old one, so the app's own number tells that it is new.
  await until('app back', async () => { const s = await status(); return s.pid !== serve && s.state === 'recording' && (!alive(old) || recorderPid() === old); });
  assert.ok((await call('/api/day', { headers: cookie })).json.totals.active >= before);
});

test('a second copy steps aside', async () => {
  const pid = recorderPid();
  const code = await new Promise((r) => spawn(process.execPath, [main, 'serve'], { env: { ...process.env, VITOZ_HOME: home }, stdio: 'ignore' }).on('exit', r));
  assert.equal(code, 3);
  assert.equal(recorderPid(), pid);
});

test('settings are checked, saved, and reach the recorder', async () => {
  assert.match((await post('/api/settings', { blockedSites: ['not a site'] })).json.error, /not a site/);
  assert.match((await post('/api/settings', { blockedWindows: ['a'] })).json.error, /too short/);
  assert.match((await post('/api/settings', { quiet: { on: true, from: '9', to: '10:00' } })).json.error, /start and an end/);
  await post('/api/settings', { key: 'stolen', port: 1, recorder: '/bin/sh', blockedSites: ['https://www.MyBank.com/login', 'chase.com'] });
  const saved = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
  assert.equal(saved.key, key);
  assert.equal(saved.port, port);
  assert.equal(saved.recorder, process.execPath);
  assert.deepEqual(saved.blockedSites, ['mybank.com', 'chase.com']);
  await until('recorder told', async () => (await status()).state === 'recording' && readFileSync(join(raw, 'args.json'), 'utf8').includes('mybank.com'));
});

// Windows has no polite way to ask a hidden program to close, so there the stop script ends each one.
test('closing the guard closes everything', { skip: process.platform === 'win32' }, async () => {
  const pid = recorderPid()!;
  app.kill('SIGTERM');
  await until('recorder gone', () => !alive(pid));
  assert.ok(existsSync(join(home, 'vitoz.sqlite')));
});
