// The answer key for real days is what the person said about earlier notes: right, fixed or wrong.
// It is read from the database on their PC, and it never leaves it.
import { type Draft, alike } from '../src/notes.ts';
import type { Ledger } from '../src/ledger.ts';

export type Mine = { yes: string[]; no: string[] };
/** What they said about the notes of one day. The old words of a note they fixed are wrong, the new ones are right. */
export function myKey(ledger: Ledger, day: string): Mine {
  const key: Mine = { yes: [], no: [] };
  for (const n of ledger.notes(day)) {
    if (n.verdict === 'kept') { key.yes.push(n.text); if (n.was && !alike(n.was, n.text)) key.no.push(n.was); }
    else if (n.verdict === 'rejected') key.no.push(n.text);
  }
  return key;
}

export type Marked = { right: Draft[]; wrong: Draft[]; open: Draft[]; missing: string[] };
export function mark(notes: Draft[], key: Mine): Marked {
  const out: Marked = { right: [], wrong: [], open: [], missing: [] };
  for (const n of notes) (key.no.some((t) => alike(t, n.text)) ? out.wrong : key.yes.some((t) => alike(t, n.text)) ? out.right : out.open).push(n);
  out.missing = key.yes.filter((t) => !notes.some((n) => alike(t, n.text)));
  return out;
}
