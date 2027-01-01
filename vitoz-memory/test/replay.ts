// Writes down what a model answered on the made up days, and answers from that later. So rules can be tuned for free, as often as needed.
// Only made up things are in it. A question that changed has no answer here, and that is said out loud.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Model } from '../src/ollama.ts';

/**
 * Questions worded anew since the answers were written down: [now, then]. The old answers still serve to tune the rules in code.
 * They can't show what the new words do. Only a paid run can, and its answers take the place of these, with an empty list.
 */
const REWORDED: [string, string][] = [
  ['and any work for a client, also when you send it to them or bill them for it', 'and any work for a client'],
];
type Said = Record<string, { media: string; answer: unknown }[]>;
const sha = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 16);
const keyOf = (q: Parameters<Model['ask']>[0]) => sha(`${q.system}\n${q.prompt}`);
const oldKeyOf = (q: Parameters<Model['ask']>[0]) => keyOf({ ...q, system: REWORDED.reduce((s, [now, then]) => s.replace(now, then), q.system) });
const mediaOf = (q: Parameters<Model['ask']>[0]) => (q.media?.length ? sha(q.media.join('\n')) : '');

/** The same model, with every answer written down. */
export function recording(model: Model): { model: Model; save: (path: string) => void } {
  const said: Said = {};
  const ask: Model['ask'] = async (q) => {
    const answer = await model.ask(q);
    (said[keyOf(q)] ??= []).push({ media: mediaOf(q), answer });
    return answer;
  };
  return { model: Object.create(model, { ask: { value: ask, enumerable: true } }), save: (path) => writeFileSync(path, JSON.stringify({ model: model.name, said }, null, 1)) };
}

/** Answers from the file. Costs nothing. */
export function replaying(path: string): Model & { missed: number } {
  const { model, said } = JSON.parse(readFileSync(path, 'utf8')) as { model: string; said: Said };
  const next = new Map<string, number>();
  const out = {
    name: model, senses: true, missed: 0, release: async () => {},
    ask: async (q: Parameters<Model['ask']>[0]) => {
      const key = said[keyOf(q)] ? keyOf(q) : oldKeyOf(q);
      const list = said[key];
      if (!list) { out.missed++; throw new Error('this question was never asked'); }
      const exact = list.filter((x) => x.media === mediaOf(q));
      const from = exact.length ? exact : list;
      const n = next.get(key) ?? 0;
      next.set(key, n + 1);
      return from[n % from.length].answer;
    },
  };
  return out as unknown as Model & { missed: number };
}
