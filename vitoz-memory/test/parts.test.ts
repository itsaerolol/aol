import test from 'node:test';
import assert from 'node:assert/strict';
import { addParts, dateOf, standOf } from '../src/parts.ts';
import { type Draft, kindOf } from '../src/notes.ts';
import type { Model } from '../src/ollama.ts';

const said = new Date(2026, 9, 6, 15).getTime(); // A Tuesday.
test('words for a time become a day and a clock time', () => {
  for (const [words, want] of [
    ['October 9, 8 PM', '2026-10-09T20:00'], ['Saturday at 7', '2026-10-10T19:00'], ['Wednesday at three', '2026-10-07T15:00'], ['tomorrow', '2026-10-07'],
    ['Thursday the fifteenth', '2026-10-15'], ['the twenty first', '2026-10-21'], ['the 2nd', '2026-11-02'], ['Tuesday', '2026-10-13'], ['Monday at ten in the morning', '2026-10-12T10:00'],
    ['January 4', '2027-01-04'], ['by 11:59 PM on Friday, October 16', '2026-10-16T23:59'], ['tonight at 9:30 PM', '2026-10-06T21:30'], ['Friday at 12 AM', '2026-10-09T00:00'], ['soon', null], ['in the morning', null], ['maybe later', null],
  ] as const) assert.equal(dateOf(words, said), want, words);
});

const note = (text: string, quote: string, more: Partial<Draft> = {}): Draft => ({ group: 'life', text, ms: 1, proofs: [{ start: said, end: said, source: 'screen', app: 'Discord', site: null, project: null, quote }], ...more });
test('a note is split into parts, and a part that is not in the proof is left out', async () => {
  let prompt = '';
  const model: Model = { name: 'm', release: async () => {}, ask: async (a) => { prompt = a.prompt; return { notes: [
    { note: 1, topic: 'food', who: ['Theo', 'Karen', 'you'], where: 'Kumo', things: ['ramen'], when: 'Saturday at 7' },
    { note: 2, topic: 'nonsense', who: [], where: 'Paris', things: ['Orchard'], when: 'on Sunday' }] }; } };
  const list = [note('Planned ramen with Theo at Kumo.', 'Theo: ramen, Saturday at 7 at Kumo?'), note('Your agents fixed the login.', 'Fixed the login bug', { group: 'projects' })];
  list[1].proofs[0].project = 'Orchard';
  const got = await addParts(model, list);
  assert.deepEqual(got[0].parts, { topic: 'food', stand: 'planned', who: ['Theo'], where: 'Kumo', things: ['ramen'], when: 'Saturday at 7', date: '2026-10-10T19:00' });
  assert.deepEqual(got[1].parts, { topic: 'work', stand: 'done', who: [], where: null, things: ['Orchard'], when: null, date: null });
  assert.ok(prompt.includes('1. Planned ramen'));
  const broken = await addParts({ ...model, ask: async () => { throw new Error('nope'); } }, list);
  assert.equal(broken[0].parts!.topic, 'other', 'a failed sort never costs a note');
  assert.deepEqual(['Decided on walnut.', 'Learned that class moved.', 'Started the essay.', 'Ordered boots.'].map((t) => standOf(note(t, 'x'))), ['decided', 'learned', 'started', 'done']);
});

test('a weekday with a number is that day, not the next one of that name', () => {
  const said = new Date(2026, 4, 15, 22).getTime(); // A Friday.
  assert.equal(dateOf('Tuesday 12', said), '2026-05-12');
  assert.equal(dateOf('Thursday 14th at 9 AM', said), '2026-05-14T09:00');
  assert.equal(dateOf('Saturday 2 pm', said), '2026-05-16T14:00');
  assert.equal(dateOf('Monday', said), '2026-05-18');
});

test('news you were told is not filed as something about you', () => {
  const note = (text: string) => ({ group: 'life', text, kind: 'about', proofs: [{ project: null }] }) as any;
  assert.equal(kindOf(note('Learned that Kim is the team lead.')), 'once');
  assert.equal(kindOf(note('Liked quiet keyboards.')), 'about');
});
