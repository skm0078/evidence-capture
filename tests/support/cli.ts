import { expect } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmp, removeTmp } from './tmp';

// Drives the built CLI as a real process, because the thing under test is what
// reaches a terminal: the exit code, which stream a line went to, and whether
// anything escaped to Node's own handler. None of that is observable from
// inside the module.
const cli = join(process.cwd(), 'dist', 'cli.js');

export interface Run {
  stdout: string;
  stderr: string;
  code: number;
}

export const run = (args: string[], cwd: string): Run => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status ?? -1 };
};

/**
 * Node prints a source excerpt, an error class name and `at` frames only when
 * nothing handled the throw. Their absence is the whole difference between a
 * rejection and a crash, so every failing case asserts it.
 */
export const expectNoCrash = (r: Run): void => {
  const all = `${r.stdout}${r.stderr}`;
  expect(all).not.toMatch(/^\s+at /m);
  expect(all).not.toMatch(/ZodError|YAMLParseError|GitError|SyntaxError|TypeError/);
  expect(all).not.toContain('node_modules');
  expect(all.trim()).not.toBe('');
};

const created: string[] = [];

export const sandbox = (files: Record<string, string>): string => {
  const dir = makeTmp('ev-cli-');
  created.push(dir);
  for (const [name, body] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return dir;
};

export const cleanSandboxes = (): void => {
  for (const dir of created.splice(0)) removeTmp(dir);
};

export const CONFIG = JSON.stringify({
  outputDir: 'evidence',
  captures: [{ name: 'tests-passing', mode: 'exec', command: 'npm test' }],
});

export const MANIFEST = {
  name: 'tests-passing',
  command: 'npm test',
  exitCode: 0,
  durationMs: 10,
  capturedAt: '2026-08-21T09:14:22Z',
  gitSha: '6e24f60',
  platform: 'win32/x64',
  dependsOn: [],
  tier: 'cheap',
  verifiedInCI: false,
  toolVersion: '0.1.0',
  rawOutput: 'PASS',
};

/** The post fixtures every CLI suite lints against. */
export const labFiles = (): Record<string, string> => ({
  'evidence.config.json': CONFIG,
  'evidence/tests-passing.png': 'png',
  'evidence/tests-passing.json': JSON.stringify(MANIFEST),
  'posts/evidence-value.md': '---\nimages:\n  "d.png": evidence\n---\n\n![d](d.png)\n',
  'posts/broken-yaml.md': '---\nimages:\n  "d.png: explanation\n---\n\n![d](d.png)\n',
  'posts/clean.md':
    '---\nimages:\n  "d.png": explanation\n---\n\n![d](d.png)\n![t](./evidence/tests-passing.png)\n',
  'posts/undeclared.md': '![hand-made](./screenshots/hand-made.png)\n',
});

// 0 clean, 1 the author has something to fix, 2 the gate reached no verdict.
export const NO_VERDICT = 2;
