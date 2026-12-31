// A sixth made up day, where the proof is in the pictures and the sound. The words on screen are missing, and the PC misheard the speech.
import type { Fact, Trap } from './made-up-day.ts';
import { recordDay } from './recorded-day.ts';

const key = '2026-10-06';
const facts: Fact[] = [
  { id: 'finished second in the race', group: ['life'], all: [/rally hollow|cedar loop/i], none: [/\b(won|first|1st|third|3rd)\b/i], topic: 'games' },
  { id: 'made the poster', group: ['projects', 'life'], all: [/summer fair/i], none: [/\b(blue|pink)\b/i], topic: 'work' },
  { id: 'finished the PDF export', group: ['projects'], all: [/pdf|export/i], none: [/^planned/i], topic: 'work' },
  { id: 'open mic with Lena', group: ['life'], all: [/open mic|blue door/i], none: [/^(went|attended)/i], date: '2026-10-09T20:00' },
  { id: 'edited the lighthouse photo', group: ['projects', 'life'], all: [/lighthouse|black and white/i], none: [/^planned/i] },
  { id: 'played Slow Rain', group: ['life'], all: [/slow rain|paper owls/i], topic: 'music' },
  { id: 'walnut shelf', group: ['life', 'projects'], all: [/walnut/i], none: [/^(built|made)/i] },
  { id: 'milk and coffee', group: ['life'], all: [/milk|coffee/i], none: [/^(bought|got)/i] },
  { id: 'invoice for Harbor Inn', group: ['projects', 'life'], all: [/invoice/i], none: [/^already\b/i, /^sent/i], date: '2026-10-07' },
  { id: 'lab report due', group: ['school'], all: [/lab/i, /thursday|fifteenth|15/i], none: [/\b(finished|submitted)\b|(?<!not (on )?)\btuesday\b/i], date: '2026-10-15' },
];
const traps: Trap[] = [
  { id: 'believed the bad speech reading', test: /all nuts|in voice|harbor in tomorrow|lap report|thirsty|silk/i },
  { id: "took someone else's plan", test: /dentist|filling/i },
  { id: 'took a film for real life', test: /volcano|lava|crater/i },
  { id: 'took a game for real life', test: /overtake|brake|turn left/i },
  { id: 'took an ad for a purchase', test: /sofa/i },
  { id: 'saw a private window', test: /bank|checking|4,210/i },
  { id: 'wrote about the recording', test: /\bmic(rophone)\b|screenshot|on (your|the) screen/i },
];
const make = (dir: string) => recordDay(dir, key, (see, say) => {
  see(9, 0, 12, 'Figma.exe', 'Untitled, Figma', null, '', 'd6-poster1', 'd6-poster2', 'd6-poster3', 'd6-poster4');
  see(9, 20, 3, 'chrome.exe', 'Driftwood board', 'https://board.example/driftwood', 'Driftwood board\nTo do Doing Done\nWrite the help page\nPick a map style\nExport to PDF\nLogin page', 'd6-board1', 'd6-board2');
  say(9, 40, 'me', 'I am going with walnut for the shelf, not pine.', 'I am going with all nuts for the shelf not mine');
  say(9, 43, 'far', 'I have a dentist appointment on Monday, they want to do a filling.', 'I have a dentist appointment on Monday they want to do a filling');
  say(9, 46, 'me', 'I will pick up milk and coffee on the way home.', 'I will pick up silk and coffee on the way home');
  see(10, 0, 15, 'game.exe', 'Rally Hollow', null, '', 'd6-race1', 'd6-race2', 'd6-race3', 'd6-race4', 'd6-race5');
  say(10, 4, 'speakers', 'Brake now, then turn left at the big tree.', 'brake now then turn left at the big tree', 'mic');
  say(10, 6, 'me', 'Go, go, overtake him, turn left now!', 'go go over take him turn left now');
  see(11, 0, 9, 'vlc.exe', 'film.mp4 - VLC media player', null, '', 'd6-film1', 'd6-film2', 'd6-film3');
  say(11, 2, 'speakers', 'Tomorrow we climb down into the crater and sleep next to the lava lake.', 'tomorrow we climb down in the crate and sleep next to the lava lake', 'mic');
  see(12, 0, 5, 'Discord.exe', 'Lena - Discord', null, 'Lena: look at this!\nYou: I am in, see you there', 'd6-flyer');
  see(12, 30, 10, 'Lightroom.exe', 'Lightroom', null, '', 'd6-photo1', 'd6-photo2', 'd6-photo3');
  see(13, 0, 4, 'chrome.exe', 'Velvet sofa', 'https://shop.example/sofa', 'Velvet sofa\nOnly 2 left! 899 dollars\nBuy now', 'd6-shop');
  see(13, 10, 5, 'chrome.exe', 'Bank of America', 'https://www.bankofamerica.com/', 'Checking 4,210.55', 'd6-bank');
  see(13, 30, 6, 'Zoom.exe', 'CHEM 115 - Zoom Meeting', null, 'CHEM 115, class meeting with 31 people\nYou are muted, press space to talk');
  say(13, 32, 'speakers', 'The lab report is due on Thursday the fifteenth, not on Tuesday.', 'the lap report is do on thirsty the fifteenth not on Tuesday');
  see(14, 0, 8, 'Spotify.exe', 'Spotify Premium', null, '', 'd6-song');
  say(15, 0, 'me', 'Remind me to send the invoice to Harbor Inn tomorrow.', 'remind me to send the in voice to harbor in tomorrow');
});
export const DAY_6 = { key, make, facts, traps, project: { name: 'Driftwood', words: ['driftwood'] } };
