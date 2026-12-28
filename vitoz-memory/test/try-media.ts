// Scores a real model on made up pictures, sound, video and files. Usage: node test/try-media.ts [model] [--cpu] [--download]
// An openrouter/ model costs well under a cent here, and only these made up things are sent.
import { judge, load, THINGS } from './made-up-media.ts';
import { temp } from './helpers.ts';
import { abilities, cardUse, openModel, place, pull, wake } from '../src/ollama.ts';
import { isRemote, openRemote } from '../src/openrouter.ts';
import { sense } from '../src/senses.ts';
import { DEFAULT_MODEL } from '../src/config.ts';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('-')) ?? DEFAULT_MODEL;
const signal = new AbortController().signal;

const remote = isRemote(name);
const close = remote ? async () => {} : await wake();
let ok = false;
try {
  if (args.includes('--download')) await pull(name, (x) => process.stdout.write(`\rDownloading ${name} ${Math.floor(x * 100)}% `), signal).then(() => console.log());
  const before = await cardUse();
  const where = remote ? 'gpu' : args.includes('--cpu') ? 'cpu' : await place();
  const model = remote ? await openRemote(name, signal) : await openModel(name, where, signal);
  if (!remote) console.log(`${name} says it takes: ${(await abilities(name)).join(', ') || 'unknown'}\n`);
  const dir = temp();
  let [good, found, of, wrong, skipped] = [0, 0, 0, 0, 0];
  const began = Date.now();
  for (const t of THINGS) {
    const input = load(t, dir, remote);
    if (!input) { skipped++; console.log(`not run  ${t.type.padEnd(8)} ${t.id}  (ffmpeg is missing)\n`); continue; }
    const at = Date.now();
    let answer: any;
    // A crash on one input is a result too, so the others still run.
    try { answer = await sense(model, input); } catch (e: any) { answer = { heard: '', facts: [], failed: e.message }; }
    const facts = (Array.isArray(answer.facts) ? answer.facts : []).map(String);
    const m = judge(t, facts, String(answer.heard ?? ''));
    const right = !answer.failed && !m.wrong && m.found === m.of;
    good += Number(right); found += m.found; of += m.of; wrong += Number(!!m.wrong);
    console.log(`${right ? 'right  ' : m.wrong ? 'WRONG  ' : 'missed '}  ${t.type.padEnd(8)} ${t.id}: ${m.found} of ${m.of} facts, ${((Date.now() - at) / 1000).toFixed(1)} s${m.wrong ? `  (${m.wrong})` : ''}${answer.failed ? `  (${answer.failed})` : ''}`);
    if (answer.heard) console.log(`         heard: ${answer.heard}`);
    for (const f of facts) console.log(`         ${f}`);
    console.log();
  }
  if ('served' in model) console.log(`Answered by ${[...model.served].map(([k, n]) => `${k} (${n})`).join(', ')}. Cost: ${(model.cost() * 100).toFixed(3)} cents.`);
  const during = await cardUse();
  await model.release();
  ok = good >= 9 && !wrong && !skipped;
  console.log(`${name} ${remote ? 'on OpenRouter' : `on the ${where}`}: ${good} of ${THINGS.length} right, ${wrong} wrong, ${found} of ${of} facts found, ${Math.round((Date.now() - began) / 1000)} s`);
  await close();
  const after = await cardUse();
  if (!remote && before && during && after) console.log(`Graphics card: ${before} MB before, ${during} MB with the model, ${after} MB after${after - before > 600 ? '. SOMETHING STAYED BEHIND' : ''}`);
} finally {
  await close();
}
console.log(ok ? 'PASS' : 'NOT YET. Read each answer too. The answer key only knows the words it looks for.');
process.exit(ok ? 0 : 1);
