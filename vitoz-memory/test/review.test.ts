// Your word on a note: it has to last, whatever the AI writes later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/ledger.ts';
import type { Draft, Kind } from '../src/notes.ts';
import { DAY } from '../src/time.ts';

const day = '2026-11-10';
const parts = { topic: 'work', stand: 'done', who: ['Petra'], where: null, things: ['pie list'], when: null, date: null } as Draft['parts'];
const draft = (text: string, kind: Kind = 'once'): Draft => ({ group: 'projects', kind, text, ms: 1, parts, proofs: [{ start: 1, end: 2, source: 'screen', app: 'Mail', site: null, project: null, quote: 'the pie list loads' }] });
const write = (l: Ledger, d: string, ...list: Draft[]) => l.saveNotes({ day: d, whole: true, upto: 1, model: 'm', made: 1, missed: 0 }, list);
const texts = (l: Ledger, d = day) => l.notes(d).filter((n) => n.verdict !== 'rejected').map((n) => n.text);
const id = (l: Ledger, text: string) => l.notes(day).find((n) => n.text === text)!.id;

test('a note you turned down never returns, also in other words', () => {
  const l = new Ledger(':memory:');
  const bad = 'Merged pull request 41 for the pie list.';
  write(l, day, draft(bad), draft('Planned the garden tour.'));
  assert.equal(l.review(id(l, bad), 'reject'), day);
  assert.deepEqual(texts(l), ['Planned the garden tour.']);
  write(l, day, draft('Merged the pull request 41 for pie list.'), draft('Your agents merged pull request 41 for the pie list.'), draft('Planned the garden tour.'));
  assert.deepEqual(texts(l), ['Your agents merged pull request 41 for the pie list.', 'Planned the garden tour.'], 'the right version may still come');
  write(l, '2026-11-12', draft(bad));
  assert.deepEqual(texts(l, '2026-11-12'), [], 'nor a few days later');
  write(l, '2026-12-01', draft(bad));
  assert.equal(texts(l, '2026-12-01').length, 1, 'a one-off thing can happen again');
  assert.equal(l.review(id(l, bad), 'back'), day);
  assert.ok(texts(l).includes(bad), 'you can change your mind');
  l.close();
});

test('something wrong about you is wrong on every day', () => {
  const l = new Ledger(':memory:');
  write(l, day, draft('Plays the banjo on weekends.', 'about'));
  l.review(id(l, 'Plays the banjo on weekends.'), 'reject');
  assert.deepEqual(l.recent('about', '0000-00-00'), []);
  write(l, '2027-03-01', draft('Plays banjo on weekends.', 'about'));
  assert.deepEqual(texts(l, '2027-03-01'), []);
  l.close();
});

test('your words win, and outlive a rewrite', () => {
  const l = new Ledger(':memory:');
  const first = 'Sent the pie list to Petra.';
  write(l, day, draft(first));
  const n = id(l, first);
  assert.equal(l.review(n, 'edit', '   '), null, 'empty words are not saved');
  assert.equal(l.review(n, 'edit', 'x'.repeat(300)), null);
  l.review(n, 'edit', '  Planned to send the cake list. ');
  const [mine] = l.notes(day);
  assert.deepEqual([mine.text, mine.was, mine.verdict, mine.parts!.stand, mine.parts!.who, mine.parts!.things], ['Planned to send the cake list.', first, 'kept', 'planned', [], []]);
  write(l, day, draft(first), draft('Planned the garden tour.'));
  assert.deepEqual(texts(l), ['Planned to send the cake list.', 'Planned the garden tour.'], 'the old words do not come back beside yours');
  assert.equal(l.notes(day)[0].proofs.length, 1, 'the proof stays');
  l.review(n, 'back');
  assert.deepEqual([l.notes(day)[0].text, l.notes(day)[0].was], [first, null]);
  l.review(n, 'keep');
  write(l, day);
  assert.deepEqual(texts(l), [first], 'a note you said is right stays');
  assert.deepEqual(l.reviews(), { right: 1, fixed: 0, wrong: 0, left: 0 });
  l.close();
});

test('forget means gone, with none of its words left', () => {
  const l = new Ledger(':memory:');
  const secret = 'Visited the marzipan clinic with Petra.';
  l.savePart(day, 'abc', 'm', [draft(secret), draft('Planned the garden tour.')]);
  l.saveNotes({ day, whole: false, upto: 1, model: 'm', made: 1, missed: 0 }, [draft(secret), draft('Planned the garden tour.')]);
  assert.equal(l.review(id(l, secret), 'forget'), day);
  const tables = (l.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map((t) => t.name);
  assert.ok(!JSON.stringify(tables.map((t) => l.db.prepare(`SELECT * FROM "${t}"`).all())).match(/marzipan|clinic/i));
  assert.equal(l.part(day, 'abc', 'm')!.length, 1);
  write(l, day, draft(secret), draft('Planned the garden tour.'));
  assert.deepEqual(texts(l), ['Planned the garden tour.'], 'and it still does not come back');
  assert.equal(l.review(9999, 'keep'), null);
  l.close();
});
