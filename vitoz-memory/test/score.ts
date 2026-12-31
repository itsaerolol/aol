// Scores a model on made up things. Every test script and the loop use this, so a score always means the same.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dayParts, inParallel } from '../src/evidence.ts';
import { withGames } from '../src/habits.ts';
import { Media } from '../src/media.ts';
import { choose, type Draft, type Dropped, joined, kindOf, readPart } from '../src/notes.ts';
import { type Model, NotReady } from '../src/ollama.ts';
import { addParts } from '../src/parts.ts';
import { sense, sensesOf } from '../src/senses.ts';
import { dayRange } from '../src/time.ts';
import { rateAll, whereOf } from '../src/trust.ts';
import { testConfig, temp } from './helpers.ts';
import { DAYS, type Fact, grade, type Trap } from './made-up-day.ts';
import { DAY_6 } from './made-up-day-6.ts';
import { DAY_7 } from './made-up-day-7.ts';
import { HELD_OUT } from './held-out-day.ts';
import { HELD_OUT_2 } from './held-out-day-2.ts';
import { HELD_OUT_3 } from './held-out-day-3.ts';
import { HELD_OUT_4 } from './held-out-day-4.ts';
import { judge, load, THINGS } from './made-up-media.ts';

export type Day = { key: string; make: (dir: string) => { db: { close: () => void } }; facts: Fact[]; traps: Trap[]; project: { name: string; words: string[] } };
export type Score = { name: string; right: number; picked: number; wrong: number; found: number; facts: number; parts: number; ofParts: number; missing: string[]; lines: string[]; failed: number; seconds: number };

export const NAMED: { name: string; day: Day }[] = [...DAYS, DAY_6, DAY_7, HELD_OUT, HELD_OUT_2, HELD_OUT_3, HELD_OUT_4].map((day, i) => ({ name: `day ${i + 1}`, day: day as Day }));

/** One made up day, from its raw recording to the picked notes. */
export async function scoreDay(model: Model, name: string, day: Day, atOnce = 1): Promise<Score> {
  const began = Date.now();
  const config = testConfig({ projects: [day.project] });
  day.make(config.rawDir).db.close();
  const media = new Media(config);
  const kept = new Map<string, any>();
  const senses = model.senses && media.ready ? sensesOf(model, media, { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, v); } }, atOnce) : undefined;
  const parts = await dayParts(config, ...dayRange(day.key), senses);
  await withGames(model, config, ...dayRange(day.key), parts);
  const dropped: Dropped[] = [];
  let failed = 0;
  const drafts: Draft[] = (await inParallel(parts, atOnce, (p) => readPart(model, p, dropped, media).catch((e) => { if (e instanceof NotReady) throw e; failed++; return [] as Draft[]; }))).flat();
  const rated = rateAll(joined(drafts), kindOf);
  const land = (w: string) => rated.filter((d) => whereOf(d.trust!.score) === w);
  const notes = await addParts(model, await choose(model, land('in')));
  const line = (list: Draft[], extra = '') => grade(list, day.facts, day.traps).map((m, i) => ({ ...m, line: `${m.trap ? 'MADE UP ' : m.fact || m.also ? 'right   ' : 'look    '} ${extra}${m.group.padEnd(9)} ${list[i].trust?.score.toFixed(2) ?? ''} ${m.text}${m.trap ? `  (${m.trap})` : ''}` }));
  const picked = line(notes);
  // What was set aside is not found, because nobody sees it.
  const spare = line([...land('in'), ...land('check')].filter((d) => !notes.some((n) => n.text === d.text)), 'spare ');
  const aside = line(land('aside'), 'aside ');
  // Topic and date are checked where the answer key is sure of them.
  let [good, of] = [0, 0];
  notes.forEach((n, i) => {
    const f = day.facts.find((x) => x.id === picked[i].fact);
    const say = [f?.topic && ['topic', f.topic, n.parts?.topic], f?.date && ['date', f.date, n.parts?.date]].filter(Boolean) as string[][];
    of += say.length;
    good += say.filter(([, want, got]) => want === got).length;
    const p = n.parts!;
    picked[i].line += `\n         ${[p.topic, p.stand, p.who.join(' and '), p.where, p.things.join(' and '), p.when && `${p.when} = ${p.date ?? 'no date'}`].filter(Boolean).join(', ')}${say.filter(([, want, got]) => want !== got).map(([k, want]) => `  WRONG ${k}, should be ${want}`).join('')}`;
  });
  const found = new Set([...picked, ...spare].map((m) => m.fact).filter(Boolean));
  return {
    name, right: picked.filter((m) => m.fact || m.also).length, picked: picked.length, wrong: picked.filter((m) => m.trap).length, found: found.size, facts: day.facts.length,
    parts: good, ofParts: of, missing: day.facts.map((f) => f.id).filter((id) => !found.has(id)), failed: failed + (senses?.tally.missed ?? 0), seconds: Math.round((Date.now() - began) / 1000),
    lines: [...picked, ...spare, ...aside].map((m) => m.line).concat(dropped.map((d) => `thrown out ${d.note}  (${d.why})`), [...kept].flatMap(([k, v]) => (k.startsWith('loud:') ? [] : k.startsWith('look2:') ? v.map((s: any) => `saw ${s.text}`) : [`heard ${v.kind}: ${v.lines.map((l: any) => `${l.near ? 'near' : 'far'} "${l.words}"`).join(' ')}`]))),
  };
}

/** Pictures, sound, video and files, one at a time. */
export async function scoreMedia(model: Model): Promise<Score> {
  const began = Date.now();
  const dir = temp();
  const out: Score = { name: 'media', right: 0, picked: 0, wrong: 0, found: 0, facts: 0, parts: 0, ofParts: 0, missing: [], lines: [], failed: 0, seconds: 0 };
  for (const t of THINGS) {
    const input = load(t, dir, !!model.senses);
    out.picked++;
    if (!input) { out.failed++; out.missing.push(t.id); out.lines.push(`not run  ${t.id}`); continue; }
    let a: { heard: string; facts: string[] } = { heard: '', facts: [] };
    let bad = '';
    try { a = await sense(model, input); } catch (e) { if (e instanceof NotReady) throw e; bad = (e as Error).message; out.failed++; }
    const m = judge(t, a.facts, a.heard);
    const right = !bad && !m.wrong && m.found === m.of;
    out.right += Number(right); out.wrong += Number(!!m.wrong); out.found += m.found; out.facts += m.of;
    if (!right) out.missing.push(t.id);
    out.lines.push(`${right ? 'right   ' : m.wrong ? 'MADE UP ' : 'missed  '} ${t.type} ${t.id}: ${m.found} of ${m.of}${m.wrong ? `  (${m.wrong})` : ''}${bad ? `  (${bad})` : ''}`, ...(a.heard ? [`    heard: ${a.heard}`] : []), ...a.facts.map((f) => `    ${f}`));
  }
  out.seconds = Math.round((Date.now() - began) / 1000);
  return out;
}

/** Near perfect: nothing made up, almost every picked note right, and most of the day found. */
export const passes = (s: Score) => !s.wrong && !s.failed && s.picked > 0 && s.right / s.picked >= 0.9 && s.found / s.facts >= 0.8 && (!s.ofParts || s.parts / s.ofParts >= 0.8);
export const row = (s: Score) => `${passes(s) ? 'pass' : 'NOT '}  ${s.name.padEnd(14)} right ${`${s.right}/${s.picked}`.padEnd(6)} made up ${String(s.wrong).padEnd(3)} found ${`${s.found}/${s.facts}`.padEnd(6)} parts ${`${s.parts}/${s.ofParts}`.padEnd(5)} failed ${String(s.failed).padEnd(3)} ${s.seconds} s`;
/** What all rounds and real days cost together. Kept in the temp folder, so a new run knows what is left. */
export type Past = { spent: number; rounds: { at: string; model: string; note: string; cost: number; scores: Omit<Score, 'lines'>[] }[] };
const TOTAL = join(tmpdir(), 'vitoz-loop.json');
export const readPast = (): Past => (existsSync(TOTAL) && readJsonFile(TOTAL)) || { spent: 0, rounds: [] };
export const savePast = (p: Past) => writeFileSync(TOTAL, JSON.stringify(p, null, 1), { mode: 0o600 });
const readJsonFile = (p: string): any => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
