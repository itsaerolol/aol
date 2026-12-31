import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Draft, Group, Kind, Proof } from './notes.ts';
import type { Parts } from './parts.ts';
import type { DayHabits } from './habits.ts';
import { alike, isTheirs, kindOf, wordsOf } from './notes.ts';
import { type Choice, newSalt, type Refused, refuses, scramble, type Verdict, yourWords } from './review.ts';
import { standOf } from './parts.ts';
import { GO_IN, type Known, type Trust, whereOf } from './trust.ts';
import { INSIDE } from './classify.ts';
import { DAY, dayKey, dayRange, MIN, SEC } from './time.ts';

export type State =
  | 'recording' | 'locked' | 'starting' | 'restarting' | 'attention' | 'paused' | 'quiet' | 'asleep' | 'off' | 'closed';
export type Span = { start: number; end: number; state: State; detail: string | null };
export type Block = {
  start: number; end: number; kind: 'active' | 'away';
  app: string; site: string | null; project: string | null; title: string | null;
};
export type Note = { id: number; day: string; group: Group; kind: Kind; text: string; proofs: Proof[]; parts: Parts | null;
  /** What you said about it, and the AI's own words if you changed them. */
  verdict: Verdict; was: string | null;
  /** How sure it is, and which rules it passed. Null for notes from before the rules. */
  trust: Trust | null };
export type NoteDay = { day: string; whole: boolean; upto: number; model: string; made: number; missed: number };
export type Song = { song: string; artist: string; app: string };
export type Played = Song & { start: number; end: number };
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
  source TEXT NOT NULL, app TEXT, site TEXT, project TEXT, quote TEXT NOT NULL, frame INTEGER, clip INTEGER, saw INTEGER);
CREATE INDEX IF NOT EXISTS proofs_note ON proofs(note);
CREATE TABLE IF NOT EXISTS note_days (day TEXT PRIMARY KEY, whole INTEGER NOT NULL, upto INTEGER NOT NULL, model TEXT NOT NULL,
  made INTEGER NOT NULL, missed INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS note_parts (day TEXT NOT NULL, hash TEXT NOT NULL, model TEXT NOT NULL, drafts TEXT NOT NULL, PRIMARY KEY (day, hash, model));
CREATE TABLE IF NOT EXISTS plays (
  id INTEGER PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, song TEXT NOT NULL, artist TEXT NOT NULL, app TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS plays_end ON plays(end);
CREATE TABLE IF NOT EXISTS patterns (key TEXT PRIMARY KEY, verdict TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS forgotten (id INTEGER PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, theirs INTEGER NOT NULL, words TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS habits (day TEXT PRIMARY KEY, data TEXT NOT NULL);
`;

/** The small lasting record. Raw data goes after a week, this stays. */
export class Ledger {
  db: DatabaseSync;
  /** The key for forgotten words is not in the database, so a copy of that alone tells nothing. */
  private saltFile: string | null = null;

  /** Tools that only look open it read only, so they can never change or lock anything. */
  constructor(path: string, look = false) {
    if (look) {
      this.db = new DatabaseSync(path, { readOnly: true });
      this.db.exec('PRAGMA busy_timeout=5000;');
      return;
    }
    if (path !== ':memory:') { mkdirSync(dirname(path), { recursive: true }); this.saltFile = join(dirname(path), 'forget.key'); }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
    this.db.exec(SCHEMA);
    const columns = (this.db.prepare('PRAGMA table_info(notes)').all() as any[]).map((c) => c.name);
    if (!columns.includes('kind')) this.db.exec("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT ''");
    if (!columns.includes('parts')) this.db.exec('ALTER TABLE notes ADD COLUMN parts TEXT');
    if (!columns.includes('verdict')) this.db.exec("ALTER TABLE notes ADD COLUMN verdict TEXT NOT NULL DEFAULT ''");
    if (!columns.includes('was')) this.db.exec('ALTER TABLE notes ADD COLUMN was TEXT');
    if (!columns.includes('before')) this.db.exec('ALTER TABLE notes ADD COLUMN before TEXT');
    if (!columns.includes('trust')) this.db.exec('ALTER TABLE notes ADD COLUMN trust REAL');
    if (!columns.includes('rules')) this.db.exec('ALTER TABLE notes ADD COLUMN rules TEXT');
    this.db.prepare(`UPDATE blocks SET site=NULL WHERE site IN (${INSIDE.map(() => '?').join()})`).run(...INSIDE);
    const has = (this.db.prepare('PRAGMA table_info(proofs)').all() as any[]).map((c) => c.name);
    for (const c of ['frame', 'clip', 'saw']) if (!has.includes(c)) this.db.exec(`ALTER TABLE proofs ADD COLUMN ${c} INTEGER`);
    if (!has.includes('how')) this.db.exec('ALTER TABLE proofs ADD COLUMN how TEXT');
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

  /** The PC was off only until you signed in. What came after is time that Vitoz missed, and it says so. */
  splitOff(from: number, signedIn: number, to: number, detail: string) {
    if (signedIn <= from || to - signedIn < 2 * MIN) return;
    const s = this.db.prepare("SELECT id, start, end FROM spans WHERE state='off' AND start>=? AND start<? AND end>? AND end<=?").get(from - SEC, signedIn, signedIn, to + SEC) as any;
    if (!s) return;
    this.tx(() => {
      this.db.prepare('UPDATE spans SET end=? WHERE id=?').run(signedIn, s.id);
      this.addSpan({ start: signedIn, end: s.end, state: 'closed', detail });
    });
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
  part<T = Draft[]>(day: string, hash: string, model: string): T | null {
    const r = this.db.prepare('SELECT drafts FROM note_parts WHERE day=? AND hash=? AND model=?').get(day, hash, model) as any;
    return r ? JSON.parse(r.drafts) : null;
  }

  savePart(day: string, hash: string, model: string, drafts: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO note_parts(day,hash,model,drafts) VALUES(?,?,?,?)').run(day, hash, model, JSON.stringify(drafts));
  }

  private salt(): string {
    if (this.saltFile && existsSync(this.saltFile)) return readFileSync(this.saltFile, 'utf8').trim();
    const salt = this.get('salt') ?? newSalt();
    if (!this.saltFile) { this.set('salt', salt); return salt; }
    writeFileSync(this.saltFile, salt, { mode: 0o600 });
    this.db.prepare("DELETE FROM meta WHERE k='salt'").run();
    return salt;
  }

  /** The next number for a note or a proof. One is never used twice, so a page that is a bit behind can't change the wrong one. */
  private next(table: 'notes' | 'proofs'): number {
    const n = Math.max(Number(this.get(`next ${table}`)) || 1, ((this.db.prepare(`SELECT MAX(id) AS id FROM ${table}`).get() as any).id ?? 0) + 1);
    this.set(`next ${table}`, String(n + 1));
    return n;
  }

  /** Deleted text also sits in the file that holds the newest changes until that is emptied. */
  private flush() { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); }

  hasNote(id: number): boolean { return !!this.db.prepare('SELECT 1 FROM notes WHERE id=?').get(id); }

  /** Every note you turned down, from any day. */
  private refused(): Refused[] {
    const salt = this.salt();
    return [
      ...(this.db.prepare("SELECT day, kind, grp, text FROM notes WHERE verdict='rejected'").all() as any[])
        .map((n) => ({ day: n.day, kind: n.kind || kindOf({ group: n.grp, text: n.text, proofs: [] }), theirs: isTheirs(n), words: scramble(salt, wordsOf(n.text)) })),
      ...(this.db.prepare('SELECT day, kind, theirs, words FROM forgotten').all() as any[]).map((n) => ({ ...n, theirs: !!n.theirs, words: JSON.parse(n.words) })),
    ];
  }

  /** Leaves out what you turned down, and what you already kept in your own words. */
  unseen(day: string, drafts: Draft[]): Draft[] {
    const [no, salt] = [this.refused(), this.salt()];
    const yours = this.notes(day).filter((n) => n.verdict === 'kept').flatMap((n) => [n.text, ...(n.was ? [n.was] : [])]);
    return drafts.filter((d) => !refuses(no, salt, day, { text: d.text, kind: kindOf(d) }) && !yours.some((t) => alike(t, d.text)));
  }

  /** Your word on one note. Gives back its day, or null when there is no such note or nothing to save. */
  review(id: number, choice: Choice, text?: unknown): string | null {
    const day = this.tx(() => {
      const n = this.db.prepare('SELECT * FROM notes WHERE id=?').get(id) as any;
      if (!n) return null;
      const save = (verdict: Verdict, words: string, was: string | null) => {
        const parts: Parts | null = n.parts ? JSON.parse(n.parts) : null;
        if (parts && words !== n.text) Object.assign(parts, { stand: standOf({ group: n.grp, kind: n.kind, text: words, ms: 0, proofs: [] }), who: parts.who.filter((w) => words.includes(w)), things: parts.things.filter((w) => words.includes(w)), where: parts.where && words.includes(parts.where) ? parts.where : null });
        const same = verdict === n.verdict && words === n.text;
        this.db.prepare('UPDATE notes SET verdict=?, text=?, was=?, parts=?, before=? WHERE id=?').run(verdict, words, was, parts && JSON.stringify(parts), same ? n.before : JSON.stringify({ verdict: n.verdict, text: n.text, was: n.was, parts: n.parts }), id);
      };
      const before = n.before ? JSON.parse(n.before) : null;
      if (choice === 'keep') save('kept', n.text, n.was);
      else if (choice === 'reject') save('rejected', n.text, n.was);
      else if (choice === 'back') {
        // One step back, to exactly what it was. Your own words are never lost to an undo.
        const b = before ?? { verdict: '', text: n.verdict === 'rejected' ? n.text : n.was ?? n.text, was: n.verdict === 'rejected' ? n.was : null, parts: n.parts };
        if (!before && b.was) b.verdict = 'kept';
        this.db.prepare('UPDATE notes SET verdict=?, text=?, was=?, parts=?, before=NULL WHERE id=?').run(b.verdict, b.text, b.was, b.parts, id);
      }
      else if (choice === 'edit') {
        const words = yourWords(text);
        if (!words) return null;
        const first = n.was ?? n.text;
        save('kept', words, words === first ? null : first);
      } else {
        const add = this.db.prepare('INSERT INTO forgotten(day,kind,theirs,words) VALUES(?,?,?,?)');
        const kind = n.kind || kindOf({ group: n.grp, text: n.text, proofs: [] });
        const gone: string[] = [...new Set<string>([n.text, n.was, before?.text].filter(Boolean))];
        for (const t of gone) add.run(n.day, kind, isTheirs({ text: t }) ? 1 : 0, JSON.stringify(scramble(this.salt(), wordsOf(t))));
        this.db.prepare('DELETE FROM notes WHERE id=?').run(id);
        // The half finished work of that day holds the same note, and what a model saw or heard can hold its proof.
        this.db.prepare("DELETE FROM note_parts WHERE day=? AND hash LIKE '%:%'").run(n.day);
        for (const p of this.db.prepare("SELECT rowid AS id, drafts FROM note_parts WHERE day=? AND hash NOT LIKE '%:%'").all(n.day) as any[]) {
          const list = JSON.parse(p.drafts);
          if (Array.isArray(list)) this.db.prepare('UPDATE note_parts SET drafts=? WHERE rowid=?').run(JSON.stringify(list.filter((d: Draft) => !gone.some((t) => alike(t, d?.text ?? '')))), p.id);
        }
      }
      return n.day as string;
    });
    if (choice === 'forget' && day) this.flush();
    return day;
  }

  /** What you said about patterns. */
  patternWords(): Map<string, { verdict: 'kept' | 'rejected'; text: string }> {
    return new Map((this.db.prepare('SELECT key, verdict, text FROM patterns').all() as any[]).map((r) => [r.key, { verdict: r.verdict, text: r.text }]));
  }

  sayPattern(key: string, text: string, verdict: 'kept' | 'rejected' | null) {
    if (verdict) this.db.prepare('INSERT OR REPLACE INTO patterns(key,verdict,text) VALUES(?,?,?)').run(key, verdict, text);
    else this.db.prepare('DELETE FROM patterns WHERE key=?').run(key);
  }

  /** How often the AI was right, by your own marks. */
  reviews(): { right: number; fixed: number; wrong: number; left: number } {
    const r = this.db.prepare("SELECT SUM(verdict='kept' AND was IS NULL) AS yes, SUM(verdict='kept' AND was IS NOT NULL) AS fixed, SUM(verdict='rejected') AS wrong, SUM(verdict='') AS unread FROM notes").get() as any;
    return { right: r.yes ?? 0, fixed: r.fixed ?? 0, wrong: r.wrong ?? 0, left: r.unread ?? 0 };
  }

  /** Your marks against the number each note had. This is the answer key for your real days, and it stays on this PC. */
  marks(): Record<'in' | 'check' | 'aside', { right: number; wrong: number }> {
    const out = { in: { right: 0, wrong: 0 }, check: { right: 0, wrong: 0 }, aside: { right: 0, wrong: 0 } };
    for (const n of this.db.prepare("SELECT trust, verdict, was FROM notes WHERE verdict<>'' AND trust IS NOT NULL").all() as any[]) out[whereOf(n.trust)][n.verdict === 'kept' && !n.was ? 'right' : 'wrong']++;
    return out;
  }

  /** What other days say, so a new note can be held against it. */
  known(day: string, back: number): Known[] {
    const from = dayKey(dayRange(day)[0] - back * DAY + DAY / 2);
    return this.notesIn(from, day).filter((n) => n.day !== day || n.verdict === 'kept')
      .map((n) => ({ text: n.text, day: n.day, start: n.proofs[0]?.start ?? dayRange(n.day)[0], kind: n.kind, date: n.parts?.date, stand: n.parts?.stand, rejected: n.verdict === 'rejected' }));
  }

  /** The day counts as done only in the same step that saves its notes. What you said about a note outlives a rewrite. */
  saveNotes(d: NoteDay, drafts: Draft[]) {
    this.tx(() => {
      const fresh = this.unseen(d.day, drafts);
      this.db.prepare("DELETE FROM notes WHERE day=? AND verdict=''").run(d.day);
      const note = this.db.prepare('INSERT INTO notes(id,day,grp,text,model,made,kind,parts,trust,rules) VALUES(?,?,?,?,?,?,?,?,?,?)');
      const proof = this.db.prepare('INSERT INTO proofs(id,note,start,end,source,app,site,project,quote,frame,clip,saw,how) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const n of fresh) {
        const id = this.next('notes');
        note.run(id, d.day, n.group, n.text, d.model, d.made, kindOf(n), n.parts ? JSON.stringify(n.parts) : null, n.trust?.score ?? null, n.trust ? JSON.stringify(n.trust.rules) : null);
        for (const p of n.proofs) proof.run(this.next('proofs'), id, p.start, p.end, p.source, p.app, p.site, p.project, p.quote, p.frame ?? null, p.clip ?? null, p.saw ? 1 : null, p.how ?? null);
      }
      this.db.prepare('INSERT OR REPLACE INTO note_days(day,whole,upto,model,made,missed) VALUES(?,?,?,?,?,?)').run(d.day, d.whole ? 1 : 0, d.upto, d.model, d.made, d.missed);
      if (d.whole) this.db.prepare('DELETE FROM note_parts WHERE day=?').run(d.day);
    });
  }

  noteDay(day: string): NoteDay | null {
    const r = this.db.prepare('SELECT * FROM note_days WHERE day=?').get(day) as any;
    return r ? { ...r, whole: !!r.whole } : null;
  }

  notes(day: string): Note[] { return this.notesIn(day, day); }

  notesIn(from: string, to: string): Note[] {
    const proofs = this.db.prepare('SELECT id,start,end,source,app,site,project,quote,frame,clip,saw,how FROM proofs WHERE note=? ORDER BY start');
    return (this.db.prepare('SELECT id, day, grp, kind, text, parts, verdict, was, trust, rules FROM notes WHERE day>=? AND day<=? ORDER BY day, id').all(from, to) as any[])
      .map((n) => { const p = proofs.all(n.id) as any; return { id: n.id, day: n.day, group: n.grp, kind: n.kind || kindOf({ group: n.grp, text: n.text, proofs: p }), text: n.text, proofs: p, parts: n.parts ? JSON.parse(n.parts) : null, verdict: n.verdict, was: n.was, trust: n.trust === null ? null : { score: n.trust, rules: JSON.parse(n.rules ?? '[]') } }; });
  }

  proof(id: number): { frame: number | null; clip: number | null } | null {
    return (this.db.prepare('SELECT frame, clip FROM proofs WHERE id=?').get(id) as any) ?? null;
  }

  /** Notes of one kind across days, newest first, with the project their proof points at. */
  recent(kind: Kind, from: string): { day: string; group: Group; text: string; project: string | null; verdict: Verdict }[] {
    return this.db.prepare(`SELECT n.day, n.verdict, n.grp AS "group", n.text, (SELECT p.project FROM proofs p WHERE p.note=n.id AND p.project IS NOT NULL LIMIT 1) AS project
      FROM notes n WHERE n.kind=? AND n.verdict<>'rejected' AND (n.verdict='kept' OR n.trust IS NULL OR n.trust>=?) AND n.day>=? ORDER BY n.day DESC, n.id DESC LIMIT 200`).all(kind, GO_IN, from) as any;
  }

  /** The same song seen again within two readings is one play. A short pause does not split it either. */
  play(s: Song, now: number, every: number) {
    const last = this.db.prepare('SELECT id, end FROM plays WHERE song=? AND artist=? AND app=? AND end>? ORDER BY end DESC LIMIT 1').get(s.song, s.artist, s.app, now - 4 * every) as any;
    if (last) this.db.prepare('UPDATE plays SET end=? WHERE id=?').run(Math.max(last.end, now), last.id);
    else this.db.prepare('INSERT INTO plays(start,end,song,artist,app) VALUES(?,?,?,?,?)').run(now, now + every, s.song, s.artist, s.app);
  }

  plays(from: number, to: number): Played[] {
    return this.db.prepare('SELECT start,end,song,artist,app FROM plays WHERE end>? AND start<? ORDER BY start').all(from, to) as any;
  }

  /** Counts for one day, kept after the raw data is gone. */
  saveHabits(day: string, data: DayHabits) {
    this.db.prepare('INSERT OR REPLACE INTO habits(day,data) VALUES(?,?)').run(day, JSON.stringify(data));
  }

  habits(from: string, to: string): DayHabits[] {
    return (this.db.prepare('SELECT data FROM habits WHERE day>=? AND day<=? ORDER BY day').all(from, to) as any[]).map((r) => JSON.parse(r.data));
  }

  /** Window titles can hold private words, so they leave with the raw data. */
  forgetTitles(now: number, days: number) {
    const titles = this.db.prepare('UPDATE blocks SET title=NULL WHERE title IS NOT NULL AND end<?').run(now - days * DAY).changes;
    const parts = this.db.prepare('DELETE FROM note_parts WHERE day<?').run(dayKey(now - (days + 1) * DAY)).changes;
    if (titles || parts) this.flush();
  }
}
