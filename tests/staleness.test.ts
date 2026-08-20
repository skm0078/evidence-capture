import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { checkStaleness, currentSha } from '../src/staleness';
import type { Manifest } from '../src/types';

// Builds a throwaway git repo per test, so these assert real git behaviour
// rather than a fake that agrees with the implementation by construction.
let dir = '';
const git = (cmd: string) => execSync(`git ${cmd}`, { cwd: dir, stdio: 'pipe' });

const manifestFor = (sha: string, dependsOn: string[] = ['src/**']): Manifest => ({
  name: 'tests-passing',
  command: 'npm test',
  exitCode: 0,
  durationMs: 100,
  capturedAt: '2026-08-21T09:14:22Z',
  gitSha: sha,
  platform: 'linux/x64',
  dependsOn,
  tier: 'cheap',
  verifiedInCI: true,
  toolVersion: '0.1.0',
  rawOutput: 'ok',
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ev-git-'));
  git('init');
  git('config user.email t@t.t');
  git('config user.name t');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 1;');
  writeFileSync(join(dir, 'other.md'), 'unrelated');
  git('add -A');
  git('commit -m first');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('checkStaleness', () => {
  it('reports fresh when nothing has changed', async () => {
    const sha = await currentSha(dir);
    expect((await checkStaleness(dir, manifestFor(sha))).stale).toBe(false);
  });

  it('reports stale when a dependsOn file changed', async () => {
    const sha = await currentSha(dir);
    writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 2;');
    git('add -A');
    git('commit -m second');
    const r = await checkStaleness(dir, manifestFor(sha));
    expect(r.stale).toBe(true);
    expect(r.changedFiles.some((f) => f.includes('a.ts'))).toBe(true);
  });

  // Without this narrowing, every commit anywhere invalidates every capture and
  // the check becomes noise that gets switched off.
  it('stays fresh when a file outside dependsOn changed', async () => {
    const sha = await currentSha(dir);
    writeFileSync(join(dir, 'other.md'), 'changed');
    git('add -A');
    git('commit -m third');
    expect((await checkStaleness(dir, manifestFor(sha))).stale).toBe(false);
  });

  it('treats an unknown recorded sha as stale rather than passing it', async () => {
    const r = await checkStaleness(dir, manifestFor('0000000000000000000000000000000000000000'));
    expect(r.stale).toBe(true);
  });

  it('with no dependsOn, any change at all is stale', async () => {
    const sha = await currentSha(dir);
    writeFileSync(join(dir, 'other.md'), 'changed');
    git('add -A');
    git('commit -m fourth');
    expect((await checkStaleness(dir, manifestFor(sha, []))).stale).toBe(true);
  });
});
