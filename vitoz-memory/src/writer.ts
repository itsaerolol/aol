import type { Config } from './config.ts';
import type { Ledger } from './ledger.ts';
import { dayParts, inParallel, type Part, type Senses } from './evidence.ts';
import { addFound, gameNames, played, said } from './games.ts';
import { allPlays, withGames } from './habits.ts';
import { choose, type Draft, type Dropped, joined, kindOf, readPart } from './notes.ts';
import { type Around, rate, rateAll, whereOf } from './trust.ts';
import { addParts } from './parts.ts';
import { Media } from './media.ts';
import { sensesOf } from './senses.ts';
import { findKey, isRemote, openRemote } from './openrouter.ts';
import { enoughMemory, findOllama, installed, type Model, NotReady, openModel, place, type Place, pull, wake } from './ollama.ts';
import { DAY, dayKey, dayRange, HOUR, MIN, SEC } from './time.ts';

/** Late speech text can land for a while after midnight. */
const SETTLE = 30 * MIN;
/** One night's share. What is left waits for the next slot, with every finished part saved. */
const SLOT = 45 * MIN;
const RETRY = 30 * MIN;
/** Less than this and there is no day to write about. */
const TOO_LITTLE = 5 * MIN;

export type Deps = {
  now: () => number;
  open: (name: string, where: Place, signal: AbortSignal) => Promise<Model>;
  place: () => Promise<Place>;
  memory: (where: Place) => boolean;
  parts: (config: Config, from: number, to: number, senses?: Senses) => Promise<Part[]>;
  models: typeof installed;
  pull: typeof pull;
  wake: () => Promise<() => Promise<void>>;
  found: () => boolean;
  remote: (name: string, signal: AbortSignal) => Promise<Model>;
  key: () => string | null;
};
const real: Deps = { now: Date.now, open: openModel, place: () => place(), memory: enoughMemory, parts: dayParts, models: installed, pull, wake: () => wake(), found: () => !!findOllama(), remote: openRemote, key: () => findKey() };
/** Parts read at the same time by a model on the internet. */
const AT_ONCE = 6;

/** Notes that wait for your word, and notes that were set aside. More than this nobody reads. */
const MOST_CHECK = 6;
const MOST_ASIDE = 12;
/** How far back other notes count for or against a new one. */
const KNOWN_DAYS = 60;

type Job = { day: string; asked: boolean; looking?: boolean; done: number; of: number; stop: AbortController; began: number };

export class Writer {
  config: Config;
  ledger: Ledger;
  /** True when nobody is using the PC. */
  away: () => boolean;
  log: (line: string) => void;
  deps: Deps;
  job: Job | null = null;
  download: { model: string; done: number } | null = null;
  problem: { code: string; text: string } | null = null;
  /** The key that was turned down. */
  private badKey: string | null = null;
  ready: 'yes' | 'no-model' | 'no-ollama' | 'no-key' | null = null;
  retryAt = 0;
  spent = { night: '', ms: 0 };

  constructor(config: Config, ledger: Ledger, away: () => boolean, log: (line: string) => void = () => {}, deps: Partial<Deps> = {}) {
    this.config = config;
    this.ledger = ledger;
    this.away = away;
    this.log = log;
    this.deps = { ...real, ...deps };
  }

  /** The oldest finished day with no notes, as long as its raw data is still here. */
  due(): string | null {
    const now = this.deps.now();
    const read = Number(this.ledger.get('cursor')) || 0;
    for (let back = this.config.rawDays - 1; back >= 1; back--) {
      const noon = new Date(now);
      noon.setHours(12, 0, 0, 0);
      const key = dayKey(noon.getTime() - back * DAY);
      const [from, to] = dayRange(key);
      if (now < to + SETTLE || read < to || this.ledger.noteDay(key)?.whole) continue;
      if (this.used(from, to) >= TOO_LITTLE) return key;
    }
    return null;
  }

  private used(from: number, to: number) {
    return this.ledger.blocks(from, to).reduce((n, b) => n + (b.kind === 'active' ? Math.min(b.end, to) - Math.max(b.start, from) : 0), 0);
  }

  /** On how many days code saw each game and each artist. */
  private counted(upto: number): Map<string, number> {
    const days = new Map<string, Set<string>>();
    const add = (name: string, day: string) => { if (name) days.set(name, (days.get(name) ?? new Set()).add(day)); };
    const since = upto - 30 * DAY;
    for (const p of played(this.ledger, since, upto)) add(p.name, p.day);
    for (const p of allPlays(this.ledger.habits(dayKey(since), dayKey(upto)), this.ledger.plays(since, upto))) add(p.artist, dayKey(p.start));
    return new Map([...days].map(([n, d]) => [n, d.size]));
  }

  /** Looks for Ollama and the model, so the page can say what is missing before anything fails. A closed Ollama is fine. */
  async look() {
    if (isRemote(this.config.notes.model)) {
      this.ready = this.deps.key() ? 'yes' : 'no-key';
      // Only a new key can help before the next try. Asking again every minute helps nothing.
      if (this.ready === 'yes' && this.problem?.code === 'no-key' && this.deps.key() !== this.badKey) { this.problem = null; this.retryAt = 0; }
      return;
    }
    const list = await this.deps.models();
    const name = this.config.notes.model;
    const has = list?.some((m) => m.name === name || m.name === `${name}:latest`);
    if (list && has !== (this.ledger.get('model') === name)) this.ledger.set('model', has ? name : '');
    this.ready = list || this.deps.found() ? (has ?? this.ledger.get('model') === name) ? 'yes' : 'no-model' : 'no-ollama';
    if (this.ready === 'yes' && ['no-model', 'no-ollama'].includes(this.problem?.code ?? '')) { this.problem = null; this.retryAt = 0; }
  }

  /** Called every minute. Starts work at the chosen time, or later once you step away. Steps aside when you are back. */
  tick() {
    const now = this.deps.now();
    const { on, at } = this.config.notes;
    const d = new Date(now);
    const [h, m] = at.split(':').map(Number);
    const slot = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
    const free = this.away();
    if (this.job && !this.job.asked) {
      this.spent.ms += MIN;
      if (!on || !free) return this.stop('you are back');
      if (this.spent.ms > SLOT) return this.stop('the slot is used up');
      return;
    }
    if (!on || this.job || this.download || !free || this.ready !== 'yes' || now < slot || now < this.retryAt) return;
    const night = dayKey(now);
    if (this.spent.night !== night) this.spent = { night, ms: 0 };
    if (this.spent.ms > SLOT) return;
    const day = this.due();
    if (day) void this.write(day, false);
  }

  stop(why = 'stopped by you') {
    if (this.job) this.log(`notes for ${this.job.day} paused, ${why}`);
    this.job?.stop.abort();
  }

  /** Writes the notes for one day. Resolves when it is saved, stopped or failed. It never throws. */
  async write(day: string, asked: boolean): Promise<void> {
    if (this.job) return;
    const now = this.deps.now();
    const job: Job = this.job = { day, asked, done: 0, of: 0, stop: new AbortController(), began: now };
    this.problem = null;
    let model: Model | null = null;
    let close = async () => {};
    const dropped: Dropped[] = [];
    try {
      const [from, end] = dayRange(day);
      const upto = Math.min(end, now);
      const name = this.config.notes.model;
      const remote = isRemote(name);
      const where = remote ? 'gpu' : await this.deps.place();
      if (!remote) {
        if (!this.deps.memory(where)) throw new NotReady('no-memory', 'Not enough free memory for the AI model right now.');
        close = await this.deps.wake();
      }
      model = remote ? await this.deps.remote(name, job.stop.signal) : await this.deps.open(name, where, job.stop.signal);
      const media = new Media(this.config);
      const senses = model.senses && media.ready ? sensesOf(model, media, { get: (k) => this.ledger.part(day, k, name), set: (k, v) => this.ledger.savePart(day, k, name, v) }, AT_ONCE,
        (done, of) => { job.stop.signal.throwIfAborted(); Object.assign(job, { looking: true, done, of }); }) : undefined;
      if (model.senses && !senses) this.log('no ffmpeg here, so only the text can be read');
      const parts = await this.deps.parts(this.config, from, upto, senses);
      job.looking = false;
      job.done = 0;
      job.of = parts.length;
      const reader = model;
      // Games come first, because what happens in one is not your day.
      const known = gameNames(this.ledger);
      const { played: seen } = await withGames(model, this.config, from, upto, parts, known, new Set(Object.entries(said(this.ledger)).filter(([, yes]) => !yes).map(([n]) => n)));
      addFound(this.ledger, seen.map((g) => g.name).filter((n) => !known.has(n)));
      let missed = 0;
      const drafts: Draft[] = (await inParallel(parts, remote ? AT_ONCE : 1, async (p, at) => {
        job.stop.signal.throwIfAborted();
        let got = this.ledger.part(day, p.hash, name);
        for (let n = 1; !got && n <= 2; n++) {
          try {
            this.ledger.savePart(day, p.hash, name, got = await readPart(reader, p, dropped, media));
          } catch (e) {
            if (job.stop.signal.aborted || e instanceof NotReady) throw e;
            this.log(`part ${at + 1} of ${parts.length} failed: ${(e as Error).message}`);
          }
        }
        // One stubborn part must not hold up the whole day, or every day after it.
        if (!got && ++missed * 2 > parts.length) throw new Error('too many parts could not be read');
        job.done++;
        return got ?? [];
      })).flat();
      const around: Around = { notes: this.ledger.known(day, KNOWN_DAYS), counted: this.counted(upto) };
      const rated = rateAll(joined(this.ledger.unseen(day, drafts)), kindOf, around);
      const sorted = (w: ReturnType<typeof whereOf>, most: number) => rated.filter((d) => whereOf(d.trust!.score) === w).sort((a, b) => b.trust!.score - a.trust!.score).slice(0, most);
      const picked = await addParts(model, await choose(model, rated.filter((d) => whereOf(d.trust!.score) === 'in')));
      // The dates are known only now, and two notes can name two dates for one thing.
      const sure = picked.map((d) => ({ ...d, trust: rate(d, kindOf(d), { ...around, notes: [...around.notes, ...picked.filter((x) => x !== d).map((x) => ({ text: x.text, day, start: x.proofs[0].start, kind: kindOf(x), date: x.parts?.date }))] }) }));
      const notes = [...sure, ...sorted('check', MOST_CHECK), ...sorted('aside', MOST_ASIDE)];
      job.stop.signal.throwIfAborted();
      this.ledger.saveNotes({ day, whole: upto === end && now >= end + SETTLE, upto, model: name, made: this.deps.now(), missed }, notes);
      // Counts only. What you did stays out of the log.
      this.log(`notes for ${day}: ${sure.length} kept, ${notes.length - sure.length} not sure enough, ${drafts.length} proven, ${dropped.length} thrown out, ${parts.length} parts, ${missed} missed, ${senses ? `${senses.tally.looked} pictures and ${senses.tally.videos} clips seen, ${senses.tally.heard} sounds heard, ${senses.tally.missed} not, ` : ''}${remote ? 'on OpenRouter' : `on the ${where}`}, ${Math.round((this.deps.now() - job.began) / SEC)} s`);
    } catch (e) {
      if (!job.stop.signal.aborted) {
        this.retryAt = this.deps.now() + RETRY;
        const known = e instanceof NotReady;
        this.badKey = known && e.code === 'no-key' ? this.deps.key() : null;
        this.problem = { code: known ? e.code : 'failed', text: known ? e.message : 'The notes could not be written. Trying again later.' };
        this.log(`notes for ${day} failed: ${(e as Error).message}`);
      }
    } finally {
      await model?.release();
      await close();
      this.job = null;
    }
  }

  async getModel(): Promise<void> {
    if (this.download || this.job) return;
    const model = this.config.notes.model;
    const d = this.download = { model, done: 0 };
    this.problem = null;
    let close = async () => {};
    try {
      close = await this.deps.wake();
      this.log(`downloading ${model}`);
      await this.deps.pull(model, (x) => { d.done = x; }, AbortSignal.timeout(6 * HOUR));
      this.retryAt = 0;
      this.log(`${model} is ready`);
    } catch (e) {
      this.problem = { code: e instanceof NotReady ? e.code : 'download', text: (e as Error).message };
      this.log(`download failed: ${(e as Error).message}`);
    } finally {
      await this.look();
      await close();
      this.download = null;
    }
  }

  /** What the page shows for one day. */
  view(day: string) {
    const { on, at, model } = this.config.notes;
    const d = this.ledger.noteDay(day);
    const job = this.job && this.job.day === day ? { done: this.job.done, of: this.job.of, looking: !!this.job.looking } : null;
    return {
      on, at, model, list: this.ledger.notes(day).map((n) => ({ ...n, where: n.verdict === 'kept' || !n.trust ? 'in' : whereOf(n.trust.score) })), made: d?.made ?? null, upto: d?.upto ?? null, whole: d?.whole ?? false, by: d?.model ?? null, missed: d?.missed ?? 0,
      job, ready: this.ready, busy: !!this.job, download: this.download?.done ?? null, problem: this.problem,
    };
  }
}
