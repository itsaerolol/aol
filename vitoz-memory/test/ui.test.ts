import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';
import { Ledger } from '../src/ledger.ts';
import { testConfig } from './helpers.ts';

const web = join(import.meta.dirname, '..', 'web');

test('the page keeps Day, You and Settings, with a You grid and range', () => {
  const html = readFileSync(join(web, 'index.html'), 'utf8');
  const css = readFileSync(join(web, 'app.css'), 'utf8');
  const js = readFileSync(join(web, 'app.js'), 'utf8');
  for (const id of ['view-day', 'view-you', 'view-settings', 'you-kpis', 'you-range', 'you-grid', 'tab-you']) {
    assert.match(html, new RegExp(id === 'you-grid' ? 'class="you-grid"' : `id="${id}"`));
  }
  assert.match(html, /data-days="7"/);
  assert.match(html, /data-days="30"/);
  assert.match(css, /--space-4/);
  assert.match(css, /\.you-grid/);
  assert.match(css, /\.ranked/);
  assert.match(css, /\[data-theme=light\]/);
  assert.match(js, /\/api\/about\?days=/);
  assert.match(js, /Top artists/);
  assert.match(js, /When you listen/);
  assert.match(js, /a day on average/);
  assert.match(js, /Daily average over/);
});

test('You range query stays on this PC and defaults to 30 days', async () => {
  const ledger = new Ledger(':memory:');
  const config = testConfig({ key: 'k'.repeat(32), port: 0 });
  const now = Date.now();
  ledger.db.prepare('INSERT INTO plays(start,end,song,artist,app,source,service,ms_played) VALUES(?,?,?,?,?,?,?,?)')
    .run(now - 10 * 86400000, now - 10 * 86400000 + 60_000, 'Old Song', 'Past', 'Spotify', 'session', 'spotify', 60_000);
  ledger.db.prepare('INSERT INTO plays(start,end,song,artist,app,source,service,ms_played) VALUES(?,?,?,?,?,?,?,?)')
    .run(now - 60_000, now, 'New Song', 'Now', 'Spotify', 'session', 'spotify', 60_000);
  const server = createApp({ config, ledger, now: Date.now, spotify: { status: () => ({ clientId: false, connected: false, problem: null, lastSync: null, redirect: '', missing: [] }) } } as any);
  const port = await new Promise<number>((ok) => server.listen(0, '127.0.0.1', () => ok((server.address() as any).port)));
  config.port = port;
  const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { host: `vitoz.localhost:${port}`, cookie: `vitoz=${config.key}` } }).then(async (r) => ({ code: r.status, json: await r.json() }));
  try {
    const month = await get('/api/about');
    const week = await get('/api/about?days=7');
    const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { host: `vitoz.localhost:${port}`, cookie: `vitoz=${config.key}` } });
    assert.equal(month.code, 200);
    assert.equal(month.json.range, 30);
    assert.equal(week.json.range, 7);
    assert.ok(month.json.music.songs.some((s: { name: string }) => s.name.includes('Old Song')));
    assert.ok(!week.json.music.songs.some((s: { name: string }) => s.name.includes('Old Song')));
    assert.ok(week.json.music.songs.some((s: { name: string }) => s.name.includes('New Song')));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /you-grid/);
  } finally {
    server.close();
    ledger.close();
  }
});
