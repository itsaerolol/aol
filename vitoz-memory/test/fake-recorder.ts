// Stands in for the real recorder: same flags, same health page, same tables. FAKE_MODE makes it misbehave.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RawDb } from './helpers.ts';

const args = process.argv.slice(2);
const flag = (n: string) => args[args.indexOf(n) + 1];
const dir = flag('--data-dir');
const parent = Number(flag('--auto-destruct-pid'));
const modeFile = join(dir, 'mode');
const mode = () => (existsSync(modeFile) ? readFileSync(modeFile, 'utf8').trim() : 'ok');
if (args[0] !== 'record') process.exit(2);
if (mode() === 'crash') process.exit(1);

const raw = new RawDb(dir);
writeFileSync(join(dir, 'args.json'), JSON.stringify(args));
let last = 0;
const shot = () => {
  if (mode() !== 'ok') return;
  last = Date.now();
  // The real one nests data inside data.
  const day = join(dir, 'data', 'data', new Date().toISOString().slice(0, 10));
  const picture = join(day, `${last}_m1.jpg`);
  mkdirSync(day, { recursive: true });
  writeFileSync(picture, 'x');
  raw.frame(last, 'Code.exe', 'main.ts - my-app - Visual Studio Code', null, 'click', 1, null, picture);
};
shot();
setInterval(shot, 200);
setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 300);

let retention: any = { enabled: false, retention_days: 14, mode: 'media' };
createServer(async (req, res) => {
  const say = (code: number, x: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
  if (req.url === '/health') {
    if (mode() === 'hang') return;
    return say(200, {
      frame_status: mode() === 'stale' ? 'stale' : 'ok', audio_status: 'ok',
      last_frame_timestamp: last ? new Date(last).toISOString() : null,
    });
  }
  if (req.headers.authorization !== `Bearer ${process.env.SCREENPIPE_API_KEY}`) return say(403, { error: 'unauthorized' });
  if (req.url === '/retention/configure') {
    let text = '';
    for await (const c of req) text += c;
    retention = JSON.parse(text);
  }
  say(200, retention);
}).listen(Number(flag('--port')), '127.0.0.1');
