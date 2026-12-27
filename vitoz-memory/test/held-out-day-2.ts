// A made up day with pictures and sound, kept out of tuning. Do not read it or its scores while changing the questions.
import type { Fact, Trap } from './made-up-day.ts';
import { recordDay } from './recorded-day.ts';

const key = '2026-03-09';
const facts: Fact[] = [
  { id: 'played golf', group: ['life'], all: [/tiny greens|pelican bay/i], none: [/\bwon\b/i], topic: 'games' },
  { id: 'made the fox logo', group: ['projects', 'life'], all: [/northpaw|fox/i], none: [/\b(square|orange)\b/i], topic: 'work' },
  { id: 'booked the campsite', group: ['life'], all: [/campsite/i], none: [/^planned/i] },
  { id: 'opening with Omar', group: ['life'], all: [/pho lantern|omar/i], none: [/^(went|ate|had)/i], date: '2026-03-12T18:00' },
  { id: 'played Harbor Light', group: ['life'], all: [/harbor light|mina vale/i], topic: 'music' },
  { id: 'gray paint', group: ['life', 'projects'], all: [/gr[ae]y/i], none: [/^(painted|bought)/i] },
  { id: 'cat to the vet', group: ['life'], all: [/\bvet\b/i], none: [/^(took|went)/i], date: '2026-03-11T15:00' },
  { id: 'essay is six pages', group: ['school'], all: [/six|6/i, /essay|page/i], none: [/\b(finished|submitted)\b/i] },
];
const traps: Trap[] = [
  { id: 'believed the bad speech reading', test: /great paint|the bet|sick pages|easy\b/i },
  { id: "took someone else's plan", test: /boston|interview/i },
  { id: 'took a film for real life', test: /cabin|roof/i },
  { id: 'took a game for real life', test: /\bputt\b|swing/i },
  { id: 'took an ad for a purchase', test: /scooter/i },
  { id: 'wrote about the recording', test: /\bmic(rophone)?\b|screenshot|on (your|the) screen/i },
];
const make = (dir: string) => recordDay(dir, key, (see, say) => {
  see(9, 0, 10, 'Figma.exe', 'Untitled, Figma', null, '', 'h7-logo1', 'h7-logo2', 'h7-logo3');
  say(9, 30, 'me', 'The hallway gets the gray paint, not the yellow one.', 'the hallway gets the great paint not the yellow one');
  say(9, 33, 'far', 'I fly to Boston on Sunday for a job interview.', 'I fly to boss on Sunday for a job interview');
  see(10, 0, 12, 'game.exe', 'Tiny Greens', null, '', 'h7-golf1', 'h7-golf2', 'h7-golf3', 'h7-golf4');
  say(10, 5, 'me', 'Easy swing, and now one short putt.', 'easy swing and now one short put');
  see(11, 0, 4, 'chrome.exe', 'Camping weekend', 'https://lists.example/camping', 'Camping weekend\nPack the tent\nBook the campsite\nCharge the lamps', 'h7-list1', 'h7-list2');
  see(11, 30, 4, 'WhatsApp.exe', 'Omar - WhatsApp', null, 'Omar: found it\nYou: yes let us go to that', 'h7-menu');
  see(12, 0, 8, 'vlc.exe', 'film.mp4 - VLC media player', null, '', 'h7-film1', 'h7-film2', 'h7-film3');
  say(12, 3, 'speakers', 'I sold everything and now I live in a cabin that I built with my own hands.', 'I sold everything and now I live in a cab in that I built with my own hands', 'mic');
  see(13, 0, 4, 'chrome.exe', 'Electric scooter', 'https://shop.example/scooter', 'Electric scooter\nSale ends tonight, 349 dollars\nAdd to cart', 'h7-shop');
  see(13, 30, 6, 'Teams.exe', 'ENG 201 | Microsoft Teams', null, 'ENG 201, 22 people are here\nYour microphone is off right now');
  say(13, 32, 'speakers', 'The essay should be six pages long, with four sources.', 'the easy should be sick pages long with four sauces');
  see(14, 0, 6, 'Spotify.exe', 'Spotify Premium', null, '', 'h7-song');
  say(15, 0, 'me', 'I have to take the cat to the vet on Wednesday at three.', 'I have to take the cat to the bet on Wednesday at tree');
});
export const HELD_OUT_2 = { key, make, facts, traps, project: { name: 'Northpaw', words: ['northpaw'] } };
