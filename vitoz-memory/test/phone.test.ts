// The phone's way in. Tailscale is played by a stand-in here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { Phone, type Tail } from '../src/phone.ts';
import { type App, createApp } from '../src/server.ts';
import { Ledger } from '../src/ledger.ts';
import { testConfig } from './helpers.ts';

function tailnet(over: any = {}) {
  const t = { said: [] as string[], state: 'Running', web: {} as any, funnel: {} as any, serve: true, there: true, ...over };
  const run: Tail = async (args) => {
    t.said.push(args.join(' '));
    if (!t.there) return { ok: false, out: 'missing' };
    if (args[0] === 'status') return { ok: true, out: JSON.stringify({ BackendState: t.state, Self: { DNSName: 'Desk.tail1234.ts.net.' }, CurrentTailnet: { MagicDNSEnabled: true } }) };
    if (args[1] === 'status') return { ok: true, out: JSON.stringify(Object.keys(t.web).length ? { Web: t.web, AllowFunnel: t.funnel } : {}) };
    if (args.at(-1) === 'off') { t.web = {}; return { ok: true, out: '' }; }
    if (!t.serve) return { ok: false, out: 'access denied: serve config denied\nmore' };
    t.web = { [`desk.tail1234.ts.net:${args[2].split('=')[1]}`]: { Handlers: { '/': { Proxy: args[3] } } } };
    return { ok: true, out: '' };
  };
  return { t, run };
}
const make = (run: Tail, over = {}, now = () => 0) => { const c = testConfig({ phone: true, ...over }); let saved = 0; const log: string[] = []; return { c, log, p: new Phone(c, (x) => log.push(x), run, now, () => { saved++; }), saved: () => saved }; };

test('opens one port on the tailnet, and closes only what it opened', async () => {
  const { t, run } = tailnet();
  const { c, p } = make(run);
  assert.equal(p.view().state, 'starting');
  await p.sync();
  assert.deepEqual(p.view(), { on: true, state: 'ready', text: null, url: 'http://desk:3737' });
  assert.deepEqual(p.hosts, ['desk:3737', 'desk.tail1234.ts.net:3737']);
  assert.ok(t.said.includes('serve --bg --http=3737 http://127.0.0.1:3737'));
  assert.ok(!t.said.some((x: string) => /funnel|reset/.test(x)));
  const n = t.said.length;
  await p.sync();
  assert.ok(!t.said.slice(n).some((x: string) => x.includes('--bg')), 'already open');
  c.phone = false;
  await p.sync();
  assert.deepEqual([p.view().state, p.hosts, c.phoneOpen, t.said.at(-1)], ['off', [], false, 'serve --http=3737 off']);
});

test('says what is wrong, and lets nobody in meanwhile', async () => {
  const other = { 'desk.tail1234.ts.net:3737': { Handlers: { '/': { Proxy: 'http://127.0.0.1:9000' } } } };
  const mine = { 'desk.tail1234.ts.net:3737': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3737' } } } };
  for (const [over, say] of [[{ there: false }, /not on this PC/], [{ state: 'NeedsLogin' }, /not connected/], [{ web: other }, /something else/], [{ web: mine, funnel: { 'desk.tail1234.ts.net:3737': true } }, /Funnel is on/], [{ serve: false }, /did not allow/]] as [any, RegExp][]) {
    const { t, run } = tailnet(over);
    const { p } = make(run);
    await p.sync();
    assert.match(p.view().text!, say);
    assert.deepEqual([p.view().state, p.hosts, p.view().url, p.newCode()], ['problem', [], null, null]);
    if (over.web) assert.ok(!t.said.some((x: string) => x.includes('--bg')));
  }
});

test('a code works once, for five minutes, and not after five wrong tries', async () => {
  let t = 0;
  const { c, log, p } = make(tailnet().run, {}, () => t);
  await p.sync();
  assert.ok('error' in p.enter('123456'));
  const { code } = p.newCode()!;
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(p.enter(`${code.slice(0, 3)} ${code.slice(3)}`), { key: c.phoneKey });
  assert.ok('error' in p.enter(code), 'once');
  const late = p.newCode()!;
  t += 5 * 60_000;
  assert.ok('error' in p.enter(late.code), 'too late');
  const next = p.newCode()!.code;
  const wrong = next === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.ok('error' in p.enter(wrong));
  assert.ok('error' in p.enter(next), 'guessing ends the code');
  const key = c.phoneKey;
  assert.ok(p.allowed(key));
  p.forget();
  assert.ok(!p.allowed(key) && !p.allowed(''));
  assert.ok(!log.some((x) => x.includes(next) || x.includes(c.phoneKey)));
});

test('the page lets a signed in phone look, and keeps the keys apart', async () => {
  const { c, p } = make(tailnet().run);
  await p.sync();
  const l = new Ledger(':memory:');
  const app = { config: c, ledger: l, phone: p, now: Date.now, supervisor: { warnings: () => [], state: 'recording' }, writer: { view: () => ({}) } } as unknown as App;
  const server = createApp(app).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const call = (path: string, host: string, o: { cookie?: string; body?: unknown; origin?: string; bearer?: string } = {}) => new Promise<{ code: number; text: string; cookie: string }>((done, no) => {
    const r = request({ host: '127.0.0.1', port: (server.address() as any).port, path, method: o.body === undefined ? 'GET' : 'POST',
      headers: { host, ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}), ...(o.body === undefined ? {} : { 'content-type': 'application/json' }), ...(o.origin ? { origin: o.origin } : {}) } }, async (res) => {
      let text = '';
      for await (const x of res) text += x;
      done({ code: res.statusCode!, text, cookie: String(res.headers['set-cookie'] ?? '') });
    });
    r.on('error', no);
    r.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
  const [desk, pc, from] = ['desk:3737', 'vitoz.localhost:3737', 'http://desk:3737'];
  assert.equal((await call('/', 'evil.example:3737')).code, 403);
  assert.match((await call('/', desk)).text, /id="door"/);
  for (const path of ['/app.js', '/api/status', '/api/day', '/api/proof?id=1']) assert.equal((await call(path, desk)).code, 401, path);
  // The PC's own key is no good from outside, in any form.
  assert.match((await call(`/?k=${c.key}`, desk)).text, /id="door"/);
  assert.equal((await call('/api/about', desk, { cookie: `vitoz=${c.key}` })).code, 401);
  assert.equal((await call('/api/about', desk, { bearer: c.key })).code, 401);
  // Nor is the way back from Spotify, which hands out a ticket for the PC's own page.
  l.set('vitozOpen', JSON.stringify({ ticket: 't'.repeat(22), exp: Date.now() + 60_000 }));
  for (const path of ['/spotify/callback?code=a&state=b', `/?open=${'t'.repeat(22)}`]) { const r = await call(path, desk); assert.ok(r.code !== 303 && !r.cookie, path); }
  const { code } = p.newCode()!;
  assert.equal((await call('/api/phone/in', desk, { body: { code } })).code, 403, 'no origin');
  assert.equal((await call('/api/phone/in', desk, { body: { code }, origin: 'http://evil.example' })).code, 403);
  assert.equal((await call('/api/phone/in', desk, { body: { code: '1' }, origin: from })).code, 403);
  const got = await call('/api/phone/in', desk, { body: { code }, origin: from });
  assert.equal(got.code, 200);
  assert.match(got.cookie, /^vitoz_phone=[\w-]{32}; HttpOnly; SameSite=Lax/);
  const mine = got.cookie.split(';')[0];
  for (const path of ['/api/spotify/login', '/api/spotify/disconnect', '/api/import']) assert.equal((await call(path, desk, { cookie: mine, origin: from, body: { path: '/etc' } })).code, 403, path);
  const cookie = got.cookie.split(';')[0];
  assert.equal((await call('/api/about', desk, { cookie })).code, 200);
  assert.match((await call('/', desk, { cookie })).text, /view-day/);
  assert.equal((await call('/api/phone/code', desk, { cookie, body: {}, origin: from })).code, 403, 'a phone lets nobody else in');
  assert.equal((await call('/api/about', pc, { cookie })).code, 401, 'the phone key is for the phone');
  assert.equal((await call('/api/game', desk, { cookie, body: { name: 'Knitter', do: 'yes' }, origin: from })).code, 200);
  assert.equal((await call('/api/game', desk, { cookie, body: { name: 'Knitter', do: 'no' }, origin: 'http://evil.example' })).code, 403);
  await new Promise((r) => server.close(r));
  l.close();
});
