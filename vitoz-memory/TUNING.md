# Tuning the notes

How to make the notes near perfect, one small change at a time.

## One round

```
node --no-warnings test/loop.ts openrouter/xiaomi/mimo-v2.6-flash --note="what I changed"
```

It runs the media test and all made up days, and prints every note, what was thrown out, what the model saw and heard, and a table. Everything it sends is made up. Results and the running total stay in the temp folder. It stops at 5 dollars for all runs together. `--only="day 6"` checks one day cheaply. `--rounds=2` runs it twice.

MiMo does everything: looking, listening, reading and writing.

## The parts, and where to change them

| Step | File | What it does |
| --- | --- | --- |
| See and hear | `src/senses.ts`: `LOOK`, `LISTEN` | Pictures, clips and sound become short facts and words |
| Records | `src/evidence.ts` | The day as numbered records, private things left out |
| Find notes | `src/notes.ts`: `RULES`, `EXTRACT`, `accept` | Notes with copied proof, checked by code |
| Second look | `src/notes.ts`: `CHECK`, `MEND` | Each note against its own record, picture or sound |
| Whose words | `src/notes.ts`: `WHO`, `TOLD`, `FOR`, `borrowed` | A plan or decision only counts when the person said it, and news only when it was meant for them |
| Choose | `src/notes.ts`: `PICK`, `choose` | The best few of each kind |
| Sort | `src/parts.ts`: `SORT`, `dateOf` | Topic, people, place, things, date |
| Send | `src/openrouter.ts` | Models, zero retention, limits |

## Rules

1. Find why a note is wrong before changing anything. Read what was seen, heard and thrown out for it.
2. Change one step per round. Keep it only if the total gets better and nothing new is made up. Otherwise take it back.
3. Fix the cause for every day like it, never one test line. No words from a test may go into a question.
4. The answer key may change only when a note marked `look` is plainly true. Say so when you do it.
5. Never open or run the held out day before the end: `test/held-out-day-4.ts`. The first three were used up, so they are days 8, 9 and 10 now.
6. Run `npm test` before a change counts as kept.
7. Never loosen `provider` in `src/openrouter.ts`, the block list, or the rule that keeps secrets on the PC.
8. Nothing from a real day goes into the repo, a commit, a test or a question. Not even one word of it.

## Done

Two rounds in a row say `PASS`. That means for each test: nothing made up, 9 of 10 picked notes right, 8 of 10 facts found, 8 of 10 parts right.
Then run `--held-out` once. If it fails, write down the score, add a new made up day for what went wrong, and go on.
