import { maybeGames, played, sayGame } from './games.ts';
import { about } from './habits.ts';
import type { Phone } from './phone.ts';
import { SUGGESTED } from './openrouter.ts';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync, statfsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { Media, typeOf } from './media.ts';
import { applySettings, type Config, DEFAULT_MODEL, saveConfig, SMALL_MODEL } from './config.ts';
import type { Ledger } from './ledger.ts';
import { type Choice, CHOICES } from './review.ts';
import type { Supervisor } from './recorder.ts';
import type { Writer } from './writer.ts';
import { RECORDER_VERSION } from './recorder.ts';
import { buildDay, buildDays } from './day.ts';
import { health } from './health.ts';
import { shown } from './patterns.ts';
import { search } from './search.ts';
import { DAY, dayKey, dayRange } from './time.ts';

const WEB = join(import.meta.dirname, '..', 'web');
const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};
const HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type App = { config: Config; ledger: Ledger; supervisor: Supervisor; writer: Writer; phone: Phone; now: () => number; onSettings?: () => void; ingestError?: string | null; screenshotsLeft?: boolean; rawLeft?: boolean };

function status(app: App) {
  const { supervisor: s, config, ledger } = app;
  const warnings = s.warnings();
  if (app.ingestError) warnings.push('The day could not be read. Trying again.');
  if (app.rawLeft) warnings.push('Raw data older than its limit is still here. See Health in Settings.');
  if (app.screenshotsLeft) warnings.push('Screenshots are not being deleted. Turn off recording until this is fixed.');
  let free: number | null = null;
  try {
    const f = statfsSync(config.rawDir);
    free = f.bavail * f.bsize;
    if (free < 10e9) warnings.push('Less than 10 GB is free on the raw data drive.');
  } catch { /* the folder is made on first record */ }
  return {
    state: s.state, detail: s.detail, pause: s.pause, warnings, free, now: app.now(), ingested: Number(ledger.get('ingested')) || null,
    recorder: RECORDER_VERSION, pid: process.pid, retention: s.retentionOk, audio: s.audioStatus, phone: app.phone.view(),
    settings: {
      quiet: config.quiet, blockedSites: config.blockedSites, blockedWindows: config.blockedWindows,
      projectRoots: config.projectRoots, projects: config.projects, agentApps: config.agentApps, keepScreenshots: config.keepScreenshots,
      audio: config.audio, music: config.music, tools: config.tools, phone: config.phone, command: `node "${join(import.meta.dirname, 'main.ts')}" mcp`, notes: config.notes, rawDir: config.rawDir, rawDays: config.rawDays,
    },
  };
}

async function body(req: IncomingMessage): Promise<any> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 200_000) throw new Error('Too much data.');
  }
  return text ? JSON.parse(text) : {};
}

/** What a phone may load before it is signed in. */
const DOOR: Record<string, [string, string]> = { '/': ['phone.html', 'text/html; charset=utf-8'], '/phone.js': ['phone.js', 'text/javascript; charset=utf-8'], '/app.css': FILES['/app.css'] };

/** This PC with its key, or your own phone with one of its own. Never on behalf of another site. */
export function createApp(app: App): Server {
  return createServer(async (req, res) => {
    const send = (code: number, data: unknown, type = 'application/json') => {
      res.writeHead(code, { ...HEADERS, 'content-type': type });
      res.end(type === 'application/json' ? JSON.stringify(data) : data as any);
    };
    try {
      const { port } = app.config;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, `vitoz.localhost:${port}`];
      const host = (req.headers.host ?? '').toLowerCase();
      const remote = app.phone?.hosts.includes(host) ?? false;
      if (!hosts.includes(host) && !remote) return send(403, { error: 'Wrong address.' });
      const url = new URL(req.url ?? '/', `http://${host}`);
      if (url.pathname === '/ping') return send(200, { app: 'vitoz-memory' });

      const given = url.searchParams.get('k');
      if (req.method === 'GET' && url.pathname === '/' && !remote && given && same(given, app.config.key)) {
        res.writeHead(303, { ...HEADERS, location: '/', 'set-cookie': `vitoz=${app.config.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
        return res.end();
      }
      const cookie = /(?:^|;\s*)vitoz=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
      const own = req.headers.origin ? req.headers.origin === `http://${host}` : !remote && (!!bearer || req.headers['sec-fetch-site'] === 'same-origin');
      const json = /^application\/json/.test(req.headers['content-type'] ?? '');
      if (remote) {
        const phone = /(?:^|;\s*)vitoz_phone=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
        if (!app.phone.allowed(phone)) {
          const door = req.method === 'GET' ? DOOR[url.pathname] : undefined;
          if (door) return send(200, readFileSync(join(WEB, door[0])), door[1]);
          if (req.method !== 'POST' || url.pathname !== '/api/phone/in') return send(401, { error: 'Sign in again.' });
          if (!own || !json) return send(403, { error: 'Wrong site.' });
          const r = app.phone.enter((await body(req).catch(() => ({})))?.code);
          if ('error' in r) return send(403, r);
          res.setHeader('set-cookie', `vitoz_phone=${r.key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`);
          return send(200, {});
        }
      } else if (!same(cookie, app.config.key) && !same(bearer, app.config.key)) {
        return send(401, 'Open Vitoz Memory from your Start menu.', 'text/plain; charset=utf-8');
      }

      if (req.method === 'GET') {
        const file = FILES[url.pathname];
        if (file) return send(200, readFileSync(join(WEB, file[0])), file[1]);
        if (url.pathname === '/api/status') return send(200, status(app));
        if (url.pathname === '/api/health') return send(200, { lines: health(app.ledger, app.config, app.now(), { state: app.supervisor.state, retention: app.supervisor.retentionOk }) });
        if (url.pathname === '/api/days') return send(200, buildDays(app.ledger, app.now()));
        if (url.pathname === '/api/day') {
          const day = url.searchParams.get('d') ?? dayKey(app.now());
          try { dayRange(day); } catch { return send(400, { error: 'That is not a day.' }); }
          const seen = Number(app.ledger.get('ingested')) || app.now();
          return send(200, { ...buildDay(app.ledger, day, Math.min(app.now(), seen)), notes: app.writer.view(day), songs: app.ledger.plays(...dayRange(day)) });
        }
        if (url.pathname === '/api/search') return send(200, search(app.ledger, url.searchParams.get('q') ?? '', app.now(), { limit: 40 }));
        // Only what proves a note, by the note's own number. The rest of the recordings can't be asked for.
        if (url.pathname === '/api/proof') {
          const p = app.ledger.proof(Number(url.searchParams.get('id')) || 0);
          const media = new Media(app.config);
          const file = p?.frame ? await media.picture(p.frame) : p?.clip ? await media.sound(p.clip) : null;
          return file ? send(200, file, typeOf(file.toString('base64', 0, 18))!.replace('/mp3', '/mpeg')) : send(404, { error: 'That recording is gone.' });
        }
        if (url.pathname === '/api/models') return send(200, { models: await app.writer.deps.models(), suggested: [DEFAULT_MODEL, SMALL_MODEL, ...SUGGESTED] });
        if (url.pathname === '/api/about') {
          const now = app.now();
          return send(200, {
            ...about(app.ledger.habits(dayKey(now - 29 * DAY), dayKey(now)), app.ledger.plays(now - 30 * DAY, now), played(app.ledger, now - 30 * DAY, now)),
            maybe: maybeGames(app.ledger, now - 30 * DAY, now), notesOn: app.config.notes.on,
            ongoing: app.ledger.recent('ongoing', dayKey(now - 13 * DAY)), facts: app.ledger.recent('about', '0000-00-00'), reviews: app.ledger.reviews(), marks: app.ledger.marks(), patterns: shown(app.ledger, now),
          });
        }
        return send(404, { error: 'Not found.' });
      }
      if (req.method !== 'POST') return send(405, { error: 'Not allowed.' });
      if (!own) return send(403, { error: 'Wrong site.' });
      if (!json) return send(415, { error: 'JSON only.' });
      let input: any;
      try { input = await body(req); } catch { return send(400, { error: 'That could not be read.' }); }

      if (url.pathname === '/api/pause') {
        const m = input.minutes ?? null;
        if (m !== null && !(Number.isFinite(m) && m > 0 && m <= 7 * 24 * 60)) return send(400, { error: 'Pick a time to pause for.' });
        await app.supervisor.setPause(m);
        return send(200, status(app));
      }
      if (url.pathname === '/api/resume') {
        await app.supervisor.resume();
        return send(200, status(app));
      }
      if (url.pathname === '/api/notes') {
        const day = String(input.day ?? dayKey(app.now()));
        let range: [number, number];
        try { range = dayRange(day); } catch { return send(400, { error: 'That is not a day.' }); }
        if (range[0] > app.now()) return send(400, { error: 'That day has not happened yet.' });
        if (range[1] < app.now() - app.config.rawDays * DAY) return send(400, { error: 'The raw data for that day is gone.' });
        if (app.writer.job && !app.writer.job.asked) app.writer.stop('you asked for another day');
        for (let i = 0; i < 40 && app.writer.job; i++) await new Promise((r) => setTimeout(r, 50));
        if (app.writer.job) return send(409, { error: 'Notes are already being written.' });
        void app.writer.write(day, true);
        return send(200, app.writer.view(day));
      }
      if (url.pathname === '/api/note') {
        if (!CHOICES.includes(input.do)) return send(400, { error: 'That is not something a note can do.' });
        const id = Number(input.id) || 0;
        if (!app.ledger.hasNote(id)) return send(404, { error: 'That note was written again meanwhile. Look at the new one.' });
        const day = app.ledger.review(id, input.do as Choice, input.text);
        return day ? send(200, app.writer.view(day)) : send(400, { error: 'Write something short for this note.' });
      }
      if (url.pathname === '/api/pattern') {
        const verdict = { keep: 'kept', reject: 'rejected', back: null }[String(input.do)] as 'kept' | 'rejected' | null | undefined;
        if (verdict === undefined) return send(400, { error: 'That is not something a pattern can do.' });
        const p = shown(app.ledger, app.now()).find((x) => x.key === input.key);
        if (!p && !app.ledger.patternWords().has(String(input.key))) return send(404, { error: 'That pattern is gone.' });
        app.ledger.sayPattern(String(input.key), p?.text ?? '', verdict);
        return send(200, {});
      }
      if (url.pathname === '/api/game') {
        const yes = { yes: true, no: false, back: null }[String(input.do)];
        if (yes === undefined || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200) return send(400, { error: 'That is not something a game can do.' });
        return send(200, { was: sayGame(app.ledger, input.name, yes) });
      }
      // Only this PC lets phones in or out.
      if (url.pathname.startsWith('/api/phone/')) {
        if (remote) return send(403, { error: 'Do this on your PC.' });
        if (url.pathname === '/api/phone/code') {
          const c = app.phone.newCode();
          return c ? send(200, c) : send(409, { error: 'Tailscale is not ready yet.' });
        }
        if (url.pathname === '/api/phone/out') { app.phone.forget(); return send(200, {}); }
      }
      if (url.pathname === '/api/notes/stop') {
        app.writer.stop();
        return send(200, {});
      }
      if (url.pathname === '/api/notes/model') {
        void app.writer.getModel();
        return send(200, {});
      }
      if (url.pathname === '/api/settings') {
        const watched = () => JSON.stringify([app.config.blockedSites, app.config.blockedWindows, app.config.audio]);
        const before = watched();
        const phone = app.config.phone;
        if (remote) delete input.phone;
        const error = applySettings(app.config, input);
        if (error) return send(400, { error });
        saveConfig(app.config);
        if (watched() !== before) app.supervisor.restart();
        app.onSettings?.();
        if (app.config.phone !== phone) await app.phone.sync();
        return send(200, status(app));
      }
      return send(404, { error: 'Not found.' });
    } catch (e) {
      if (!res.headersSent) send(500, { error: 'Something went wrong here.' });
      console.error(e);
    }
  });
}
