import { execFileSync } from 'node:child_process';
import { scrub } from './evidence.ts';
import { type Model, NotReady, readJson } from './ollama.ts';

/**
 * A stronger model over the internet, used only when you pick one. Pictures and sound never go this way.
 * Each request asks for zero data retention itself, so an account setting can't loosen it.
 */
const PREFIX = 'openrouter/';
const URL = () => (/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.VITOZ_OPENROUTER ?? '') ? process.env.VITOZ_OPENROUTER! : 'https://openrouter.ai/api/v1');
export const isRemote = (name: string) => name.startsWith(PREFIX);
/** Google keeps flagged prompts for up to 90 days, even with the setting on. Prompts sent to MiniMax under it may have been read. */
const NOT_ZERO = /^(google\/gemini|minimax\/)/i;
const SKIP = ['google-vertex', 'google-ai-studio', 'minimax'];
export const mayUse = (name: string) => isRemote(name) && !NOT_ZERO.test(name.slice(PREFIX.length));
export const SUGGESTED = ['deepseek/deepseek-v4.1-flash-1017', 'z-ai/glm-5.3', 'qwen/qwen3.8-27b'].map((m) => PREFIX + m);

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

export type Remote = Model & { cost: () => number };
export async function openRemote(name: string, signal: AbortSignal, key = findKey()): Promise<Remote> {
  const model = name.slice(PREFIX.length);
  if (!mayUse(name)) throw new NotReady('cloud', 'That model may keep what it is sent. Pick another one.');
  if (!key) throw new NotReady('no-key', 'There is no OpenRouter key on this PC yet.');
  let spent = 0;
  const send = async (body: object) => {
    for (let n = 1; ; n++) {
      const r = await fetch(`${URL()}/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      });
      const data = await r.json().catch(() => ({})) as any;
      if (r.ok && !data.error) return data;
      const code = Number(data.error?.code ?? r.status);
      if (code === 401 || code === 403) throw new NotReady('no-key', 'OpenRouter did not accept the key.');
      if (code === 402) throw new NotReady('no-credit', 'The OpenRouter account is out of credit.');
      if (code === 404) throw new NotReady('cloud', 'No provider offers this model with zero data retention right now.');
      // Busy or down. The error text can repeat the prompt, so only its number is kept.
      if (n >= 4 || (code < 500 && code !== 429 && code !== 408)) throw new Error(`OpenRouter failed with ${code}.`);
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** n));
      signal.throwIfAborted();
    }
  };
  return {
    name,
    cost: () => spent,
    async ask({ system, prompt, schema, maxTokens = 1200, media }) {
      if (media?.length) throw new Error('Pictures and sound stay on this PC.');
      const body = {
        model, temperature: 0, max_tokens: maxTokens + 200, reasoning: { enabled: false }, usage: { include: true },
        messages: [{ role: 'system', content: system }, { role: 'user', content: scrub(prompt) }],
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: strict(schema) } },
        provider: { zdr: true, data_collection: 'deny', require_parameters: true, ignore: SKIP },
      };
      for (let n = 1; ; n++) {
        const data = await send(body);
        spent += Number(data.usage?.cost) || 0;
        const a = readJson(data.choices?.[0]?.message?.content);
        if (a) return a;
        if (n >= 2) throw new Error('The AI model gave an answer that could not be read.');
      }
    },
    release: async () => {},
  };
}
