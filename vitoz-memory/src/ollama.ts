import { type ChildProcess, execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { freemem } from 'node:os';
import { delimiter, join } from 'node:path';

/** Only this PC. Anything else would send your day somewhere. */
export const ollama = () => {
  const other = process.env.VITOZ_OLLAMA ?? '';
  return /^http:\/\/127\.0\.0\.1:\d+$/.test(other) ? other : 'http://127.0.0.1:11434';
};

export type Ask = { system: string; prompt: string; schema: object; maxTokens?: number;
  /** Pictures as PNG or JPEG, sound as 16 kHz mono WAV or MP3, and video as MP4, all in base64. Ollama takes pictures and WAV, in the same list. */
  media?: string[] };
/** A model with senses gets the pictures and sound of the day too, not only their text. */
export type Model = { name: string; senses?: boolean; ask: (a: Ask) => Promise<any>; release: () => Promise<void> };
export type Place = 'gpu' | 'cpu';

export class NotReady extends Error {
  code: 'no-ollama' | 'no-model' | 'no-memory' | 'cloud' | 'no-key' | 'no-credit' | 'limit';
  constructor(code: NotReady['code'], message: string) { super(message); this.code = code; }
}

const GB = 1024 ** 3;
const run = (file: string, args: string[]) => new Promise<string>((resolve, reject) =>
  execFile(file, args, { windowsHide: true, timeout: 8000 }, (e, out) => (e ? reject(e) : resolve(String(out)))));

/** Another job on the card, like model training, keeps the card. The notes then use the processor. */
export async function place(look = () => run('nvidia-smi', ['--query-gpu=memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'])): Promise<Place> {
  try {
    for (let i = 0; i < 3; i++) {
      const [used, total, load] = (await look()).trim().split('\n')[0].split(',').map(Number);
      if (!(total > 0) || used / total > 0.4 || load > 40) return 'cpu';
      if (i < 2) await new Promise((r) => setTimeout(r, 700));
    }
    return 'gpu';
  } catch {
    return 'cpu';
  }
}

export const enoughMemory = (where: Place, free = freemem()) => free > (where === 'gpu' ? 3 : 9) * GB;

/** Where Ollama is installed, if it is. */
export function findOllama(): string | null {
  const file = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  if (process.env.LOCALAPPDATA) dirs.unshift(join(process.env.LOCALAPPDATA, 'Programs', 'Ollama'));
  return dirs.map((d) => join(d, file)).find((p) => existsSync(p)) ?? null;
}

const up = () => fetch(`${ollama()}/api/version`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

/** Opens Ollama if it is closed, and returns a way to close it again. One you opened yourself is left alone. */
export async function wake(find = findOllama): Promise<() => Promise<void>> {
  if (await up()) return async () => {};
  const file = find();
  if (!file) throw new NotReady('no-ollama', 'Ollama is not installed.');
  const child: ChildProcess = spawn(file, ['serve'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, OLLAMA_HOST: ollama().replace('http://', '') },
  });
  let gone = false;
  child.on('exit', () => { gone = true; });
  child.on('error', () => { gone = true; });
  // Ollama starts a second program that holds the model. On Windows that one stays behind, with 5 GB of the card, unless both are closed.
  const end = () => { if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); else child.kill(); };
  const atExit = () => { if (!gone) end(); };
  const closed = () => new Promise<void>((r) => { process.off('exit', atExit); if (gone) r(); else { child.once('exit', () => r()); setTimeout(r, 5000).unref(); end(); } });
  process.once('exit', atExit);
  for (let i = 0; i < 60 && !gone; i++) {
    if (await up()) return closed;
    await new Promise((r) => setTimeout(r, 500));
  }
  await closed();
  throw new NotReady('no-ollama', 'Ollama did not start.');
}

export type Installed = { name: string; size: number };

/** Models that run in Ollama's cloud also show up in its list. They are never offered or used. */
export async function installed(): Promise<Installed[] | null> {
  try {
    const r = await fetch(`${ollama()}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const { models = [] } = await r.json() as any;
    return models.filter((m: any) => !isCloud(m)).map((m: any) => ({ name: String(m.name), size: Number(m.size) || 0 }));
  } catch {
    return null;
  }
}
/** What a model can take in, by its own word: "vision" for pictures, "audio" for sound. */
export async function abilities(name: string): Promise<string[]> {
  const r = await fetch(`${ollama()}/api/show`, { method: 'POST', body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(8000) });
  const { capabilities = [] } = await r.json() as any;
  return capabilities.map(String);
}

/** Memory in use on the graphics card, in MB. Ollama's own figure can be far too low. */
export const cardUse = () => run('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']).then((s) => Number(s.trim().split('\n')[0]) || null, () => null);

/** How much of the loaded model sits on the graphics card, from 0 to 1. */
export async function onCard(name: string): Promise<{ bytes: number; card: number } | null> {
  const r = await fetch(`${ollama()}/api/ps`, { signal: AbortSignal.timeout(4000) }).then((x) => x.json(), () => ({})) as any;
  const m = (r.models ?? []).find((x: any) => sameModel(x.name, name));
  return m ? { bytes: m.size, card: m.size ? (m.size_vram ?? 0) / m.size : 0 } : null;
}

const isCloud = (m: any) => !!m.remote_host || !!m.remote_model || /[:-]cloud$/i.test(m.name ?? '');
const sameModel = (a: string, b: string) => a === b || a === `${b}:latest`;

export async function openModel(name: string, where: Place, signal: AbortSignal): Promise<Model> {
  if (/[:-]cloud$/i.test(name)) throw new NotReady('cloud', 'That model runs in the cloud. Pick one that runs here.');
  const list = await installed();
  if (!list) throw new NotReady('no-ollama', 'Ollama is not running.');
  if (!list.some((m) => sameModel(m.name, name))) throw new NotReady('no-model', `${name} is not on this PC yet.`);
  const options = { temperature: 0, seed: 7, num_ctx: 8192, ...(where === 'cpu' ? { num_gpu: 0 } : {}) };
  const post = async (path: string, body: object) => {
    const r = await fetch(`${ollama()}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(where === 'gpu' ? 180_000 : 280_000)]),
    });
    const data = await r.json().catch(() => ({})) as any;
    if (!r.ok) throw new Error(`The AI model failed. ${String(data.error ?? r.status).slice(0, 200)}`);
    return data;
  };
  return {
    name,
    async ask({ system, prompt, schema, maxTokens = 1200, media }) {
      const images = media?.length ? { images: media } : {};
      const base = { model: name, stream: false, think: false, format: schema, keep_alive: '3m', options: { ...options, num_predict: maxTokens } };
      // Some versions skip the answer format on one of these two doors, so a bad answer gets the other one.
      const first = await post('/api/chat', { ...base, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt, ...images }] });
      const a = readJson(first.message?.content);
      if (a) return a;
      const second = await post('/api/generate', { ...base, system, prompt, ...images });
      const b = readJson(second.response);
      if (b) return b;
      throw new Error('The AI model gave an answer that could not be read.');
    },
    async release() {
      await fetch(`${ollama()}/api/generate`, { method: 'POST', body: JSON.stringify({ model: name, keep_alive: 0 }), signal: AbortSignal.timeout(10_000) }).then((r) => r.text()).catch(() => {});
      // The answer comes before the model is really gone.
      for (let i = 0; i < 20 && await onCard(name); i++) await new Promise((r) => setTimeout(r, 500));
    },
  };
}

export function readJson(text: unknown): any {
  const s = String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const [a, b] = [s.indexOf('{'), s.lastIndexOf('}')];
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

/** Downloads a model with progress from 0 to 1. */
export async function pull(name: string, onProgress: (done: number) => void, signal: AbortSignal) {
  if (/[:-]cloud$/i.test(name)) throw new NotReady('cloud', 'That model runs in the cloud. Pick one that runs here.');
  const r = await fetch(`${ollama()}/api/pull`, { method: 'POST', body: JSON.stringify({ model: name }), signal }).catch(() => null);
  if (!r) throw new NotReady('no-ollama', 'Ollama is not running.');
  if (!r.ok || !r.body) throw new Error('The model could not be downloaded.');
  let rest = '';
  let ok = false;
  const sizes = new Map<string, [number, number]>();
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const s = JSON.parse(line);
      if (s.error) throw new Error(`The model could not be downloaded. ${String(s.error).slice(0, 160)}`);
      if (s.status === 'success') ok = true;
      if (s.digest && s.total) {
        sizes.set(s.digest, [s.completed ?? 0, s.total]);
        const [done, all] = [...sizes.values()].reduce(([x, y], [c, t]) => [x + c, y + t], [0, 0]);
        onProgress(done / all);
      }
    }
  }
  if (!ok) throw new Error('The download stopped early. Try again.');
}
