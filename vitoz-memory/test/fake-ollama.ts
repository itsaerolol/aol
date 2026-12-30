// Stands in for Ollama. It answers from the records it is given, and can be told to lie.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Reply = (system: string, prompt: string) => unknown;
export async function fakeOllama(reply: Reply, o: { models?: object[]; badChat?: boolean } = {}) {
  const calls: { path: string; body: any }[] = [];
  let models: any[] = o.models ?? [{ name: 'qwen3.5:9b', size: 6.6e9 }];
  let loaded = true;
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const body = text ? JSON.parse(text) : {};
    const path = req.url!;
    calls.push({ path, body });
    const send = (x: unknown) => res.end(JSON.stringify(x));
    if (path === '/api/version') return send({ version: '0' });
    if (path === '/api/tags') return send({ models });
    if (path === '/api/show') return send({ capabilities: ['completion', 'vision', 'audio'] });
    if (path === '/api/ps') return send({ models: loaded ? models.map((m) => ({ name: m.name, size: 100, size_vram: 80 })) : [] });
    if (path === '/api/pull') {
      for (const n of [10, 50, 100]) res.write(`${JSON.stringify({ status: 'pulling', digest: 'a', total: 100, completed: n })}\n`);
      models = [...models, { name: body.model, size: 6.6e9 }];
      return res.end(`${JSON.stringify({ status: 'success' })}\n`);
    }
    if (body.keep_alive === 0) { loaded = false; return send({ done: true }); }
    loaded = true;
    const [system, prompt] = body.messages ? [body.messages[0].content, body.messages[1].content] : [body.system, body.prompt];
    const answer = o.badChat && path === '/api/chat' ? 'Sure! Here are your notes.' : JSON.stringify(byRecord(system, prompt, reply(system, prompt)));
    send(path === '/api/chat' ? { message: { content: answer }, done: true } : { response: answer, done: true });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, close: () => server.close() };
}

export const kind = (system: string) => (system.startsWith('You check') ? 'check' : system.startsWith('You choose') ? 'pick' : system.startsWith('You repair') ? 'mend' : system.startsWith('You find out') ? 'who' : 'extract');

/** The first look answers once for each record. Replies in these tests are plain lists of notes, so put them in place. */
export const byRecord = (system: string, prompt: string, answer: any) => kind(system) !== 'extract' || !Array.isArray(answer?.notes) ? answer : {
  records: [...prompt.matchAll(/^\[(\d+)\]/gm)].map((m) => ({ record: Number(m[1]), shows: '', notes: answer.notes.filter((n: any) => n.record === Number(m[1])) })),
};

/** An honest stand in: every "Decided to" or "Planned to" it reads becomes a note. */
export const honest: Reply = (system, prompt) => {
  if (kind(system) === 'check') return { why: 'it says so', ok: true };
  if (kind(system) === 'mend') return { notes: [] };
  if (kind(system) === 'who') return { why: '', writer: 'person', speaker: 'other', reader: 'you', where: 'real' };
  if (kind(system) === 'pick') return { keep: [1, 2, 3, 4, 5] };
  const notes: object[] = [];
  let record = 0;
  for (const line of prompt.split('\n')) {
    const head = /^\[(\d+)\]/.exec(line);
    if (head) record = Number(head[1]);
    const m = /((?:Decided|Planned|Fixed) .{8,80}?)(?:\.|$)/.exec(line);
    if (m) notes.push({ record, quote: m[1], note: `${m[1]}.`, group: 'projects' });
  }
  return { notes: notes.slice(0, 6) };
};
