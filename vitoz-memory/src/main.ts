import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir, loadConfig, saveConfig, toolsOn } from './config.ts';
import { countDays } from './count.ts';
import { applyGames, lookForGames } from './games.ts';
import { ingest } from './ingest.ts';
import { Ledger } from './ledger.ts';
import { screenshotsLeft, Supervisor, sweepScreenshots } from './recorder.ts';
import { oldestRaw, sweepOld } from './health.ts';
import { talk } from './mcp.ts';
import { NowPlaying } from './nowplaying.ts';
import { Phone } from './phone.ts';
import { type App, createApp } from './server.ts';
import { Spotify } from './spotify.ts';
import { DAY, HOUR, MIN, SEC } from './time.ts';
import { Writer } from './writer.ts';

const ALREADY_RUNNING = 3;

function log(line: string) {
  try {
    const dir = join(homeDir(), 'logs');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'vitoz.log');
    try { if (statSync(file).size > 2_000_000) renameSync(file, `${file}.old`); } catch { /* first line */ }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch { /* never let a log line stop the work */ }
  if (process.stdout.isTTY && process.argv[2] !== 'mcp') console.log(line);
}

const isUp = (port: number) => fetch(`http://127.0.0.1:${port}/ping`, { signal: AbortSignal.timeout(4000) })
  .then((r) => r.json()).then((r: any) => r.app === 'vitoz-memory').catch(() => false);

async function serve() {
  const config = loadConfig();
  const app = { config, now: Date.now, ingestError: null } as unknown as App;
  const server = createApp(app);

  // Taking the port first means a second copy can never start a second recorder.
  await new Promise<void>((resolve) => {
    server.once('error', async (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE') throw e;
      const mine = await isUp(config.port);
      log(mine ? 'already running' : `port ${config.port} is used by another program`);
      process.exit(mine ? ALREADY_RUNNING : 1);
    });
    server.listen(config.port, '127.0.0.1', resolve);
  });

  app.ledger = new Ledger(join(homeDir(), 'vitoz.sqlite'));
  const last = app.ledger.lastSpan();
  if (last && Date.now() - last.end > 2 * MIN) log(`was closed for ${Math.round((Date.now() - last.end) / MIN)} min`);
  app.supervisor = new Supervisor(config, app.ledger, undefined, undefined, log);
  const away = () => {
    if (['locked', 'quiet', 'asleep'].includes(app.supervisor.state)) return true;
    if (app.supervisor.state === 'paused') return false; // you may well be here
    const now = Date.now();
    const last = app.ledger.blocks(now - 30 * MIN, now).filter((b) => b.kind === 'active').at(-1);
    return !last || now - last.end > 10 * MIN;
  };
  app.phone = new Phone(config, log);
  app.writer = new Writer(config, app.ledger, away, log);
  const music = new NowPlaying(config, app.ledger, () => app.supervisor.state === 'recording', log);
  app.spotify = new Spotify(config, app.ledger, log);
  app.music = music;
  log(`started, page on port ${config.port}`);

  let reading = false;
  const read = async () => {
    if (reading) return;
    reading = true;
    try {
      const r = await ingest(app.ledger, config, Date.now());
      app.ingestError = null;
      if (r.behind) setTimeout(read, SEC);
    } catch (e) {
      app.ingestError = (e as Error).message;
      log(`reading failed: ${app.ingestError}`);
    } finally {
      reading = false;
    }
  };
  let counting = false;
  const count = async () => {
    if (counting) return;
    counting = true;
    try { await countDays(app.ledger, config, Date.now()); } catch (e) { log(`counting failed: ${(e as Error).message}`); } finally { counting = false; }
  };
  const find = async () => {
    try {
      const n = await lookForGames(app.ledger);
      if (n) log(`looked inside ${n} installed games`);
    } catch (e) { log(`looking for games failed: ${(e as Error).message}`); }
  };
  const tick = () => app.supervisor.tick().catch((e) => log(`tick failed: ${e.message}`));
  const sweep = () => {
    app.screenshotsLeft = false;
    if (config.keepScreenshots) return;
    try {
      sweepScreenshots(config.rawDir, Date.now());
      app.screenshotsLeft = screenshotsLeft(config.rawDir, Date.now());
    } catch (e) { log(`sweep failed: ${(e as Error).message}`); }
  };
  // Once an hour, it checks with its own eyes that nothing outlives the limit.
  const old = () => {
    try {
      const n = sweepOld(config, Date.now());
      if (n) log(`deleted ${n} recordings older than ${config.rawDays} days`);
      const first = oldestRaw(config);
      app.rawLeft = first !== null && Date.now() - first > (config.rawDays + 1) * DAY;
    } catch (e) { log(`old data check failed: ${(e as Error).message}`); }
  };
  app.onSettings = () => { music.tick(); void app.spotify.tick(); void read(); void app.writer.look(); };

  applyGames(app.ledger);
  await tick();
  sweep();
  void find().then(read).then(count);
  setInterval(find, HOUR);
  setInterval(count, 10 * MIN);
  void app.phone.sync();
  setInterval(() => { if (config.phone) void app.phone.sync(); }, 5 * MIN);
  setInterval(tick, 10 * SEC);
  music.tick();
  setInterval(() => music.tick(), MIN);
  setInterval(() => app.spotify.tick().catch((e) => log(`spotify: ${e.message}`)), MIN);
  void app.spotify.tick();
  setInterval(read, MIN);
  setInterval(sweep, 30 * SEC);
  old();
  setInterval(old, HOUR);
  const write = () => app.writer.look().then(() => app.writer.tick()).catch((e) => log(`notes check failed: ${e.message}`));
  void app.writer.look();
  setInterval(write, MIN);

  const stop = () => {
    app.writer.stop('Vitoz is closing');
    music.stop();
    app.supervisor.shutdown();
    app.ledger.close();
    log('stopped');
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('uncaughtException', (e) => {
    log(`crashed: ${e.stack}`);
    try { app.supervisor?.shutdown(); } catch { /* the recorder also closes itself when we are gone */ }
    process.exit(1);
  });
}

/** Keeps the app itself alive. If it crashes, it comes back within seconds. */
function guard() {
  let wait = 2 * SEC;
  const run = () => {
    const began = Date.now();
    const child = spawn(process.execPath, [import.meta.filename, 'serve'], { windowsHide: true, stdio: 'ignore' });
    const end = () => { child.removeAllListeners('exit'); child.kill(); process.exit(0); };
    process.removeAllListeners('SIGTERM').on('SIGTERM', end);
    process.removeAllListeners('SIGINT').on('SIGINT', end);
    child.on('exit', (code) => {
      if (code === 0 || code === ALREADY_RUNNING) process.exit(0);
      wait = Date.now() - began > 5 * MIN ? 2 * SEC : Math.min(wait * 2, MIN);
      log(`app closed (code ${code}), back in ${wait / SEC} s`);
      setTimeout(run, wait);
    });
  };
  run();
}

async function call(path: string, body: unknown) {
  const { port, key } = loadConfig();
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!r) { console.log('Vitoz Memory is not running.'); process.exit(1); }
  const s: any = await r.json();
  if (path === '/api/settings') return console.log([`phone ${s.phone.on ? s.phone.state : 'off'}`, s.phone.text, s.phone.url].filter(Boolean).join('\n'));
  if (s.lines) return console.log(s.lines.map((l: any) => `${l.ok === null ? '..' : l.ok ? 'ok' : '!!'} ${l.name}: ${l.text}`).join('\n'));
  console.log(s.error ?? [s.state, s.detail, ...(s.warnings ?? [])].filter(Boolean).join('\n'));
}

const [command = 'guard', arg] = process.argv.slice(2);
if (command === 'serve') await serve();
else if (command === 'guard') { if (!await isUp(loadConfig().port)) guard(); }
else if (command === 'init') {
  const c = loadConfig();
  if (arg) { c.recorder = arg; saveConfig(c); }
  console.log(JSON.stringify({ rawDir: c.rawDir, open: `http://vitoz.localhost:${c.port}/?k=${c.key}`, ping: `http://127.0.0.1:${c.port}/ping` }));
}
else if (command === 'mcp') {
  // Read again for each question, so turning it off works at once.
  await talk({ ledger: () => new Ledger(join(homeDir(), 'vitoz.sqlite'), true), on: toolsOn, now: Date.now, log }, process.stdin, process.stdout);
}
else if (command === 'status') await call('/api/status', undefined);
else if (command === 'health') await call('/api/health', undefined);
else if (command === 'pause') await call('/api/pause', { minutes: arg ? Number(arg) : null });
else if (command === 'phone') await call('/api/settings', { phone: arg !== 'off' });
else if (command === 'resume') await call('/api/resume', {});
else if (command === 'import') {
  if (!arg) { console.log('Use: import <folder, zip or json>'); process.exit(1); }
  await call('/api/import', { path: arg });
}
else if (command === 'spotify') await call('/api/spotify/sync', {});
else { console.log('Use: guard, serve, status, health, pause [minutes], resume, phone [off], mcp, import <path>, spotify'); process.exit(1); }
