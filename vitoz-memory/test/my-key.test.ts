import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/ledger.ts';
import type { Draft } from '../src/notes.ts';
import { mark, myKey } from './my-key.ts';

test('your word on earlier notes is the answer key for new ones', () => {
  const l = new Ledger(':memory:');
  const t = new Date(2026, 10, 10, 12).getTime();
  const d = (text: string): Draft => ({ group: 'life', kind: 'once', text, ms: 1, proofs: [{ start: t, end: t + 1, source: 'screen', app: 'Discord', site: null, project: null, quote: text }] });
  l.saveNotes({ day: '2026-11-10', whole: true, upto: t, model: 'm', made: t, missed: 0 }, [d('Booked a climbing lesson.'), d('Moved to Lisbon.'), d('Ordered green paint.'), d('Baked rye bread.')]);
  const [a, b, c, e] = l.notes('2026-11-10');
  l.review(a.id, 'keep'); l.review(b.id, 'reject'); l.review(c.id, 'edit', 'Returned the green paint to the store.');
  const key = myKey(l, '2026-11-10');
  assert.deepEqual(key, { yes: ['Booked a climbing lesson.', 'Returned the green paint to the store.'], no: ['Moved to Lisbon.', 'Ordered green paint.'] });
  const m = mark([d('Booked a climbing lesson.'), d('Moved to Lisbon.'), d('Baked rye bread.')], key);
  assert.deepEqual([m.right.length, m.wrong.length, m.open.map((n) => n.text), m.missing], [1, 1, [e.text], ['Returned the green paint to the store.']]);
  l.close();
});
