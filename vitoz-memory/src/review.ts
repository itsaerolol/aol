import { createHmac, randomBytes } from 'node:crypto';
import { type Draft, isTheirs, type Kind, wordsOf } from './notes.ts';
import { scrub } from './evidence.ts';
import { DAY, dayRange } from './time.ts';

/** What you can do with a note. "back" undoes any of them, but nothing brings back a forgotten one. */
export const CHOICES = ['keep', 'edit', 'reject', 'forget', 'back'] as const;
export type Choice = typeof CHOICES[number];
/** What you said about a note. Empty means you have not looked at it. */
export type Verdict = '' | 'kept' | 'rejected';
/** A note you turned down. Its words are scrambled when you wanted it gone for good. */
export type Refused = { day: string; kind: Kind; theirs: boolean; words: string[] };

const LONGEST = 240;
/** A one-off thing can happen again another week. What is ongoing or true about you can't be wrong only on one day. */
const ONCE = 7 * DAY;

/** Your own words for a note, or null when there is nothing in them. */
export function yourWords(text: unknown): string | null {
  const t = scrub(String(text ?? '').replace(/\s+/g, ' ').trim());
  return t && t.length <= LONGEST ? t : null;
}

export const newSalt = () => randomBytes(24).toString('base64url');
/** The same word always gives the same code on this PC, and the code does not give the word back. */
export const scramble = (salt: string, words: Iterable<string>) => [...words].map((w) => createHmac('sha256', salt).update(w).digest('base64url').slice(0, 14)).sort();

const overlap = (x: Set<string>, y: Set<string>) => {
  const both = [...x].filter((w) => y.has(w)).length;
  return both / Math.max(1, Math.min(x.size, y.size)) >= 0.75 && both / Math.max(1, x.size + y.size - both) >= 0.5;
};

/** Tells whether a new note is one that you turned down before, also in slightly other words. */
export function refuses(list: Refused[], salt: string, day: string, d: Pick<Draft, 'text'> & { kind: Kind }): boolean {
  if (!list.length) return false;
  const words = new Set(scramble(salt, wordsOf(d.text)));
  const at = dayRange(day)[0];
  // "You merged it" can be wrong while "Your agents merged it" is right.
  return list.some((r) => r.theirs === isTheirs(d) && (r.kind !== 'once' || Math.abs(dayRange(r.day)[0] - at) < ONCE) && overlap(words, new Set(r.words)));
}
