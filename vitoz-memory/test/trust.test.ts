// The number on a note comes from rules, so each rule can be tested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Item } from '../src/evidence.ts';
import { Ledger } from '../src/ledger.ts';
import { accept, type Draft, joined, kindOf } from '../src/notes.ts';
import { clash, GO_IN, howOf, type Known, rate, rateAll, SET_ASIDE, whereOf } from '../src/trust.ts';
import { search } from '../src/search.ts';
import { DAY } from '../src/time.ts';

const t = new Date(2026, 10, 10, 12).getTime();
const item = (text: string, over: Partial<Item> = {}): Item => ({ start: t, end: t + 60_000, ms: 60_000, source: 'screen', app: 'Chrome', site: null, project: null, title: null, text, ...over });
const note = (i: Item, quote: string, text: string, kind: Draft['kind'] = 'once', group: Draft['group'] = 'life') => { const [d] = accept({ notes: [{ record: 1, quote, note: text, group, kind }] }, [i]); assert.ok(d, text); return d; };
const at = (d: Draft, kind: Draft['kind'] = 'once', around = {}) => rate(d, kind!, { notes: [], ...around });
const failed = (r: ReturnType<typeof rate>) => r.rules.filter((x) => !x.ok).map((x) => x.id);

test('the kind of proof is read off the record', () => {
  const chat = item('Theo: ramen on Saturday?\nYou: Saturday at 7 works for me', { app: 'Discord' });
  assert.equal(howOf(chat, 'Saturday at 7 works for me'), 'typed');
  assert.equal(howOf(chat, 'ramen on Saturday'), 'told');
  assert.equal(howOf(item('Lab 6 report\nSubmitted at 1:39 PM'), 'Submitted at 1:39 PM'), 'receipt');
  assert.equal(howOf(item('PS C:\\x> git commit -m "Fix the menu"'), 'Fix the menu'), 'receipt');
  assert.equal(howOf(item('Merged pull request 52, all tests pass', { app: 'Claude', agent: true }), 'Merged pull request 52'), 'agent');
  assert.equal(howOf(item('Ten calm habits for a better morning'), 'calm habits for a better'), 'page');
  assert.equal(howOf(item('call me', { source: 'mic' }), 'call me'), 'said');
  assert.equal(howOf(item('call me', { source: 'pc' }), 'call me'), 'call');
});

test('good proof goes in, a bare page never does', () => {
  const under = (title: string, text: string) => at(note(item(text, { title }), 'Ridge hiking boots, size 10', 'Ordered Ridge hiking boots, size 10'));
  assert.equal(whereOf(under('Order confirmed, Ridge', 'Ridge hiking boots, size 10, arrive on Monday').score), 'in', 'the title says it is done');
  assert.equal(whereOf(under('Ridge', 'Order confirmed\nRidge hiking boots, size 10').score), 'in');
  assert.equal(whereOf(under('Boots', `Order confirmed\n${'one more line about boots\n'.repeat(9)}Ridge hiking boots, size 10`).score), 'aside', 'a long page is not a receipt');
  assert.equal(whereOf(under('The best boots', 'Ridge hiking boots, size 10').score), 'aside');
  const yes = at(note(item('Your order was placed: Ridge hiking boots, size 10'), 'order was placed: Ridge hiking boots, size 10', 'Ordered Ridge hiking boots, size 10'));
  assert.ok(yes.score >= GO_IN);
  assert.deepEqual(failed(yes), []);
  const page = at(note(item('Ten calm habits for a better morning'), 'calm habits for a better morning', 'Planned better morning habits'));
  assert.ok(page.score < SET_ASIDE);
  assert.ok(failed(page).includes('yours'));
});

test('a habit needs three days, or your own plain words', () => {
  const d = note(item('You: eating ramen again tonight', { app: 'Discord' }), 'eating ramen again tonight', 'Eating ramen again tonight', 'about');
  const one = at(d, 'about');
  assert.equal(whereOf(one.score), 'check');
  assert.equal(one.rules.find((r) => r.id === 'repeat')!.text, 'Seen on 1 of 3 days');
  const other = (n: number): Known => ({ text: 'Eating ramen tonight', day: `2026-11-0${n}`, start: t - (10 - n) * DAY, kind: 'about' });
  assert.equal(whereOf(at(d, 'about', { notes: [other(5)] }).score), 'check');
  assert.equal(at(d, 'about', { notes: [other(5), other(7)] }).rules.find((r) => r.id === 'repeat')!.ok, true);
  assert.equal(at(d, 'about', { notes: [other(5), { ...other(7), rejected: true }] }).rules.find((r) => r.id === 'repeat')!.ok, false, 'one you turned down counts for nothing');
  assert.equal(at(d, 'about', { counted: new Map([['Ramen', 4]]) }).rules.find((r) => r.id === 'repeat')!.ok, true);
  const own = note(item('You: I always prefer window seats', { app: 'Discord' }), 'I always prefer window seats', 'Prefers window seats', 'about');
  assert.equal(whereOf(at(own, 'about').score), 'in');
});

test('two notes that cannot both be true never both go in', () => {
  const say = (text: string, when = 0): Known => ({ text, day: '2026-11-10', start: t + when, kind: 'once' });
  assert.ok(clash(say('Planned to send the weekly digest email'), say('Decided to cancel the weekly digest email')));
  assert.ok(clash({ ...say('Booked dentist cleaning'), date: '2026-11-16' }, { ...say('Booked a dentist cleaning'), date: '2026-11-18' }));
  assert.ok(!clash(say('Planned to send the weekly digest email'), say('Ordered hiking boots')));
  const a = note(item('You: I will send the weekly digest email', { app: 'Discord' }), 'I will send the weekly digest email', 'Planned to send the weekly digest email');
  const b = note(item('You: let us cancel the weekly digest email', { app: 'Discord', start: t + 3_600_000, end: t + 3_700_000 }), 'cancel the weekly digest email', 'Decided to cancel the weekly digest email');
  const [x, y] = rateAll([a, b], kindOf);
  assert.equal(whereOf(x.trust!.score), 'aside', 'the later one wins');
  assert.match(x.trust!.rules.find((r) => r.id === 'clash')!.text, /later/);
  assert.equal(whereOf(y.trust!.score), 'check', 'and still asks');
});

test('more proof helps, a repair and talk over a game cost', () => {
  const said = note(item('I need to call the plumber tomorrow morning', { source: 'mic', app: null }), 'call the plumber tomorrow morning', 'Planned to call the plumber tomorrow morning');
  const typed = note(item('You: call the plumber tomorrow morning', { app: 'Discord', start: t + 60_000 }), 'call the plumber tomorrow morning', 'Planned to call the plumber tomorrow morning');
  const [both] = joined([said, typed]);
  assert.ok(at(both).score > at(said).score);
  assert.ok(at({ ...said, mended: true }).score < at(said).score);
  const busy = note(item('I need to call the plumber tomorrow morning', { source: 'mic', app: null, during: 'Some game' }), 'call the plumber tomorrow morning', 'Planned to call the plumber tomorrow morning');
  assert.equal(whereOf(at(busy).score), 'check');
});

test('a choice does not have to come back, and a reply is read with its question', () => {
  const chose = note(item('For the wall I am taking the green one', { source: 'mic', app: null }), 'wall I am taking the green one', 'Decided on the green one for the wall', 'about');
  assert.equal(whereOf(at(chose, 'about').score), 'in');
  const yes = note(item('Petra: climbing on Sunday at 2?\nYou: yes, Sunday at 2 works for me', { app: 'Discord' }), 'yes, Sunday at 2 works for me', 'Agreed to go climbing with Petra on Sunday at 2');
  assert.ok(!at(yes).rules.some((r) => r.id === 'loose'));
  assert.equal(whereOf(at(yes).score), 'in');
});

test('a voice that may not be yours waits for you', () => {
  const said = (text: string, quote: string, n: string, unsure = false) => note(item(text, { source: 'mic', app: null, clips: [{ id: 1, text, ...(unsure ? { unsure } : {}) }] }), quote, n);
  assert.equal(whereOf(at(said('I fly to Oslo on Friday morning', 'fly to Oslo on Friday morning', 'Planned to fly to Oslo on Friday morning')).score), 'in');
  const far = at(said('I fly to Oslo on Friday morning', 'fly to Oslo on Friday morning', 'Planned to fly to Oslo on Friday morning', true));
  assert.equal(whereOf(far.score), 'check');
  assert.deepEqual(failed(far), ['voice']);
  assert.equal(whereOf(at(said('Leave the shed door open tonight', 'Leave the shed door open', 'Learned to leave the shed door open')).score), 'check', 'an order you gave is not news to you');
});

test('the number and its rules are kept, and only sure notes are searched or counted as facts', () => {
  const l = new Ledger(':memory:');
  const d = (text: string, score: number): Draft => ({ group: 'life', kind: 'about', text, ms: 1, trust: { score, rules: [{ id: 'proof', ok: true, text: 'x' }] }, proofs: [{ start: t, end: t + 1, source: 'screen', app: 'Discord', site: null, project: null, quote: text, how: 'typed' }] });
  l.saveNotes({ day: '2026-11-10', whole: true, upto: t, model: 'm', made: t, missed: 0 }, [d('Prefers window seats.', 0.9), d('Prefers aisle lamps.', 0.6), d('Prefers cold soup.', 0.2)]);
  const [a, b, c] = l.notes('2026-11-10');
  assert.deepEqual([a.trust, b.trust!.score, a.proofs[0].how], [{ score: 0.9, rules: [{ id: 'proof', ok: true, text: 'x' }] }, 0.6, 'typed']);
  assert.deepEqual(l.recent('about', '2026-11-01').map((n) => n.text), ['Prefers window seats.']);
  assert.deepEqual(search(l, 'prefers', t + DAY).notes.map((n) => n.text), ['Prefers window seats.']);
  l.review(b.id, 'keep'); l.review(c.id, 'reject'); l.review(a.id, 'keep');
  assert.equal(l.recent('about', '2026-11-01').length, 2, 'your yes puts it in');
  assert.deepEqual(l.marks(), { in: { right: 1, wrong: 0 }, check: { right: 1, wrong: 0 }, aside: { right: 0, wrong: 1 } });
  assert.deepEqual(l.known('2026-11-11', 30).map((k) => !!k.rejected), [false, false, true]);
  l.close();
});
