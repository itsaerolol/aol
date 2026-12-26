// Scores a real local model on the made up day. Usage: node test/try-notes.ts [model] [--cpu] [--download]
import { DAY_KEY, FACTS, grade, madeUpDay } from './made-up-day.ts';
import { temp, testConfig } from './helpers.ts';
import { dayParts } from '../src/evidence.ts';
import { choose, type Draft, type Dropped, readPart } from '../src/notes.ts';
import { openModel, place, pull, wake } from '../src/ollama.ts';
import { DEFAULT_MODEL } from '../src/config.ts';
import { dayRange } from '../src/time.ts';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('-')) ?? DEFAULT_MODEL;
const signal = new AbortController().signal;
const close = await wake();
if (args.includes('--download')) await pull(name, (x) => process.stdout.write(`\rDownloading ${name} ${Math.floor(x * 100)}% `), signal).then(() => console.log());

const config = testConfig({ projects: [{ name: 'Orchard', words: ['orchard'] }] });
madeUpDay(config.rawDir).db.close();
const [from, to] = dayRange(DAY_KEY);
const parts = await dayParts(config, from, to);
const where = args.includes('--cpu') ? 'cpu' : await place();
const model = await openModel(name, where, signal);
const began = Date.now();
const dropped: Dropped[] = [];
const drafts: Draft[] = [];
for (const p of parts) drafts.push(...await readPart(model, p, dropped));
const notes = await choose(model, drafts);
await model.release();
await close();

const marks = grade(notes);
for (const m of marks) console.log(`${m.trap ? 'MADE UP ' : m.fact ? 'right   ' : 'look    '} ${m.group.padEnd(9)} ${m.text}${m.trap ? `  (${m.trap})` : ''}`);
console.log('\nThrown out by the checks:');
for (const d of dropped) console.log(`  ${d.note}  (${d.why})`);
const right = marks.filter((m) => m.fact).length;
const lies = marks.filter((m) => m.trap).length;
const score = marks.length ? right / marks.length : 0;
console.log(`\n${name} on the ${where}: ${right} of ${marks.length} right, ${lies} made up, ${new Set(marks.map((m) => m.fact).filter(Boolean)).size} of ${FACTS.length} facts found, ${parts.length} parts, ${Math.round((Date.now() - began) / 1000)} s`);
const pass = marks.length >= 8 && score >= 0.9 && !lies;
console.log(pass ? 'PASS' : 'NOT YET. Read the lines marked look. They may be true and only missing from the answer key.');
process.exit(pass ? 0 : 1);
