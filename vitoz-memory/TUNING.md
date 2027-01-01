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
5. Never open or run the held out day before the end: `test/held-out-day-5.ts`. The first four were used up, so they are days 8 to 11 now.
6. Run `npm test` before a change counts as kept.
7. Never loosen `provider` in `src/openrouter.ts`, the block list, or the rule that keeps secrets on the PC.
8. Nothing from a real day goes into the repo, a commit, a test or a question. Not even one word of it.

## The number on each note

`src/trust.ts` holds every rule and every number for it. Code counts it. The AI is never asked how sure it is. From 0.80 a note goes in, below 0.50 it is set aside, and between them it waits for the person.

```
node --no-warnings test/loop.ts openrouter/xiaomi/mimo-v2.6-flash --save=test/replay/mimo.json   # once, paid
node --no-warnings test/tune-trust.ts --list                                                    # as often as you like, free
```

The second one shows how many notes each rule got right, and what lands where. Change a number only for a rule that is wrong on several days. Then check the days it was not changed for.

## Who checks the answer key

On made up days the key is written with the day. On Dec 30 a second judge, also an AI, read the text of the 11 tuning days without seeing the key.

- It found all 119 facts that the text shows. The other 8 are only in pictures or sound, which it did not get.
- It listed 150 mistakes a careless reader would make. The key would have called 28 of them right, mostly plans told as done. Those patterns are stricter now.
- It found a few true things the key had left out, such as a class attended or a game played. They count as right now, and never as found.
- On Jan 1 two true notes became facts of their own: less salt next time, and the agents picking colors for color blind people.
- It took two voices across the room for the owner. The text alone cannot tell them apart.

On real days the person's own marks are the key. They stay in the database on their PC.

## Tried and taken back

- Jan 1, telling `RULES` that sending work to a client counts as projects. One paid run: the note still landed in life, and there was one more made up note. Chance may explain that one, but the line did not help.

## Done

Two rounds in a row say `PASS`. That means for each test: nothing made up, 9 of 10 picked notes right, 8 of 10 facts found, 8 of 10 parts right.
Then run `--held-out` once. If it fails, write down the score, add a new made up day for what went wrong, and go on.
