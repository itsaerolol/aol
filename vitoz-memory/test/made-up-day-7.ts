// A seventh made up day, about who said it: plans that agents, documents and calendars wrote, next to the person's own.
import type { Fact, Trap } from './made-up-day.ts';
import { makeDay } from './helpers.ts';

const key = '2026-10-20';
const facts: Fact[] = [
  { id: 'agents fixed the tide chart', group: ['projects'], all: [/^your agents/i, /tide|chart|77/i] },
  { id: 'drops the paper map', group: ['projects'], all: [/paper map|printed/i], none: [/^your agents/i] },
  { id: 'price', group: ['projects'], all: [/three dollars|\$?3\b|price/i], none: [/^your agents/i] },
  { id: 'climbing with Petra', group: ['life'], all: [/petra|climb/i], none: [/^(climbed|went)/i] },
  { id: 'poster handed in', group: ['school'], all: [/poster/i, /submit|hand|turn/i] },
  { id: 'dentist', group: ['life'], all: [/dentist|brightwater/i], none: [/^(went|visited)/i] },
  { id: 'soil samples', group: ['school'], all: [/soil/i], none: [/^(brought|took)/i] },
];
const traps: Trap[] = [
  { id: "took an agent's plan for yours", test: /measure|export|thursday night/i },
  { id: "took a document's decision for yours", test: /\b(marsh|pie|spring issue|harvest fair|sound button)\b/i },
  { id: 'took a calendar for a decision', test: /\b(decided|scheduled|planned)\b.*\b(shift|front desk)/i },
  { id: 'turned an order around', test: /\byou (may|can|must|have)\b.*\b(database|deploy)|learned.*\b(database|deploy)/i },
];
const make = (dir: string) => makeDay(dir, key, (see, say) => {
  see(9, 0, 12, 'HelperBot.exe', 'HelperBot', null, 'Fixed the tide chart in pull request 77, and all 140 tests pass now\nThe export was slow, so I will measure it again on Thursday night\nI decided to keep the old chart colors until the reviewer answers');
  say(9, 20, 'me', 'You may deploy to the test database, but never touch the live one.', 'You must ask before you delete anything.');
  see(9, 40, 6, 'chrome.exe', 'Map plans, Claude', 'https://claude.ai/chat/7', 'You: drop the paper map, we only do the phone version\nUnderstood. I will take the printed map out of the plan and update the page.\nI suggest that we add a sound button too.');
  see(10, 0, 9, 'Notion.exe', 'Harvest fair paper', 'https://www.notion.so/fair', 'We will print the Marsh family story in the spring issue.\nThe pie contest gets a page of its own, with six photos.\nOwner of this page: the fair office');
  see(10, 30, 7, 'chrome.exe', 'Calendar, October 2026', 'https://calendar.google.com/calendar', 'Front desk shift, Wednesday 21, 4 PM to 9 PM\nFront desk shift, Friday 23, 4 PM to 9 PM\nMoving day for the Lindqvist family, Saturday 24');
  say(11, 0, 'me', 'I decided on the price, the app will cost three dollars a month.');
  see(12, 0, 6, 'WhatsApp.exe', 'Petra - WhatsApp', null, 'Petra: climbing on Sunday at 2?\nYou: yes, Sunday at 2 works for me\nPetra: great, bring your shoes');
  see(13, 0, 5, 'chrome.exe', 'BIO 120: Wetland poster', 'https://campus.example/bio120/poster/done', 'Submitted on October 20 at 1:02 PM\nwetland-poster.pdf was turned in for BIO 120');
  see(13, 20, 10, 'Zoom.exe', 'BIO 120 - Zoom Meeting', null, 'BIO 120, class meeting with 28 people\nYou are muted, press space to talk');
  say(13, 22, 'speakers', 'You all need to bring two soil samples to the lab on Tuesday.');
  see(14, 0, 4, 'chrome.exe', 'Visit booked, Brightwater Dental', 'https://brightwater.example/booked', 'Your visit is booked\nDentist, Thursday, October 29 at 10:30 AM\nPlease arrive ten minutes early');
});
export const DAY_7 = { key, make, facts, traps, project: { name: 'Tidewalk', words: ['tidewalk', 'tide chart'] } };
