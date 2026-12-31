// Shows how well the confidence rules sort the notes from the made up days. Free: it uses the answers a model gave before.
// Usage: node --no-warnings test/tune-trust.ts [test/replay/mimo.json] [--list]
import { join } from 'node:path';
import { dayParts } from '../src/evidence.ts';
import { withGames } from '../src/habits.ts';
import { Media } from '../src/media.ts';
import { type Draft, joined, kindOf, readPart } from '../src/notes.ts';
import { sensesOf } from '../src/senses.ts';
import { dayRange } from '../src/time.ts';
import { GO_IN, rateAll, SET_ASIDE, whereOf } from '../src/trust.ts';
import { testConfig } from './helpers.ts';
import { grade } from './made-up-day.ts';
import { replaying } from './replay.ts';
import { NAMED } from './score.ts';

const file = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? join(import.meta.dirname, 'replay', 'mimo.json');
const list = process.argv.includes('--list');
export type Row = { day: string; draft: Draft; right: boolean; made: string | null; fact: string | null };
export async function rowsOf(path: string): Promise<{ rows: Row[]; facts: Map<string, number>; missed: number }> {
  const rows: Row[] = [];
  const facts = new Map<string, number>();
  let missed = 0;
  for (const { name, day } of NAMED) {
    const model = replaying(path);
    const config = testConfig({ projects: [day.project] });
    day.make(config.rawDir).db.close();
    const media = new Media(config);
    const kept = new Map<string, any>();
    const senses = media.ready ? sensesOf(model, media, { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, v); } }, 1) : undefined;
    const parts = await dayParts(config, ...dayRange(day.key), senses);
    await withGames(model, config, ...dayRange(day.key), parts).catch(() => {});
    const drafts: Draft[] = [];
    for (const p of parts) drafts.push(...await readPart(model, p, [], media).catch(() => []));
    const rated = rateAll(joined(drafts), kindOf);
    grade(rated, day.facts, day.traps).forEach((g, i) => rows.push({ day: name, draft: rated[i], right: !!(g.fact || g.also), made: g.trap, fact: g.fact }));
    facts.set(name, day.facts.length);
    missed += model.missed;
  }
  return { rows, facts, missed };
}

if (import.meta.main) {
  const { rows, facts, missed } = await rowsOf(file);
  const all = [...facts.values()].reduce((a, b) => a + b, 0);
  const pct = (a: number, b: number) => `${a}/${b} ${b ? Math.round((a / b) * 100) : 0}%`;
  const found = (xs: Row[]) => new Set(xs.filter((r) => r.fact).map((r) => `${r.day} ${r.fact}`)).size;
  console.log(`${rows.length} notes from ${facts.size} days, ${missed} questions had no answer in the file`);
  console.log('\nWHERE THEY LAND');
  for (const w of ['in', 'check', 'aside'] as const) { const xs = rows.filter((r) => whereOf(r.draft.trust!.score) === w); console.log(`${w.padEnd(6)} right ${pct(xs.filter((r) => r.right).length, xs.length).padEnd(14)} made up ${String(xs.filter((r) => r.made).length).padEnd(3)} facts ${pct(found(xs), all)}`); }
  console.log(`all    right ${pct(rows.filter((r) => r.right).length, rows.length).padEnd(14)} made up ${String(rows.filter((r) => r.made).length).padEnd(3)} facts ${pct(found(rows), all)}`);
  console.log('\nTHE NUMBER AGAINST THE TRUTH');
  for (const [a, b] of [[0, 0.4], [0.4, SET_ASIDE], [SET_ASIDE, 0.65], [0.65, GO_IN], [GO_IN, 0.9], [0.9, 1]]) { const xs = rows.filter((r) => r.draft.trust!.score >= a && r.draft.trust!.score < b); if (xs.length) console.log(`${a.toFixed(2)} to ${b.toFixed(2)}: right ${pct(xs.filter((r) => r.right).length, xs.length)}`); }
  console.log('\nEACH RULE');
  const ids = new Map<string, Row[]>();
  for (const r of rows) { for (const x of r.draft.trust!.rules) { const k = `${x.id} ${x.ok ? 'yes' : 'no'}`; ids.set(k, [...(ids.get(k) ?? []), r]); } for (const h of new Set(r.draft.proofs.map((p) => p.how))) ids.set(`from ${h}`, [...(ids.get(`from ${h}`) ?? []), r]); }
  for (const [k, xs] of [...ids].sort()) console.log(`${k.padEnd(12)} right ${pct(xs.filter((r) => r.right).length, xs.length).padEnd(14)} made up ${xs.filter((r) => r.made).length}`);
  if (list) for (const r of [...rows].sort((a, b) => a.draft.trust!.score - b.draft.trust!.score)) console.log(`${r.draft.trust!.score.toFixed(2)} ${r.made ? 'MADE UP' : r.right ? 'right  ' : 'look   '} ${r.day.padEnd(6)} ${r.draft.proofs.map((p) => p.how).join('+').padEnd(8)} ${r.draft.text}\n        "${r.draft.proofs[0].quote}"`);
}
