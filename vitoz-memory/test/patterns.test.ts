// Patterns are counted, so they can be checked: real habits show up, and noise does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Block, Ledger } from '../src/ledger.ts';
import { sayGame } from '../src/games.ts';
import { patterns, shown } from '../src/patterns.ts';
import { DAY, dayKey, dayRange, HOUR, MIN } from '../src/time.ts';

const now = new Date(2026, 10, 12, 15).getTime(); // a Thursday
const last = dayRange(dayKey(now))[0];
const day = (back: number) => dayKey(last - back * DAY + 12 * HOUR);
const at = (key: string, h: number) => dayRange(key)[0] + h * HOUR;
/** A repeatable stand in for chance. */
const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
function ledger(make: (use: (key: string, h: number, hours: number, project: string | null) => void, play: (key: string, h: number, hours: number, artist: string) => void, l: Ledger) => void): Ledger {
  const l = new Ledger(':memory:');
  const add = l.db.prepare('INSERT INTO blocks(hour,start,end,kind,app,site,project,title) VALUES(?,?,?,?,?,?,?,?)');
  make((key, h, hours, project) => { const s = at(key, h); const b: Block = { start: s, end: s + hours * HOUR, kind: 'active', app: 'Editor', site: null, project, title: null }; add.run(s, b.start, b.end, b.kind, b.app, b.site, b.project, b.title); },
    (key, h, hours, artist) => { l.db.prepare('INSERT INTO plays(start,end,song,artist,app) VALUES(?,?,?,?,?)').run(at(key, h), at(key, h) + hours * HOUR, 'Song', artist, 'Player'); }, l);
  return l;
}
const texts = (l: Ledger) => patterns(l, now).map((p) => p.text);

test('real habits are found, with the days that show them', () => {
  const l = ledger((use, play, l) => {
    for (let i = 1; i <= 28; i++) {
      const key = day(i);
      const w = new Date(at(key, 12)).getDay();
      if (w > 0 && w < 6) use(key, 10 + (i % 3) * 0.25, 2, 'Orchard');
      use(key, 18, 1.5, 'Night Garden');
      play(key, 18, 1.4, 'The Paper Owls');
      if (w === 5) { l.replaceHour(at(key, 20), [{ start: at(key, 20), end: at(key, 22), kind: 'active', app: 'Freighter', site: null, project: null, title: null }], []); sayGame(l, 'Freighter', true); }
    }
  });
  const got = texts(l);
  for (const t of ['You mostly work on Orchard in the morning.', 'You mostly work on Night Garden in the evening.', 'You play Freighter on Fridays.', 'You mostly play The Paper Owls in the evening.', 'You play music while you work on Night Garden.', 'On weekdays, your day at the PC starts around 10:15 AM.']) assert.ok(got.includes(t), `${t}\n${got.join('\n')}`);
  assert.ok(!got.some((t) => /Night Garden on|Orchard on (Mon|Tues|Wednes|Thurs|Fri)/.test(t)), 'every day is not one day of the week');
  const friday = patterns(l, now).find((p) => p.text.includes('Freighter on'))!;
  assert.equal(friday.days.length, 4);
  assert.ok(friday.days.every((k) => new Date(at(k, 12)).getDay() === 5));
  l.close();
});

test('two days are never a pattern, and a night after midnight belongs to the evening before', () => {
  const two = ledger((use) => { for (const i of [2, 5]) use(day(i), 9, 3, 'Orchard'); for (const i of [1, 3, 4, 6]) use(day(i), 15, 3, null); });
  assert.ok(!texts(two).some((t) => t.includes('Orchard')));
  two.close();
  const late = ledger((use) => { for (let i = 1; i <= 8; i++) { use(day(i), 11, 5, null); use(day(i), 24.2, 2, 'Orchard'); } });
  assert.ok(texts(late).includes('You mostly work on Orchard late at night.'));
  assert.ok(texts(late).some((t) => /leave the PC around 2:(00|15) AM/.test(t)), texts(late).join('\n'));
  late.close();
});

test('what everything does is not a habit of one thing, and the recorder is not you', () => {
  const l = ledger((use, _p, l) => {
    for (let i = 1; i <= 20; i++) { use(day(i), 19, 2.9, i % 2 ? 'Orchard' : 'Night Garden'); l.addSpan({ start: at(day(i), 4), end: at(day(i), 18.95), state: 'quiet', detail: null }); }
  });
  assert.ok(texts(l).includes('You mostly use the PC in the evening.'));
  assert.ok(!texts(l).some((t) => /work on/.test(t)), texts(l).join('\n'));
  assert.ok(!texts(l).some((t) => t.includes('starts around')), 'quiet hours ending is not when you begin');
  l.close();
});

test('chance alone gives almost nothing', () => {
  let n = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const r = dice(seed);
    const l = ledger((use, play) => {
      for (let i = 1; i <= 28; i++) for (let k = 0; k < 4; k++) if (r() < 0.6) { use(day(i), 8 + r() * 14, 0.5 + r(), ['A side', 'B side', 'C side', null][Math.floor(r() * 4)]); if (r() < 0.4) play(day(i), 8 + r() * 14, 0.5, ['Mina Vale', 'Cold Parade'][Math.floor(r() * 2)]); }
    });
    n += patterns(l, now).length;
    l.close();
  }
  assert.ok(n / 30 <= 0.5, `${n} in 30 random months`);
});

test('your word on a pattern lasts', () => {
  const l = ledger((use) => { for (let i = 1; i <= 10; i++) { use(day(i), 9, 2, 'Orchard'); use(day(i), 18, 2, 'Night Garden'); } });
  const [a, b] = shown(l, now);
  assert.equal(a.verdict, '');
  l.sayPattern(a.key, a.text, 'rejected');
  assert.ok(!shown(l, now).some((p) => p.key === a.key), 'a wrong one never returns');
  l.sayPattern(b.key, b.text, 'kept');
  assert.deepEqual([shown(l, now)[0].key, shown(l, now)[0].verdict, shown(l, now)[0].now], [b.key, 'kept', true]);
  const later = shown(l, now + 60 * DAY);
  assert.deepEqual([later.length, later[0].text, later[0].now], [1, b.text, false], 'one you agreed with stays, marked as not seen lately');
  l.sayPattern(a.key, '', null);
  assert.ok(shown(l, now).some((p) => p.key === a.key));
  l.close();
});

test('your word on a time holds for about that time only', () => {
  const at = (h: number, stop?: 'asleep') => { const l = ledger((use) => { for (let i = 1; i <= 26; i++) use(day(i), h, 3, 'Orchard'); }); if (stop) for (let i = 1; i <= 26; i++) { const [t] = dayRange(day(i)); l.addSpan({ start: t, end: t + h * HOUR, state: stop, detail: null }); } return l; };
  const l = at(14, 'asleep');
  const p = shown(l, now).find((x) => x.key === 'start:week')!;
  assert.match(p.text, /around 2:00/, 'also when the PC sleeps at night');
  l.sayPattern(p.key, p.text.replace('2:00', '2:30'), 'kept');
  assert.equal(shown(l, now).find((x) => x.key === p.key)!.verdict, 'kept');
  l.sayPattern(p.key, p.text.replace('2:00', '9:00').replace('PM', 'AM'), 'kept');
  assert.equal(shown(l, now).find((x) => x.key === p.key)!.verdict, '', 'a new time is a new guess');
  l.sayPattern(p.key, p.text.replace('2:00', '9:00').replace('PM', 'AM'), 'rejected');
  assert.ok(shown(l, now).some((x) => x.key === p.key));
  l.close();
});
