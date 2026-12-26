import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Draft, Group, Proof } from './notes.ts';
import { DAY, dayKey, SEC } from './time.ts';

export type State =
  | 'recording' | 'locked' | 'starting' | 'restarting' | 'attention' | 'paused' | 'quiet' | 'asleep' | 'off' | 'closed';
export type Span = { start: number; end: number; state: State; detail: string | null };
export type Block = {
  start: number; end: number; kind: 'active' | 'away';
  app: string; site: string | null; project: string | null; title: string | null;
};
export type Note = { id: number; group: Group; text: string; proofs: Proof[] };
export type NoteDay = { day: string; whole: boolean; upto: number; model: string; made: number; missed: number };
export type Talk = { start: number; end: number; source: 'mic' | 'pc' };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spans (
  id INTEGER PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, state TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS spans_end ON spans(end);
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY, hour INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, kind TEXT NOT NULL,
  app TEXT NOT NULL, site TEXT, project TEXT, title TEXT);
CREATE INDEX IF NOT EXISTS blocks_hour ON blocks(hour);
CREATE TABLE IF NOT EXISTS talk (
  id INTEGER PRIMARY KEY, hour INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, source TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS talk_hour ON talk(hour);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, day TEXT NOT NULL, grp TEXT NOT NULL, text TEXT NOT NULL, model TEXT NOT NULL, made INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS notes_day ON notes(day);
CREATE TABLE IF NOT EXISTS proofs (
  id INTEGER PRIMARY KEY, note INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, start INTEGER NOT NULL, end INTEGER NOT NULL,
  source TEXT NOT NULL, app TEXT, site TEXT, project TEXT, quote TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS proofs_note ON proofs(note);
CREATE TABLE IF NOT EXISTS note_days (day TEXT PRIMARY KEY, whole INTEGER NOT NULL, upto INTEGER NOT NULL, model TEXT NOT NULL,
  made INTEGER NOT NULL, missed INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS note_parts (day TEXT NOT NULL, hash TEXT NOT NULL, model TEXT NOT NULL, drafts TEXT NOT NULL, PRIMARY KEY (day, hash, model));
`;

/** The small lasting record. Raw data goes after a week, this stays. */
export class Ledger {
  db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }

  get(k: string): string | null {
    return (this.db.prepare('SELECT v FROM meta WHERE k=?').get(k) as any)?.v ?? null;
  }

  set(k: string, v: string) {
    this.db.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v);
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  lastSpan(): (Span & { id: number }) | null {
    return (this.db.prepare('SELECT * FROM spans ORDER BY end DESC, id DESC LIMIT 1').get() as any) ?? null;
  }

  addSpan(s: Span) {
    this.db.prepare('INSERT INTO spans(start,end,state,detail) VALUES(?,?,?,?)').run(s.start, s.end, s.state, s.detail);
  }

  /** Stretches the open span to now, or closes it and opens the next one. */
  mark(state: State, now: number, detail: string | null = null) {
    const last = this.lastSpan();
    if (last && now < last.end) return; // the clock went back, so wait for it to catch up
    if (last) this.db.prepare('UPDATE spans SET end=? WHERE id=?').run(now, last.id);
    if (!last || last.state !== state || last.detail !== detail) this.addSpan({ start: now, end: now, state, detail });
  }

  /** Writes the reason for time nobody was watching. */
  fill(state: State, now: number, detail: string | null) {
    const last = this.lastSpan();
    if (last && now - last.end > SEC) this.addSpan({ start: last.end, end: now, state, detail });
  }

  spans(from: number, to: number): Span[] {
    return this.db.prepare('SELECT start,end,state,detail FROM spans WHERE end>? AND start<? AND end>start ORDER BY start')
      .all(from, to) as any;
  }

  replaceHour(hour: number, blocks: Block[], talk: Talk[]) {
    const has = (t: string) => !!this.db.prepare(`SELECT 1 FROM ${t} WHERE hour=? LIMIT 1`).get(hour);
    // An empty read never wipes time already saved. The raw data may simply be gone.
    if (blocks.length || !has('blocks')) {
      this.db.prepare('DELETE FROM blocks WHERE hour=?').run(hour);
      const add = this.db.prepare('INSERT INTO blocks(hour,start,end,kind,app,site,project,title) VALUES(?,?,?,?,?,?,?,?)');
      for (const b of blocks) add.run(hour, b.start, b.end, b.kind, b.app, b.site, b.project, b.title);
    }
    if (talk.length || !has('talk')) {
      this.db.prepare('DELETE FROM talk WHERE hour=?').run(hour);
      const add = this.db.prepare('INSERT INTO talk(hour,start,end,source) VALUES(?,?,?,?)');
      for (const t of talk) add.run(hour, t.start, t.end, t.source);
    }
  }

  blocks(from: number, to: number): Block[] {
    return this.db.prepare('SELECT start,end,kind,app,site,project,title FROM blocks WHERE end>? AND start<? ORDER BY start')
      .all(from, to) as any;
  }

  talk(from: number, to: number): Talk[] {
    return this.db.prepare('SELECT start,end,source FROM talk WHERE end>? AND start<? ORDER BY start').all(from, to) as any;
  }

  firstDay(): number | null {
    return (this.db.prepare('SELECT MIN(s) AS s FROM (SELECT MIN(start) AS s FROM spans UNION SELECT MIN(start) FROM blocks)')
      .get() as any)?.s ?? null;
  }

  /** What one part of the day gave. A stopped night picks up here instead of starting over. */
  part(day: string, hash: string, model: string): Draft[] | null {
    const r = this.db.prepare('SELECT drafts FROM note_parts WHERE day=? AND hash=? AND model=?').get(day, hash, model) as any;
    return r ? JSON.parse(r.drafts) : null;
  }

  savePart(day: string, hash: string, model: string, drafts: Draft[]) {
    this.db.prepare('INSERT OR REPLACE INTO note_parts(day,hash,model,drafts) VALUES(?,?,?,?)').run(day, hash, model, JSON.stringify(drafts));
  }

  /** The day counts as done only in the same step that saves its notes. */
  saveNotes(d: NoteDay, drafts: Draft[]) {
    this.tx(() => {
      this.db.prepare('DELETE FROM notes WHERE day=?').run(d.day);
      const note = this.db.prepare('INSERT INTO notes(day,grp,text,model,made) VALUES(?,?,?,?,?)');
      const proof = this.db.prepare('INSERT INTO proofs(note,start,end,source,app,site,project,quote) VALUES(?,?,?,?,?,?,?,?)');
      for (const n of drafts) {
        const id = note.run(d.day, n.group, n.text, d.model, d.made).lastInsertRowid;
        for (const p of n.proofs) proof.run(id, p.start, p.end, p.source, p.app, p.site, p.project, p.quote);
      }
      this.db.prepare('INSERT OR REPLACE INTO note_days(day,whole,upto,model,made,missed) VALUES(?,?,?,?,?,?)').run(d.day, d.whole ? 1 : 0, d.upto, d.model, d.made, d.missed);
      if (d.whole) this.db.prepare('DELETE FROM note_parts WHERE day=?').run(d.day);
    });
  }

  noteDay(day: string): NoteDay | null {
    const r = this.db.prepare('SELECT * FROM note_days WHERE day=?').get(day) as any;
    return r ? { ...r, whole: !!r.whole } : null;
  }

  notes(day: string): Note[] {
    const proofs = this.db.prepare('SELECT start,end,source,app,site,project,quote FROM proofs WHERE note=? ORDER BY start');
    return (this.db.prepare('SELECT id, grp, text FROM notes WHERE day=? ORDER BY id').all(day) as any[])
      .map((n) => ({ id: n.id, group: n.grp, text: n.text, proofs: proofs.all(n.id) as any }));
  }

  /** Window titles can hold private words, so they leave with the raw data. */
  forgetTitles(now: number, days: number) {
    this.db.prepare('UPDATE blocks SET title=NULL WHERE title IS NOT NULL AND end<?').run(now - days * DAY);
    this.db.prepare('DELETE FROM note_parts WHERE day<?').run(dayKey(now - (days + 1) * DAY));
  }
}
