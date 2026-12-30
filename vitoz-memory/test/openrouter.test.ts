import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isRemote, openRemote, strict } from '../src/openrouter.ts';
import { inParallel } from '../src/evidence.ts';

const calls: any[] = [];
let answers: [number, any, Record<string, string>?][] = [];
const good = (o: object) => [200, { choices: [{ message: { content: JSON.stringify(o) } }], usage: { cost: 0.001 } }] as [number, any];
const server = createServer(async (req, res) => {
  let t = '';
  for await (const c of req) t += c;
  calls.push({ key: req.headers.authorization, headers: req.headers, body: JSON.parse(t) });
  const [code, body, headers] = answers.shift() ?? good({ ok: true });
  res.statusCode = code;
  for (const [k, v] of Object.entries(headers ?? {})) res.setHeader(k, v);
  res.end(JSON.stringify(body));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
process.env.VITOZ_OPENROUTER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());
const signal = new AbortController().signal;
const schema = { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' }, list: { type: 'array', maxItems: 3, items: { type: 'object', properties: { a: { type: 'string' } } } } } };
const ask = { system: 's', prompt: 'My password is hunter2 and the rest is fine', schema };

test('every request asks for zero data retention, and secrets are gone before it leaves', async () => {
  const m = await openRemote('openrouter/some/model', signal, 'k');
  assert.deepEqual(await m.ask(ask), { ok: true });
  const { body, key, headers } = calls.at(-1);
  assert.equal(key, 'Bearer k');
  assert.equal(body.model, 'some/model');
  assert.equal(body.provider.zdr, true);
  assert.equal(body.provider.data_collection, 'deny');
  assert.ok(body.provider.ignore.includes('google-vertex'));
  assert.ok(!JSON.stringify(body).includes('hunter2'));
  assert.equal(headers['http-referer'], undefined);
  assert.equal(m.cost(), 0.001);
  await assert.rejects(m.ask({ ...ask, media: ['aGVsbG8gd29ybGQ='] }), /can not be sent/);
  assert.deepEqual([body.models[0], body.models.length, body.reasoning.effort], ['some/model', 3, 'minimal']);
  for (const p of ['meta', 'xiaomi']) assert.ok(body.provider.ignore.includes(p), 'the makers themselves keep what they get');
});

test('no key, no credit, no private provider and models that keep prompts are said plainly', async () => {
  await assert.rejects(openRemote('openrouter/some/model', signal, null), /no OpenRouter key/);
  for (const n of ['openrouter/google/gemini-4-flash', 'openrouter/minimax/m3', 'gemma4:e4b']) await assert.rejects(openRemote(n, signal, 'k'), /may keep/);
  const m = await openRemote('openrouter/some/model', signal, 'k');
  for (const [code, say] of [[401, /did not accept/], [402, /credit/], [404, /zero data retention/], [400, /failed with 400/]] as const) {
    answers = [[code, { error: { code, message: 'My password is hunter2' } }]];
    await assert.rejects(m.ask(ask), (e: Error) => say.test(e.message) && !e.message.includes('hunter2'));
  }
  answers = [[503, {}], good({ ok: true })];
  assert.deepEqual(await m.ask(ask), { ok: true });
  assert.ok(isRemote('openrouter/a/b') && !isRemote('gemma4:e4b'));
});

test('a refusal with money left is waited out or made smaller, a real one is said plainly', async () => {
  const m = await openRemote('openrouter/some/model', signal, 'k');
  const no = (limit_source: string, reason?: string) => [402, { error: { code: 402, message: 'x', metadata: { limit_source, reason } } }, { 'retry-after': '0' }] as [number, any, Record<string, string>];
  const busy = no('openrouter_in_flight_budget', 'in_flight_budget_exhausted');
  answers = [busy, busy, busy, busy, busy, good({ ok: true })];
  assert.deepEqual(await m.ask(ask), { ok: true });
  answers = Array(7).fill(busy);
  await assert.rejects(m.ask(ask), /still settling/);
  assert.equal(answers.length, 0, 'it does not wait forever');
  const big = no('openrouter_credits', 'weight_exceeds_budget');
  answers = [big, big, good({ ok: true })];
  assert.deepEqual(await m.ask(ask), { ok: true });
  assert.deepEqual(calls.slice(-3).map((c) => c.body.max_tokens), [5200, 2600, 2000]);
  answers = [big, big, big];
  await assert.rejects(m.ask(ask), /out of credit/);
  answers = [no('openrouter_key_limit')];
  await assert.rejects(m.ask(ask), /key reached its own spending limit/);
  assert.ok(calls.every((c) => c.body.provider.zdr === true), 'also on every retry');
});

test('the answer format is strict, and parts keep their order', async () => {
  const s = strict(schema);
  assert.deepEqual(s.required, ['ok', 'list']);
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.list.maxItems, undefined);
  assert.equal(s.properties.list.items.additionalProperties, false);
  let [now, most] = [0, 0];
  const got = await inParallel([5, 1, 4, 2, 3], 3, async (x) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, x)); now--; return x * 2; });
  assert.deepEqual(got, [10, 2, 8, 4, 6]);
  assert.equal(most, 3);
});
