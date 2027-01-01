import { isCall, isChat } from './classify.ts';
import { type Item, plain } from './evidence.ts';
import type { Draft, Kind } from './notes.ts';
import type { Stand } from './parts.ts';
import { DAY, dayKey } from './time.ts';

/**
 * How sure a note is, from 0 to 1. Fixed rules count it. The AI is never asked how sure it is.
 * First come gates. A note that fails one can't go in by itself. Then points, from what the proof is.
 * Every number that tuning may change is in this file.
 */
export type How = 'receipt' | 'typed' | 'said' | 'told' | 'agent' | 'own' | 'seen' | 'call' | 'page';
export type Rule = { id: string; ok: boolean; text: string };
export type Trust = { score: number; rules: Rule[] };
export type Where = 'in' | 'check' | 'aside';

/** From here a note goes in. Below the other line it is set aside. Between them it waits for you. */
export const GO_IN = 0.8;
export const SET_ASIDE = 0.5;
export const whereOf = (score: number): Where => (score >= GO_IN ? 'in' : score >= SET_ASIDE ? 'check' : 'aside');
/** A habit or a taste needs this many separate days, or your own plain words for it. */
export const REPEATS = 3;

const BASE: Record<How, number> = { receipt: 0.93, typed: 0.9, told: 0.84, agent: 0.84, said: 0.8, own: 0.8, call: 0.8, seen: 0.76, page: 0.5 };
const POINTS = {
  again: 0.05, // shown by another record too
  other: 0.05, // and that one is of another kind, like speech and screen
  close: 0.04, // the proof has almost all the words of the note
  loose: -0.12, // the proof has less than half of them
  thin: -0.08, // the proof is only a few words
  mended: -0.1, // the first version failed, and this one was repaired
  busy: -0.15, // said while a video or a game was open
};
/** What a failed gate leaves at most. */
const CAP = { yours: 0.45, voice: 0.6, repeat: 0.6, clash: 0.55, newer: 0.3 };

const HOW_TEXT: Record<How, string> = {
  receipt: 'A confirmation shows it', typed: 'You wrote it yourself', said: 'You said it near your mic', told: 'It was sent to you', agent: 'Your agents reported it', own: 'It is in a file or project you had open',
  seen: 'Only seen in a picture', call: 'Someone on a call said it', page: 'Only a page shows it',
};

const RECEIPT = /\b(submitted|(has been|have been|was|is) (sent|submitted|turned in|booked|saved|scheduled|enrolled|received|paid|placed)|sent to|(order|booking|payment|reservation|appointment|registration) (is )?(confirmed|placed|complete[d]?|received|approved)|confirmed|received your|thank(s| you) for your (order|payment|purchase)|you (are|have) (registered|enrolled|signed up)|uploaded|exported|published|merged|build succeeded|git (push|commit))\b|\[[\w/.-]+ [0-9a-f]{7,}\]|^to \S+[:/]\S+\.git$/i;
/** A page you only get after you did it. Its title or its first line says so. */
const DONE = /\b(order|booking|appointment|visit|payment|reservation|registration|renewal|return|domain|refund|ticket)s? (is |was |has been |label |received |complete )*(confirmed|booked|placed|received|renewed|complete[d]?|approved|ready|started|label)\b|\byour (booking|order|visit|appointment|payment|renewal|return)\b|\brenewed$/i;
const SHORT = 8;
const YOURS = /^you( commented| wrote| replied)?:|^(ps [a-z]:\\[^>]*>|\$|>) ?\S/i;
const NAMED = /^\p{Lu}[\p{L}.'’ -]{1,30}:\s/u;
const NOT_NAMES = /^(file|edit|view|title|subject|to|from|re|note|status|reason|today|total)\s*:/i;

/** What kind of proof this is. Code reads it off the record. */
export function howOf(item: Item, quote: string, saw?: { by?: string }): How {
  if (saw) return saw.by === 'person' ? 'typed' : saw.by === 'ai' ? 'agent' : 'seen';
  if (item.source === 'pc') return 'call';
  if (item.source === 'mic') return 'said';
  const q = plain(quote);
  const lines = item.text.split('\n');
  const at = Math.max(0, lines.findIndex((l) => plain(l).includes(q)));
  const line = lines[at] ?? '';
  if (YOURS.test(line) && !item.agent) return /git (push|commit)/i.test(line) ? 'receipt' : 'typed';
  if (item.agent) return YOURS.test(line) ? 'typed' : 'agent';
  // The confirmation can stand on the next line, like "Your message was sent."
  if (RECEIPT.test(line) || (lines[at + 1] && RECEIPT.test(lines[at + 1]) && !NAMED.test(line))) return 'receipt';
  if (lines.length <= SHORT && [item.title ?? '', lines[0]].some((l) => DONE.test(l)) && !NAMED.test(line)) return 'receipt';
  const talk = isChat(item.app ?? '', item.site) || isCall(item.app ?? '', item.site) || lines.some((l) => YOURS.test(l) && /^you/i.test(l));
  if ((talk || NAMED.test(line)) && !NOT_NAMES.test(line)) return 'told';
  return item.project || OWN_FILES.test(item.app ?? '') ? 'own' : 'page';
}
/** Programs that show your own files. */
export const OWN_FILES = /^(word|excel|powerpoint|onenote|vs code|cursor|terminal|windows terminal|powershell|command prompt|notepad|obsidian|figma|lightroom|photoshop|premiere pro|blender)$/i;

const SMALL = new Set('a an the and or of to in on at for from with by as is was were be been it its this that your you my me i will would planned decided learned ordered started told agents agent asked agreed made got'.split(' '));
const content = (s: string) => plain(s).split(' ').filter((w) => w.length > 2 && !SMALL.has(w));
const root = (w: string) => w.replace(/(ings?|ed|es|s|e)$/, '');
/** How much of the note stands in its proof. */
export function cover(text: string, quote: string): number {
  const have = new Set(content(quote).map(root));
  const want = content(text).map(root);
  return want.length ? want.filter((w) => have.has(w)).length / want.length : 0;
}

/** Your own plain words for a habit or a taste. */
const PLAIN_SAID = /\b(i|we) (always|usually|never|normally|mostly|like|love|hate|prefer|enjoy|can t stand|don t like|do not like|would rather|d rather|every)\b|\bmy (favou?rite|usual|go to)\b|\bevery (day|morning|evening|night|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/;

const NO = /\b(not|never|no longer|cancel\w*|dropp\w*|stopp\w*|quit\w*|without|instead|won t|don t|isn t|aren t|skip\w*|declin\w*|reject\w*|postpon\w*)\b/;
export type Known = { text: string; day: string; start: number; kind: Kind; stand?: Stand; date?: string | null; rejected?: boolean };
const same = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => new Set(content(s.replace(/\bnot\b|\bnever\b/gi, '')).map(root).filter((w) => !NO.test(w))));
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= 2 && both / Math.max(1, Math.min(x.size, y.size)) >= 0.6;
};
/** Two notes on one thing that can't both be true. */
export function clash(a: Known, b: Known): boolean {
  if (!same(a.text, b.text)) return false;
  if (a.date && b.date && a.kind === 'once' && b.kind === 'once' && a.date.slice(0, 10) !== b.date.slice(0, 10)) return true;
  return NO.test(plain(a.text)) !== NO.test(plain(b.text));
}

export type Around = {
  /** Other notes: the rest of this day, and the days before it. */
  notes: Known[];
  /** Names that code counted, like a game or an artist, with the days they were seen on. */
  counted?: Map<string, number>;
};
const seeds = (d: Draft, kind: Kind): Known => ({ text: d.text, day: dayKey(d.proofs[0].start), start: d.proofs[0].start, kind, stand: d.parts?.stand, date: d.parts?.date });

const ONCE = /^(you )?(decided|chose|picked|agreed|planned|booked|ordered|promised|asked|told|learned|set|listened|played|watched|made|finished|sent|bought|went|started)\b/i;

/** Goes through every rule for one note. */
export function rate(d: Draft, kind: Kind, around: Around = { notes: [] }): Trust {
  const rules: Rule[] = [];
  const say = (id: string, ok: boolean, text: string) => { rules.push({ id, ok, text }); return ok; };
  const me = seeds(d, kind);
  const hows = d.proofs.map((p) => p.how ?? 'page');
  const best = hows.reduce((a, b) => (BASE[b] > BASE[a] ? b : a));
  let cap = 1;

  // Gates.
  say('proof', true, 'The exact words are in the recording, with every name and number');
  const theirs = /^your agents\b/i.test(d.text);
  const yours = theirs ? best === 'agent' || best === 'seen' || best === 'typed' || best === 'receipt' : best !== 'page' && (best !== 'call' || /^(learned|was|were)\b/i.test(d.text)) && !(best === 'agent');
  if (!say('yours', yours, yours ? HOW_TEXT[best] : best === 'page' ? 'Nothing shows that this is about you' : HOW_TEXT[best])) cap = Math.min(cap, CAP.yours);
  // Words from your mic can be somebody else's. Two rules catch that.
  const mic = best === 'said' ? d.proofs.filter((p) => p.how === 'said') : [];
  if (mic.length) {
    const learned = /^(you )?(learned|were told|was told|heard)\b/i.test(d.text);
    const unsure = mic.every((p) => p.unsure);
    if (!say('voice', !learned && !unsure, unsure ? 'It may be someone else, going by how loud it was' : learned ? 'It may be you telling someone, or someone telling you' : 'It sounds like you at your mic')) cap = Math.min(cap, CAP.voice);
  }
  // What you did or chose once is no habit. Only habits and tastes have to come back.
  if (kind === 'about' && !ONCE.test(d.text)) {
    const days = new Set([me.day, ...around.notes.filter((n) => n.kind === 'about' && !n.rejected && same(n.text, d.text) && !clash(n, me)).map((n) => n.day)]);
    const low = ` ${plain(d.text)} `;
    const seen = Math.max(days.size, ...[...(around.counted ?? [])].filter(([n]) => plain(n) && low.includes(` ${plain(n)} `)).map(([, n]) => n));
    const own = (best === 'typed' || best === 'said') && d.proofs.some((p) => PLAIN_SAID.test(plain(p.quote)));
    if (!say('repeat', seen >= REPEATS || own, seen >= REPEATS ? `Seen on ${seen} days` : own ? 'You put it in plain words' : `Seen on ${seen} of ${REPEATS} days`)) cap = Math.min(cap, CAP.repeat);
  }
  const against = around.notes.find((n) => !n.rejected && n.text !== d.text && Math.abs(n.start - me.start) < 30 * DAY && clash(me, n));
  // What came later wins. The earlier one was true once, or never.
  if (against) { say('clash', false, against.start > me.start ? 'Something later says otherwise' : 'Another note says otherwise'); cap = Math.min(cap, against.start > me.start ? CAP.newer : CAP.clash); }
  else say('clash', true, 'Nothing says otherwise');

  // Points.
  let score = BASE[best];
  const add = (id: keyof typeof POINTS, text: string) => { score += POINTS[id]; say(id, POINTS[id] > 0, text); };
  const apart = new Set(d.proofs.map((p) => `${p.source} ${p.app} ${p.site} ${p.start}`)).size;
  if (apart > 1) add('again', `${apart} separate moments show it`);
  if (new Set(d.proofs.map((p) => p.source)).size > 1) add('other', 'Both speech and the screen show it');
  const c = Math.max(...d.proofs.map((p) => cover(d.text, p.quote)));
  if (c >= 0.75) add('close', 'The proof says the same in almost the same words');
  else if (Math.max(c, ...d.proofs.map((p) => cover(d.text, `${p.quote} ${p.around ?? ''}`))) < 0.5) add('loose', 'The proof says it in other words');
  if (Math.max(...d.proofs.map((p) => plain(p.quote).split(' ').length)) < 5) add('thin', 'The proof is only a few words');
  if (d.mended) add('mended', 'The first version was wrong and got repaired');
  if (best === 'said' && d.proofs.every((p) => p.busy)) add('busy', 'Said while a video or a game was open');
  return { score: Math.round(Math.min(cap, Math.max(0.01, Math.min(0.99, score))) * 100) / 100, rules };
}

/** Rates a whole day. Each note is held against the others, and against the days before. */
export function rateAll(drafts: Draft[], kindOf: (d: Draft) => Kind, before: Around = { notes: [] }): Draft[] {
  const all = drafts.map((d) => seeds(d, kindOf(d)));
  return drafts.map((d, i) => ({ ...d, trust: rate(d, all[i].kind, { ...before, notes: [...before.notes, ...all.filter((_, k) => k !== i)] }) }));
}
