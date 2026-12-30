import { setTimeout as sleep } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { scrub } from './evidence.ts';
import { typeOf } from './media.ts';
import { type Model, NotReady, readJson } from './ollama.ts';

/**
 * A stronger model over the internet, used only when you pick one.
 * Each request asks for zero data retention itself, so an account setting can't switch that off.
 */
const PREFIX = 'openrouter/';
const URL = () => (/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.VITOZ_OPENROUTER ?? '') ? process.env.VITOZ_OPENROUTER! : 'https://openrouter.ai/api/v1');
export const isRemote = (name: string) => name.startsWith(PREFIX);
/** Google keeps flagged prompts for up to 90 days, even with the setting on. Prompts sent to MiniMax under it may have been read. Meta and Xiaomi keep what they are sent, so their models only run at other companies that don't. */
const NOT_ZERO = /^(google\/gemini|minimax\/)/i;
const SKIP = ['google-vertex', 'google-ai-studio', 'minimax', 'meta', 'xiaomi'];
export const mayUse = (name: string) => isRemote(name) && !NOT_ZERO.test(name.slice(PREFIX.length));
/** These take pictures, sound and video at a provider that keeps nothing. Muse Ember only does at Meta, which keeps prompts, so it is not used. */
const ALL_SENSES = ['xiaomi/mimo-v2.6-flash', 'xiaomi/mimo-v2.6-pro'];
export const SUGGESTED = ALL_SENSES.map((m) => PREFIX + m);
/** Tried in order. A model that can't see or hear hands that part to one that can. */
export function route(model: string, media: boolean): string[] {
  const list = media ? [...(ALL_SENSES.includes(model) ? [model] : []), ...ALL_SENSES] : [model, ...ALL_SENSES];
  return [...new Set(list)].slice(0, 3);
}
const part = (data: string) => {
  const type = typeOf(data);
  const url = `data:${type};base64,${data}`;
  if (type?.startsWith('image/')) return { type: 'image_url', image_url: { url } };
  if (type?.startsWith('audio/')) return { type: 'input_audio', input_audio: { data, format: type.slice(6) } };
  if (type === 'video/mp4') return { type: 'video_url', video_url: { url } };
  throw new Error('That kind of file can not be sent.');
};

/** From your Windows user variables. A program that was open before you saved it does not see it, so the saved copy is read too. */
export function findKey(): string | null {
  const now = process.env.OPENROUTER_API_KEY?.trim();
  if (now) return now;
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'OPENROUTER_API_KEY'], { windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    return /REG_(?:EXPAND_)?SZ\s+(\S+)/.exec(out)?.[1] ?? null;
  } catch { return null; }
}

/** The strict answer format wants every field listed and nothing extra. Counts are checked by our own code. */
export function strict(s: any): any {
  if (Array.isArray(s)) return s.map(strict);
  if (!s || typeof s !== 'object') return s;
  const { minItems, maxItems, ...rest } = s;
  const out: any = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([n, x]) => [n, strict(x)])) : strict(v)]));
  if (out.type === 'object' && out.properties) { out.required = Object.keys(out.properties); out.additionalProperties = false; }
  return out;
}

/** The shortest answer length still worth asking for. */
const LEAST = 2000;

export type Remote = Model & { cost: () => number; served: Map<string, number> };
export async function openRemote(name: string, signal: AbortSignal, key = findKey(), limit = Infinity): Promise<Remote> {
  const model = name.slice(PREFIX.length);
  if (!mayUse(name)) throw new NotReady('cloud', 'That model may keep what it is sent. Pick another one.');
  if (!key) throw new NotReady('no-key', 'There is no OpenRouter key on this PC yet.');
  let spent = 0;
  const served = new Map<string, number>();
  const send = async (body: { max_tokens: number }) => {
    let held = 0;
    for (let n = 1; ; n++) {
      const r = await fetch(`${URL()}/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      });
      const data = await r.json().catch(() => ({})) as any;
      if (r.ok && !data.error) return data;
      const code = Number(data.error?.code ?? r.status);
      if (code === 401 || code === 403) throw new NotReady('no-key', 'OpenRouter did not accept the key.');
      if (code === 402) {
        // OpenRouter sets money aside for every request still running, by its longest possible answer.
        // So it can refuse with money left, and then waiting or asking for less is enough.
        const { limit_source: source, reason } = data.error?.metadata ?? {};
        if (source === 'openrouter_key_limit') throw new NotReady('no-credit', 'This OpenRouter key reached its own spending limit.');
        if (reason === 'weight_exceeds_budget' && body.max_tokens > LEAST) { body = { ...body, max_tokens: Math.max(LEAST, Math.floor(body.max_tokens / 2)) }; n--; continue; }
        if (source === 'openrouter_in_flight_budget' && ++held <= 6) {
          const wait = Number(r.headers.get('retry-after') ?? 5);
          await sleep(Math.min(Number.isFinite(wait) && wait >= 0 ? wait : 5, 60) * 1000, undefined, { signal });
          n--;
          continue;
        }
        if (source === 'openrouter_in_flight_budget') throw new Error('OpenRouter is still settling earlier requests.');
        throw new NotReady('no-credit', 'The OpenRouter account is out of credit.');
      }
      if (code === 404) throw new NotReady('cloud', 'No provider offers this model with zero data retention right now.');
      // Busy or down. The error text can repeat the prompt, so only its number is kept.
      if (n >= 4 || (code < 500 && code !== 429 && code !== 408)) throw new Error(`OpenRouter failed with ${code}.`);
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** n));
      signal.throwIfAborted();
    }
  };
  return {
    name,
    senses: true,
    cost: () => spent,
    served,
    async ask({ system, prompt, schema, maxTokens = 1200, media }) {
      const [first, ...backup] = route(model, !!media?.length);
      const text = scrub(prompt);
      const body = {
        // Some of these always think a little, and that counts as part of the answer.
        model: first, models: [first, ...backup], temperature: 0, max_tokens: maxTokens + 4000, reasoning: { effort: 'minimal' }, usage: { include: true },
        messages: [{ role: 'system', content: system }, { role: 'user', content: media?.length ? [{ type: 'text', text }, ...media.map(part)] : text }],
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: strict(schema) } },
        provider: { zdr: true, data_collection: 'deny', require_parameters: true, ignore: SKIP },
      };
      for (let n = 1; ; n++) {
        if (spent >= limit) throw new NotReady('limit', 'The spending limit is reached.');
        const data = await send(body);
        spent += Number(data.usage?.cost) || 0;
        const by = `${data.model ?? first} at ${data.provider ?? 'unknown'}`;
        served.set(by, (served.get(by) ?? 0) + 1);
        const a = readJson(data.choices?.[0]?.message?.content);
        if (a) return a;
        if (n >= 2) throw new Error('The AI model gave an answer that could not be read.');
      }
    },
    release: async () => {},
  };
}
