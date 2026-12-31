import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from './config.ts';

const SCRIPT = join(import.meta.dirname, '..', 'windows', 'secrets.ps1');

function fileOf(name: string) { return join(homeDir(), `secret-${name}.json`); }

function run(action: 'get' | 'set' | 'delete', name: string, value?: string): string | null {
  if (process.platform !== 'win32') {
    const path = fileOf(name);
    if (action === 'get') return existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (action === 'delete') { try { writeFileSync(path, ''); } catch { /* gone */ } return null; }
    writeFileSync(path, value ?? '', { mode: 0o600 });
    try { chmodSync(path, 0o600); } catch { /* Windows is the real store */ }
    return null;
  }
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Action', action, '-Name', name], {
    windowsHide: true, encoding: 'utf8', input: value ?? '', timeout: 15_000, maxBuffer: 1_000_000,
  });
  if (r.status !== 0) throw new Error('Windows Credential Manager did not answer.');
  return action === 'get' ? (r.stdout || null) : null;
}

/** Tokens stay in Credential Manager. They are never written to the log or to config.json. */
export function readSecret(name: string): string | null {
  try { return run('get', name); } catch { return null; }
}

export function writeSecret(name: string, value: string) {
  run('set', name, value);
}

export function deleteSecret(name: string) {
  try { run('delete', name); } catch { /* already gone */ }
}

export function readJsonSecret<T>(name: string): T | null {
  const raw = readSecret(name);
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

export function writeJsonSecret(name: string, value: unknown) {
  writeSecret(name, JSON.stringify(value));
}
