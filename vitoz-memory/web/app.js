const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const ICONS = {
  good: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m3.4 5.3-4 4.3a.8.8 0 0 1-1.1 0L4.6 8.8l1.1-1.1 1.2 1.2 3.4-3.7z',
  bad: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m-.8 3.5h1.6v4.7H7.200zM8 12.200a1 1 0 1 1 0-2 1 1 0 0 1 0 2',
  warn: 'M8 1.500 15.300 14H.700zM7.200 6v4h1.600V6zm.8 6.900a.9.9 0 1 0 0-1.800.9.9 0 0 0 0 1.800',
  rest: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1M5.500 5h1.700v6H5.500zm3.300 0h1.700v6H8.800z',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]); p.setAttribute('fill', 'currentColor'); p.setAttribute('fill-rule', 'evenodd');
  s.append(p);
  return s;
}
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function long(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return ms >= 1000 ? 'under 1 min' : '0 min';
  return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (key, n) => { const [y, m, d] = key.split('-').map(Number); return keyOf(new Date(y, m - 1, d + n)); };
const todayKey = () => keyOf(new Date());

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({ error: 'Open Vitoz Memory from your Start menu.' }));
  if (!r.ok) throw new Error(data.error);
  return data;
}

let day = todayKey();
let following = true;
let firstDay = day;
let status = null;
let drawn = '';

const HEALTH = {
  recording: ['good', 'Recording'], locked: ['rest', 'Screen locked'], starting: ['warn', 'Starting'], restarting: ['warn', 'Restarting'],
  attention: ['bad', 'Not recording'], paused: ['rest', 'Paused'], quiet: ['rest', 'Quiet hours'],
};

function showStatus(s) {
  status = s;
  const [tone, text] = HEALTH[s.state] ?? ['warn', s.state];
  $('health').className = `health ${tone}`;
  $('health').replaceChildren(icon(tone), el('span', '', text));
  $('health').title = s.detail ?? '';
  $('pause').textContent = s.pause ? 'Resume' : 'Pause';
  $('pause').classList.toggle('primary', !!s.pause);
  if (s.pause) $('pause').removeAttribute('aria-haspopup'); else $('pause').setAttribute('aria-haspopup', 'menu');
  const notes = [];
  const add = (text, name) => { const n = el('div', `note ${name}`); n.append(icon(name), el('span', '', text)); notes.push(n); };
  if (s.state === 'attention') add(`Recording stopped. ${s.detail ?? ''}`, 'bad');
  if (s.pause) add(s.pause.until ? `Paused until ${clock(s.pause.until)}.` : 'Paused until you resume.', 'rest');
  if (s.state === 'starting' && s.now - (firstStart ??= s.now) > 60000) add('Still starting. The first time can take a few minutes while speech files download.', 'rest');
  if (s.state !== 'starting') firstStart = null;
  s.warnings.forEach((w) => add(w, 'warn'));
  $('notes').replaceChildren(...notes);
}
let firstStart = null;

function offline() {
  $('health').className = 'health bad';
  $('health').replaceChildren(icon('bad'), el('span', '', 'Vitoz is closed'));
}

/* Notes */
const KINDS = [['once', 'One-off'], ['ongoing', 'Ongoing'], ['about', 'About you']];
const TOPICS = { work: 'Work', school: 'School', food: 'Food', music: 'Music', games: 'Games', shows: 'Shows', people: 'People', shopping: 'Shopping', health: 'Health', home: 'Home', travel: 'Travel', money: 'Money', hobby: 'Hobby' };
const whenOf = (date) => { const d = new Date(date.length > 10 ? date : `${date}T12:00`); return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', ...(date.length > 10 ? { hour: 'numeric', minute: '2-digit' } : {}) }); };
const GROUPS = { projects: 'Project', life: 'Daily life', school: 'School' };
const FROM = { screen: 'On your screen', mic: 'Spoken near your mic', pc: 'Said by someone on a call' };
const SIZES = { 'gemma4:e4b': 'about 6.6 GB', 'gemma4:e2b': 'about 4.6 GB' };
const button = (text, run, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', run); return b; };
const meter = (part) => { const m = el('div', 'meter'); const i = el('i'); i.style.width = `${Math.round(part * 100)}%`; m.append(i); return m; };
const act = (path, body = {}) => api(path, body).then(loadDay).catch((e) => { noteError = e.message; drawnNotes = ''; loadDay().catch(offline); });
let drawnNotes = '';
let noteError = '';
const openProofs = new Set();

function proofOf(note, p, i) {
  const id = `proof-${note.id}-${i}`;
  const where = p.source === 'screen' ? p.site ?? p.app : FROM[p.source];
  const chip = button('', () => {
    const now = !openProofs.has(id);
    now ? openProofs.add(id) : openProofs.delete(id);
    chip.setAttribute('aria-expanded', String(now));
    box.classList.toggle('open', now);
    box.inert = !now;
  }, 'chip');
  chip.append(el('span', '', clock(p.start)), el('span', 'soft', where));
  chip.title = 'Show the proof';
  chip.setAttribute('aria-expanded', String(openProofs.has(id)));
  chip.setAttribute('aria-controls', id);
  const box = el('div', `proof${openProofs.has(id) ? ' open' : ''}`);
  box.id = id;
  box.inert = !openProofs.has(id);
  const inside = el('div');
  const words = el('blockquote', '', p.quote);
  if (p.saw) words.prepend(el('small', 'soft', 'Seen in the picture'));
  const foot = el('div', 'proof-foot');
  foot.append(el('span', '', FROM[p.source]), button('Find in timeline', () => reveal(p.start), 'more'));
  const media = el('div', 'proof-media');
  const load = () => {
    if (media.childElementCount || !(p.frame || p.clip)) return;
    const m = el(p.frame ? 'img' : 'audio');
    m.onerror = () => { const gone = el('p', 'soft', p.frame ? 'The picture is gone.' : 'The sound is gone.'); media.replaceChildren(gone); };
    if (p.frame) m.alt = 'Your screen at that time'; else { m.controls = true; m.preload = 'metadata'; }
    m.src = `/api/proof?id=${p.id}`;
    media.append(m);
  };
  if (openProofs.has(id)) load();
  chip.addEventListener('click', load);
  inside.append(words, media, foot);
  box.append(inside);
  return [chip, box];
}

function showNotes(d) {
  const n = d.notes;
  const same = JSON.stringify([d.day, n, noteError]);
  if (same === drawnNotes) return;
  drawnNotes = same;
  $('ai').hidden = !n.on && !n.list.length;
  const [tools, body] = [[], []];
  const today = d.day === todayKey();
  const fresh = d.end > Date.now() - 7 * 86400000;
  const write = (text, cls) => button(text, () => { noteError = ''; act('/api/notes', { day: d.day }); }, cls);
  const line = (text) => el('p', 'empty', text);

  if (n.list.length) {
    const grid = el('div', 'groups');
    for (const [key, name] of KINDS) {
      const list = n.list.filter((x) => x.kind === key);
      if (!list.length) continue;
      const ul = el('ul', 'bullets');
      ul.append(...list.map((x) => {
        const li = el('li');
        const pairs = x.proofs.map((p, i) => proofOf(x, p, i));
        const chips = el('div', 'chips');
        chips.append(el('span', 'tag', x.parts ? TOPICS[x.parts.topic] ?? GROUPS[x.group] : GROUPS[x.group]), ...(x.parts?.date ? [el('span', 'tag when', whenOf(x.parts.date))] : []), ...pairs.map(([c]) => c));
        li.append(el('p', '', x.text), chips, ...pairs.map(([, b]) => b));
        return li;
      }));
      const g = el('div');
      g.append(el('h3', '', name), ul);
      grid.append(g);
    }
    body.push(grid);
  }
  if (noteError) body.push(line(noteError));

  if (n.job) {
    const p = el('div', 'working');
    p.append(el('span', '', n.job.looking ? `Looking at your screen, ${n.job.done} of ${n.job.of}` : n.job.of ? n.job.done < n.job.of ? `Reading part ${n.job.done + 1} of ${n.job.of}` : 'Picking the best ones' : 'Getting ready'), meter(n.job.of ? n.job.done / n.job.of : 0));
    body.unshift(p);
    tools.push(button('Stop', () => act('/api/notes/stop')));
  } else if (n.download !== null) {
    const p = el('div', 'working');
    p.append(el('span', '', `Getting the AI model, ${Math.floor(n.download * 100)}%`), meter(n.download));
    body.unshift(p);
  } else if (n.on && fresh) {
    if (n.ready === 'no-ollama') body.push(line('Notes need Ollama, a free app that runs AI on this PC. Install it from ollama.com and this changes by itself.'));
    else if (n.ready === 'no-key') body.push(line('This model needs your OpenRouter key. Save it in Windows as a user variable named OPENROUTER_API_KEY, and this changes by itself.'));
    else if (n.ready === 'no-model') {
      const p = el('div', 'ask');
      p.append(el('span', '', `Notes need an AI model that runs on this PC. ${SIZES[n.model] ? `The download is ${SIZES[n.model]}.` : ''}`), button('Download', () => act('/api/notes/model'), 'btn primary'));
      body.push(p);
    } else if (n.made === null) {
      const p = el('div', 'ask');
      p.append(el('span', '', n.busy ? 'Another day is being written now.' : today ? 'Today gets its notes tonight, while you are away.' : 'This day gets its notes while you are away.'));
      if (!n.busy) p.append(write('Write them now', 'btn primary'));
      body.push(p);
    } else {
      if (!n.list.length) body.push(line('Nothing here was sure enough to keep.'));
      if (!n.whole && !n.busy) tools.push(write('Update'));
    }
    if (n.problem && n.ready === 'yes') body.push(line(n.problem.text));
  } else if (!n.list.length) body.push(line('No notes for this day.'));

  if (n.list.length && !n.job) tools.unshift(el('span', 'soft', n.whole ? `By ${n.by.replace('openrouter/', '')}` : `Up to ${clock(n.upto)}`));
  if (n.missed && !n.job) body.push(line(n.missed === 1 ? 'One part of the day could not be read.' : `${n.missed} parts of the day could not be read.`));
  $('ai-tools').replaceChildren(...tools);
  $('ai-body').replaceChildren(...body);
}

let rowsNow = [];
function light(row) {
  row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  row.classList.add('lit');
  setTimeout(() => row.classList.remove('lit'), 1400);
}
const reveal = (t) => { const hit = rowsNow.find((r) => t < r.end) ?? rowsNow.at(-1); if (hit) light(hit.row); };

/* Music of the day */
let drawnSongs = '';
let allSongs = false;
function showSongs(list) {
  const same = JSON.stringify([day, list, allSongs]);
  if (same === drawnSongs) return;
  drawnSongs = same;
  $('songs-card').hidden = !list.length;
  $('songs-sum').textContent = `${list.length} ${list.length === 1 ? 'song' : 'songs'}, ${long(list.reduce((n, s) => n + s.end - s.start, 0))}`;
  $('songs').replaceChildren(...(allSongs ? list : list.slice(-6)).map((s) => {
    const li = el('li');
    const skip = s.skipped ? `skipped at ${s.skip_pct != null ? `${s.skip_pct}%` : long(s.skip_ms || 0)}` : '';
    const where = [s.artist || s.app, s.foreground_app, skip].filter(Boolean).join(' · ');
    li.append(el('time', '', clock(s.start)), el('b', '', s.song), el('span', 'soft', where));
    return li;
  }));
  $('songs-more').hidden = list.length <= 6;
  $('songs-more').textContent = allSongs ? 'Show the latest' : `Show all ${list.length}`;
}
$('songs-more').addEventListener('click', () => { allSongs = !allSongs; loadDay().catch(offline); });

/* You */
const hourName = (h) => new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
const peakOf = (hours) => (hours?.some(Boolean) ? hours.indexOf(Math.max(...hours)) : -1);
const hueOf = (name) => [...String(name)].reduce((n, c) => n + c.charCodeAt(0) * 17, 0) % 360;
/** One bar for each hour of the day. */
function clockBars(hours, say, tall) {
  const box = el('div', tall ? 'hours tall' : 'hours');
  const max = Math.max(...hours, 1);
  const best = peakOf(hours);
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', best < 0 ? 'No hours yet' : `Most around ${hourName(best)}`);
  hours.forEach((n, h) => {
    const b = el('div', h === best ? 'best' : '');
    const i = el('i');
    i.style.height = `${n ? Math.max(6, (n / max) * 100) : 0}%`;
    b.append(i);
    b.tabIndex = 0;
    const show = (e) => tip(e.clientX != null ? e : { clientX: b.getBoundingClientRect().left, clientY: b.getBoundingClientRect().bottom }, hourName(h), say(n), '');
    b.addEventListener('pointermove', show);
    b.addEventListener('focus', show);
    b.addEventListener('pointerleave', hideTip);
    b.addEventListener('blur', hideTip);
    box.append(b);
  });
  const ends = el('div', 'hour-names');
  ends.append(...[0, 6, 12, 18].map((h) => el('span', '', hourName(h))));
  const all = el('div');
  all.append(box, ends);
  return all;
}
const dayName = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
function rank(list, name, more) {
  const ol = el('ol', 'rank');
  ol.append(...list.map((x) => { const li = el('li'); li.append(el('b', '', name(x)), el('span', 'soft', more(x))); return li; }));
  return ol;
}
function ranked(list, name, value, label, extra) {
  const max = Math.max(...list.map(value), 1);
  const ol = el('ol', 'ranked');
  ol.append(...list.map((x, i) => {
    const li = el('li');
    const fill = el('i', 'fill');
    fill.style.width = `${(value(x) / max) * 100}%`;
    const art = el('span', 'avatar', String(name(x)).trim().slice(0, 1).toUpperCase() || '?');
    art.style.background = `hsl(${hueOf(name(x))} 42% 38%)`;
    const who = el('div', 'who');
    who.append(el('b', '', name(x)));
    if (extra) who.append(el('small', '', extra(x)));
    li.append(fill, el('span', 'n', String(i + 1)), art, who, el('span', '', label(x)));
    return li;
  }));
  return ol;
}
function kpi(value, label, note) {
  const c = el('div', 'card stat');
  c.append(el('b', '', value), el('span', '', label));
  if (note) c.append(el('small', '', note));
  return c;
}
function card(title, sub, span, ...inside) {
  const c = el('section', `card ${span}`);
  const h = el('div', 'card-head');
  const wrap = el('div');
  wrap.append(el('h2', '', title));
  if (sub) wrap.append(el('p', 'card-sub', sub));
  h.append(wrap);
  c.append(h, ...inside);
  return c;
}
function skeletonYou() {
  $('you-kpis').replaceChildren(...['Listened', 'Top artist', 'Words a minute', 'Peak hour'].map((label) => kpi('—', label)));
  const bone = (span, tall) => {
    const c = el('section', `card ${span} skel`);
    c.append(el('i'), el('i', tall ? 'wide' : ''), el('i'), el('i'));
    return c;
  };
  $('you').replaceChildren(bone('span-12', true), bone('span-6'), bone('span-6'), bone('span-4'), bone('span-8'));
}
let drawnYou = '';
let youDays = Number(localStorage.getItem('youDays')) === 7 ? 7 : 30;
let allLists = false;
function paintRange() {
  $('you-range').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === youDays)));
}
async function loadYou() {
  paintRange();
  if (!$('you').childElementCount) skeletonYou();
  let a;
  try { a = await api(`/api/about?days=${youDays}`); }
  catch (e) {
    $('you-hint').textContent = e.message;
    $('you-kpis').replaceChildren();
    $('you').replaceChildren(card('Could not load You', '', 'span-12', el('p', 'error', e.message)));
    return;
  }
  const same = JSON.stringify([a, allLists, youDays]);
  if (same === drawnYou) return;
  drawnYou = same;
  const range = a.range === 7 ? '7 days' : '30 days';
  $('you-hint').textContent = a.days ? `Last ${range}. Counted from ${a.days === 1 ? '1 day' : `${a.days} days`} with something saved.` : 'This fills in as days get their notes and music plays.';
  const none = (t) => el('p', 'empty', t);
  const sub = (t) => el('h3', '', t);
  const cards = [];
  const add = (build) => { try { const c = build(); if (c) cards.push(c); } catch { cards.push(card('Could not show this', '', 'span-6', none('The rest of the page is still here.'))); } };
  const m = a.music ?? { songs: [], artists: [], hours: Array(24).fill(0), skips: 0, ms: 0 };
  const listenPeak = peakOf(m.hours);
  const talkPeak = peakOf(a.talk?.hours);
  const typePeak = peakOf(a.typing?.hours);
  $('you-kpis').replaceChildren(
    kpi(m.ms ? long(m.ms) : '—', 'Listened', m.songs?.length ? `${m.songs.length} songs in the top list` : 'No music yet'),
    kpi(m.artists?.[0]?.name ?? '—', 'Top artist', m.artists?.[0] ? long(m.artists[0].ms) : 'No artist yet'),
    kpi(a.talk?.words ? String(a.talk.pace) : '—', 'Words a minute', a.talk?.words ? `${a.talk.words.toLocaleString()} words` : 'No speech yet'),
    kpi(listenPeak >= 0 ? hourName(listenPeak) : talkPeak >= 0 ? hourName(talkPeak) : typePeak >= 0 ? hourName(typePeak) : '—', 'Peak hour', listenPeak >= 0 ? 'When you listen most' : talkPeak >= 0 ? 'When you talk most' : 'When you type most'),
  );
  add(() => card('When you listen', `Daily average over ${range}`, 'span-12', ...((m.songs ?? []).length ? [
    clockBars(m.hours ?? Array(24).fill(0), (n) => (n ? `${long(n)} a day on average` : 'nothing'), true),
    el('p', 'chart-foot', m.skips ? (m.skips === 1 ? '1 skip in this range.' : `${m.skips} skips in this range.`) : 'No skips in this range.'),
  ] : [none('No music seen yet.')])));
  add(() => card('Top artists', range, 'span-6', m.artists?.length ? ranked(m.artists, (x) => x.name, (x) => x.ms, (x) => long(x.ms), (x) => (x.plays === 1 ? '1 play' : `${x.plays} plays`)) : none('No artists yet.')));
  add(() => card('Top songs', range, 'span-6', m.songs?.length ? ranked(m.songs, (x) => x.name, (x) => x.plays, (x) => (x.plays === 1 ? 'once' : `${x.plays} times`)) : none('No songs yet.')));
  add(() => card('Games', range, 'span-4', a.games?.length ? ranked(a.games, (x) => x.name, (x) => x.ms, (x) => long(x.ms), (x) => (x.days === 1 ? '1 day' : `${x.days} days`)) : none('No games seen yet.')));
  add(() => card('How you talk', a.talk?.words ? `About ${a.talk.pace} words a minute. Daily average over ${range}` : `Daily average over ${range}`, 'span-8', ...(a.talk?.words ? [
    clockBars(a.talk.hours ?? Array(24).fill(0), (n) => (n ? `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} words a day on average` : 'nothing')),
    ...(a.talk.phrases?.length ? [sub('What you say often'), ranked(a.talk.phrases, (x) => x.text, (x) => x.count, (x) => `${x.count} times`)] : []),
  ] : [none('No speech counted yet.')])));
  add(() => card('When you type', `Daily average over ${range}. What you type is never recorded`, 'span-6', a.typing?.hours?.some(Boolean) ? clockBars(a.typing.hours, (n) => (n ? `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} bursts a day on average` : 'nothing')) : none('No typing seen yet.')));
  add(() => {
    const lists = a.library?.playlists ?? [];
    if (!lists.length) return card('Playlists', range, 'span-6', none('No playlists synced yet.'));
    const shown = allLists ? lists : lists.slice(0, 6);
    const grid = el('div', 'tiles');
    grid.append(...shown.map((x) => { const t = el('div', 'tile'); t.append(el('b', '', x.name), el('span', '', x.service || 'playlist')); return t; }));
    const more = lists.length > 6 ? button(allLists ? 'Show less' : `Show all ${lists.length}`, () => { allLists = !allLists; drawnYou = ''; loadYou().catch(offline); }, 'more') : null;
    return card('Playlists', `${lists.length} saved`, 'span-6', grid, ...(more ? [more] : []));
  });
  add(() => a.facts?.length ? card('Good to know', range, 'span-6', rank(a.facts.slice(0, 12), (x) => x.text, (x) => dayName(x.day))) : null);
  add(() => {
    const by = new Map();
    for (const x of [...(a.ongoing ?? [])].sort((p, q) => !p.project - !q.project)) { const k = x.project ?? 'Everything else'; by.set(k, [...(by.get(k) ?? []), x]); }
    return by.size ? card('Ongoing', range, 'span-6', ...[...by].flatMap(([name, list]) => [sub(name), rank(list.slice(0, 4), (x) => x.text, (x) => dayName(x.day))])) : null;
  });
  $('you').replaceChildren(...cards);
}
$('you-range').addEventListener('click', (e) => {
  const days = Number(e.target.dataset?.days);
  if (days !== 7 && days !== 30) return;
  youDays = days;
  localStorage.setItem('youDays', String(days));
  drawnYou = '';
  loadYou().catch(offline);
});

/* Day */
const look = (seg, slots) => (seg.kind === 'gap' ? 'gap' : seg.kind === 'away' ? 'away' : slots.get(seg.label) ?? 'other');

function showDay(d) {
  showNotes(d);
  showSongs(d.songs);
  const same = JSON.stringify([d.day, d.segments, d.totals]);
  if (same === drawn) return;
  drawn = same;
  const [y, m, n] = d.day.split('-').map(Number);
  $('day-title').textContent = new Date(y, m - 1, n).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  $('next').disabled = d.day >= todayKey();
  $('prev').disabled = d.day <= firstDay;
  $('today').hidden = d.day === todayKey();

  const t = d.totals;
  $('stats').replaceChildren(...[
    ['Active', t.active], ['Away', t.away], ['Speech on your mic', t.mic], ['Speech on the PC', t.pc],
  ].map(([name, ms]) => { const c = el('div', 'card stat'); c.append(el('b', '', long(ms)), el('span', '', name)); return c; }));

  const by = new Map();
  for (const s of d.segments) if (s.kind === 'active') by.set(s.label, (by.get(s.label) ?? 0) + s.end - s.start);
  const top = [...by].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const slots = new Map(top.slice(0, 3).map((k, i) => [k, `s${i + 1}`]));
  const kinds = new Set(d.segments.map((s) => s.kind));
  const legend = [...slots].map(([k, c]) => [k, c]);
  if (top.length > 3) legend.push(['Everything else', 'other']);
  if (kinds.has('away')) legend.push(['Away', 'away']);
  if (kinds.has('gap')) legend.push(['Not recorded', 'gap']);
  $('legend').replaceChildren(...legend.map(([k, c]) => { const s = el('span'); s.append(el('i', `dot ${c}`), k); return s; }));

  const span = d.end - d.start;
  const rows = [];
  rowsNow = [];
  $('list').replaceChildren();
  $('strip').replaceChildren();
  d.segments.forEach((s) => {
    const cls = look(s, slots);
    const row = el('li', s.kind === 'active' ? '' : 'quiet');
    const time = el('time', '', clock(s.start));
    time.dateTime = new Date(s.start).toISOString();
    row.append(time, el('i', `dot ${cls}`), el('b', '', s.label), el('span', 'long', long(s.end - s.start)));
    const others = (s.apps ?? []).filter((a) => a.name !== s.label).map((a) => a.name);
    const detail = s.detail ?? (others.length ? others.join(', ') : '');
    if (detail) { const small = el('small', '', detail); small.title = detail; row.append(small); }
    rows.push(row);
    rowsNow.push({ end: s.end, row });

    const bar = el(s.kind === 'gap' ? 'div' : 'button', `seg ${cls}`);
    bar.style.left = `${((s.start - d.start) / span) * 100}%`;
    bar.style.width = `max(2px, ${((s.end - s.start) / span) * 100}%)`;
    const spoken = `${s.label}, ${clock(s.start)} to ${clock(s.end)}, ${long(s.end - s.start)}`;
    bar.setAttribute('aria-label', spoken);
    if (s.kind === 'gap') bar.setAttribute('role', 'img');
    const show = (e) => tip(e, s.label, `${clock(s.start)} to ${clock(s.end)}`, long(s.end - s.start));
    bar.addEventListener('pointermove', show);
    bar.addEventListener('focus', () => { const r = bar.getBoundingClientRect(); show({ clientX: r.left + r.width / 2, clientY: r.bottom }); });
    bar.addEventListener('pointerleave', hideTip);
    bar.addEventListener('blur', hideTip);
    if (s.kind !== 'gap') bar.addEventListener('click', () => light(row));
    $('strip').append(bar);
  });
  $('list').append(...(rows.length ? rows : [el('li', 'quiet', '')]));
  if (!rows.length) $('list').replaceChildren(el('p', 'empty', 'Nothing here yet. Your day fills in as you work.'));

  const steps = innerWidth < 760 ? 4 : 8;
  $('ticks').replaceChildren(...Array.from({ length: steps + 1 }, (_, i) => {
    const at = i === steps ? d.end : new Date(y, m - 1, n, (24 / steps) * i).getTime();
    const s = el('span', '', new Date(at).toLocaleTimeString([], { hour: 'numeric' }));
    s.style.left = `${((at - d.start) / span) * 100}%`;
    return s;
  }));

  bars('projects', t.projects, t.active, 'No project seen yet. Add folders or words in Settings.');
  bars('apps', t.apps, t.active, 'No apps yet.');
  bars('sites', t.sites, t.active, 'No sites yet.');
}

const open = new Set();
function bars(id, list, whole, none) {
  const box = $(id);
  if (!list.length) return box.replaceChildren(el('p', 'empty', none));
  const max = Math.max(list[0].ms, 1);
  const shown = open.has(id) ? list : list.slice(0, 6);
  box.replaceChildren(...shown.map((x) => {
    const b = el('div', 'bar');
    const name = el('span', '', x.name);
    name.title = `${x.name}, ${Math.round((x.ms / Math.max(whole, 1)) * 100)}% of active time`;
    const i = el('i');
    i.style.width = `${(x.ms / max) * 100}%`;
    b.append(name, el('span', '', long(x.ms)), i);
    return b;
  }));
  if (list.length > 6) {
    const more = el('button', 'more', open.has(id) ? 'Show less' : `Show all ${list.length}`);
    more.addEventListener('click', () => { open.has(id) ? open.delete(id) : open.add(id); bars(id, list, whole, none); });
    box.append(more);
  }
}

function tip(e, a, b, c) {
  const t = $('tip');
  t.replaceChildren(el('b', '', a), el('span', '', b), ...(c ? [el('span', '', c)] : []));
  t.hidden = false;
  t.style.left = `${Math.max(8, Math.min(e.clientX + 12, innerWidth - t.offsetWidth - 8))}px`;
  t.style.top = `${Math.min(e.clientY + 16, innerHeight - t.offsetHeight - 8)}px`;
}
const hideTip = () => { $('tip').hidden = true; };

let soon = 0;
async function loadDay() {
  const wanted = day;
  const d = await api(`/api/day?d=${wanted}`);
  if (wanted !== day) return;
  showDay(d);
  clearTimeout(soon);
  if (d.notes.job || d.notes.download !== null) soon = setTimeout(() => loadDay().catch(offline), 1500);
}
function go(key) { noteError = ''; day = key; following = key === todayKey(); hideTip(); loadDay().catch(offline); }

async function refresh() {
  if (following && day !== todayKey()) day = todayKey(); // midnight passed
  try {
    showStatus(await api('/api/status'));
    const days = await api('/api/days');
    firstDay = days.at(-1)?.day ?? todayKey();
    await loadDay();
  } catch { offline(); }
}

/* Settings */
const form = $('form');
const text = (list) => list.join('\n');
const read = (name) => form.elements[name].value.split('\n').map((s) => s.trim()).filter(Boolean);

function projectRow(p = { name: '', words: [] }) {
  const row = el('div', 'project');
  const input = (label, value, hint) => { const i = el('input'); i.type = 'text'; i.value = value; i.placeholder = hint; i.setAttribute('aria-label', label); return i; };
  const remove = el('button', 'btn', 'Remove');
  remove.type = 'button';
  remove.addEventListener('click', () => { row.remove(); changed(); });
  row.append(input('Project name', p.name, 'Name'), input('Words to look for', p.words.join(', '), 'Words, split by commas'), remove);
  $('project-rows').append(row);
  return row;
}

function fill(s) {
  form.elements.quietOn.checked = s.quiet.on;
  form.elements.quietFrom.value = s.quiet.from;
  form.elements.quietTo.value = s.quiet.to;
  for (const k of ['audio', 'keepScreenshots', 'music']) form.elements[k].checked = s[k];
  form.elements.spotifyClientId.value = s.spotifyClientId ?? '';
  if (status?.spotify?.redirect) $('spotify-redirect').textContent = status.spotify.redirect;
  $('spotify-state').textContent = status?.spotify?.connected ? `Spotify is connected.${status.spotify.lastSync ? ` Last sync ${new Date(status.spotify.lastSync).toLocaleString()}.` : ''}` : (status?.spotify?.problem || 'Spotify is not connected.');
  const last = status?.lastImport;
  $('import-state').textContent = last ? `Last import: ${last.added} added, ${last.matched} matched live plays, ${last.seen} read.` : '';
  for (const k of ['projectRoots', 'blockedSites', 'blockedWindows', 'agentApps']) form.elements[k].value = text(s[k]);
  form.elements.notesOn.checked = s.notes.on;
  form.elements.notesAt.value = s.notes.at;
  fillModels(s.notes.model);
  document.querySelectorAll('[data-notes]').forEach((r) => { r.hidden = !s.notes.on; });
  $('project-rows').replaceChildren();
  s.projects.forEach(projectRow);
  $('quiet-times').hidden = !s.quiet.on;
  $('where').textContent = `Raw data stays in ${s.rawDir} for ${s.rawDays} days. Notes, songs and time totals stay until you delete them.`;
  $('save-bar').hidden = true;
}

const REMOTE = 'openrouter/';
function modelHint() {
  $('model-hint').textContent = form.elements.notesModel.value.startsWith(REMOTE)
    ? 'The text, pictures, sound and clips of your day go to OpenRouter, other people included. Anything that shows a password or a blocked window stays here. Only providers that keep nothing are asked.'
    : 'Runs on this PC. Nothing leaves it.';
}

async function fillModels(now) {
  const box = form.elements.notesModel;
  const set = (list) => { box.replaceChildren(...list.map((m) => { const o = el('option', '', m.label); o.value = m.name; return o; })); box.value = now; };
  set([{ name: now, label: now }]);
  modelHint();
  const r = await api('/api/models').catch(() => null);
  if (!r) return;
  const have = (r.models ?? []).map((m) => m.name);
  const pick = box.value;
  set([...new Set([now, ...r.suggested, ...have])].map((name) => ({ name, label: name.startsWith(REMOTE) ? `${name.slice(REMOTE.length)} (OpenRouter)` : have.includes(name) ? name : `${name} (download)` })));
  box.value = pick;
}

function collect() {
  return {
    notes: { on: form.elements.notesOn.checked, at: form.elements.notesAt.value, model: form.elements.notesModel.value },
    quiet: { on: form.elements.quietOn.checked, from: form.elements.quietFrom.value, to: form.elements.quietTo.value },
    audio: form.elements.audio.checked, music: form.elements.music.checked, keepScreenshots: form.elements.keepScreenshots.checked,
    spotifyClientId: form.elements.spotifyClientId.value.trim(),
    projectRoots: read('projectRoots'), blockedSites: read('blockedSites'), blockedWindows: read('blockedWindows'), agentApps: read('agentApps'),
    projects: [...$('project-rows').children].map((r) => {
      const [name, words] = r.querySelectorAll('input');
      return { name: name.value.trim(), words: words.value.split(',').map((w) => w.trim()).filter(Boolean) };
    }).filter((p) => p.name),
  };
}

function changed() {
  modelHint();
  $('quiet-times').hidden = !form.elements.quietOn.checked;
  document.querySelectorAll('[data-notes]').forEach((r) => { r.hidden = !form.elements.notesOn.checked; });
  $('save-note').className = '';
  $('save-note').textContent = 'You have changes to save.';
  $('save-bar').hidden = false;
}

form.addEventListener('input', changed);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const s = await api('/api/settings', collect());
    showStatus(s);
    fill(s.settings);
    drawn = '';
  } catch (err) {
    $('save-note').className = 'wrong';
    $('save-note').textContent = err.message;
  }
});
$('undo').addEventListener('click', () => fill(status.settings));
$('add-project').addEventListener('click', () => { projectRow().querySelector('input').focus(); changed(); });
$('spotify-login').addEventListener('click', async () => {
  try {
    if (form.elements.spotifyClientId.value.trim() !== (status.settings.spotifyClientId ?? '')) await api('/api/settings', collect());
    const r = await api('/api/spotify/login', {});
    window.open(r.url, 'spotify-login');
  } catch (err) { $('spotify-state').textContent = err.message; }
});
$('spotify-sync').addEventListener('click', async () => {
  try { const s = await api('/api/spotify/sync', {}); $('spotify-state').textContent = s.connected ? 'Spotify sync finished.' : 'Spotify is not connected.'; }
  catch (err) { $('spotify-state').textContent = err.message; }
});
$('spotify-off').addEventListener('click', async () => {
  try { await api('/api/spotify/disconnect', {}); $('spotify-state').textContent = 'Spotify is not connected.'; }
  catch (err) { $('spotify-state').textContent = err.message; }
});
$('import-history').addEventListener('click', async () => {
  try {
    const r = await api('/api/import', { path: form.elements.importPath.value.trim() });
    $('import-state').textContent = `${r.added} added, ${r.matched} matched live plays, ${r.kept} already stored, ${r.seen} read.`;
  } catch (err) { $('import-state').textContent = err.message; }
});

/* Frame */
const VIEWS = ['day', 'you', 'settings'];
function view(name) {
  if ($(`view-${name}`).hidden) scrollTo(0, 0);
  for (const v of VIEWS) {
    $(`view-${v}`).hidden = v !== name;
    $(`tab-${v}`).setAttribute('aria-selected', String(v === name));
    $(`tab-${v}`).tabIndex = v === name ? 0 : -1;
  }
  if (name === 'settings' && status && $('save-bar').hidden) fill(status.settings);
  if (name === 'day') loadDay().catch(offline);
  if (name === 'you') loadYou().catch(offline);
}
$('tab-day').addEventListener('click', () => view('day'));
$('tab-you').addEventListener('click', () => view('you'));
$('tab-settings').addEventListener('click', () => view('settings'));
document.querySelector('.pills').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const now = VIEWS.findIndex((v) => !$(`view-${v}`).hidden);
  const next = VIEWS[(now + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length];
  view(next);
  $(`tab-${next}`).focus();
});
$('prev').addEventListener('click', () => go(shift(day, -1)));
$('next').addEventListener('click', () => go(shift(day, 1)));
$('today').addEventListener('click', () => go(todayKey()));

const menu = $('pause-menu');
const closeMenu = () => { menu.hidden = true; $('pause').setAttribute('aria-expanded', 'false'); };
$('pause').addEventListener('click', async () => {
  if (status?.pause) return api('/api/resume', {}).then(showStatus).catch(offline);
  menu.hidden = !menu.hidden;
  $('pause').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector('button').focus();
});
menu.addEventListener('click', (e) => {
  const v = e.target.dataset?.minutes;
  if (v === undefined) return;
  const [y, m, d] = shift(todayKey(), 1).split('-').map(Number);
  const minutes = v === '' ? null : v === 'tomorrow' ? Math.max(1, (new Date(y, m - 1, d) - Date.now()) / 60000) : Number(v);
  closeMenu();
  $('pause').focus();
  api('/api/pause', { minutes }).then(showStatus).catch(offline);
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu-wrap')) closeMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) { closeMenu(); $('pause').focus(); }
  if (menu.hidden || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const items = [...menu.children];
  items.at((items.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)) % items.length).focus();
});

const theme = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); };
theme(localStorage.getItem('theme') ?? 'dark');
$('theme').addEventListener('click', () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

const spotifyBack = new URLSearchParams(location.search);
refresh().then(() => {
  if (!spotifyBack.has('spotify') || !status) return;
  view('settings');
  fill(status.settings);
  $('spotify-state').textContent = spotifyBack.get('spotify') === 'ok' ? 'Spotify is connected.' : (spotifyBack.get('why') || 'Spotify was not connected.');
  history.replaceState(null, '', '/');
});
setInterval(() => { if (!document.hidden) refresh(); }, 10000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
