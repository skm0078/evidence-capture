import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync, spawnSync } from 'node:child_process';

// Drives the built CLI as a real process, because the thing under test is what
// reaches a terminal: the exit code, which stream a line went to, and whether
// anything escaped to Node's own handler. None of that is observable from
// inside the module.
const repoRoot = process.cwd();
const cli = join(repoRoot, 'dist', 'cli.js');

interface Run {
  stdout: string;
  stderr: string;
  code: number;
}

const run = (args: string[], cwd: string): Run => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status ?? -1 };
};

/**
 * Node prints a source excerpt, an error class name and `at` frames only when
 * nothing handled the throw. Their absence is the whole difference between a
 * rejection and a crash, so every failing case asserts it.
 */
const expectNoCrash = (r: Run): void => {
  const all = `${r.stdout}${r.stderr}`;
  expect(all).not.toMatch(/^\s+at /m);
  expect(all).not.toMatch(/ZodError|YAMLParseError|GitError|SyntaxError|TypeError/);
  expect(all).not.toContain('node_modules');
  expect(all.trim()).not.toBe('');
};

const sandbox = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ev-cli-'));
  for (const [name, body] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return dir;
};

const CONFIG = JSON.stringify({
  outputDir: 'evidence',
  captures: [{ name: 'tests-passing', mode: 'exec', command: 'npm test' }],
});

const MANIFEST = {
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

let lab = '';
const sandboxes: string[] = [];
const keep = (dir: string): string => {
  sandboxes.push(dir);
  return dir;
};

beforeAll(() => {
  execSync('npm run build', { cwd: repoRoot, stdio: 'ignore' });
  lab = keep(
    sandbox({
      'evidence.config.json': CONFIG,
      'evidence/tests-passing.png': 'png',
      'evidence/tests-passing.json': JSON.stringify(MANIFEST),
      'posts/evidence-value.md': '---\nimages:\n  "d.png": evidence\n---\n\n![d](d.png)\n',
      'posts/broken-yaml.md': '---\nimages:\n  "d.png: explanation\n---\n\n![d](d.png)\n',
      'posts/clean.md':
        '---\nimages:\n  "d.png": explanation\n---\n\n![d](d.png)\n![t](./evidence/tests-passing.png)\n',
      'posts/undeclared.md': '![hand-made](./screenshots/hand-made.png)\n',
    }),
  );
}, 120_000);

afterAll(() => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true });
});

describe('lint refuses bad input without crashing', () => {
  // The reported bug, end to end. This is the single most likely mistake a
  // user makes, on the command that gates publishing.
  it('teaches the rule when an author declares an image as evidence', () => {
    const r = run(['lint', 'posts/evidence-value.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('images["d.png"]');
    expect(r.stderr).toMatch(/got "evidence"/);
    expect(r.stderr).toMatch(/only explanation or decoration may be declared/);
    expect(r.stderr).toMatch(/manifest is what proves an image is evidence/);
    expect(r.stderr).toMatch(/needs no declaration/);
  });

  it('reports broken frontmatter with the line it is on', () => {
    const r = run(['lint', 'posts/broken-yaml.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/frontmatter is not valid YAML/);
    expect(r.stderr).toMatch(/line 3/);
  });

  it('reports a directory instead of failing on the read', () => {
    const r = run(['lint', 'posts'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/is a directory, not a file/);
  });

  // A missing file is not a missing image, and telling an author to declare an
  // image inside a file that does not exist is advice they cannot act on.
  it('reports a missing post without asking for a frontmatter declaration', () => {
    const r = run(['lint', 'posts/nope.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/file not found/);
    expect(r.stderr).toMatch(/1 post\(s\) could not be linted/);
    expect(r.stderr).not.toMatch(/image\(s\) neither captured nor declared/);
  });

  // One bad post used to abort the run, hiding the verdict on every post after
  // it. In CI that turns a single typo into a report about nothing.
  it('lints every other post in the batch', () => {
    const r = run(['lint', 'posts/evidence-value.md', 'posts/clean.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/got "evidence"/);
    expect(r.stdout).toContain('posts/clean.md');
    expect(r.stdout).toMatch(/ok {3}d\.png/);
    expect(r.stdout).toMatch(/manifest present/);
  });
});

describe('lint still behaves as it did for input it can read', () => {
  it('passes a clean post with exit 0', () => {
    const r = run(['lint', 'posts/clean.md'], lab);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(/declared explanation/);
  });

  // The gate itself. A real lint failure keeps its wording and its exit code.
  it('FAILS an undeclared image with the frontmatter remedy intact', () => {
    const r = run(['lint', 'posts/undeclared.md'], lab);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/FAIL \.\/screenshots\/hand-made\.png/);
    expect(r.stderr).toMatch(/1 image\(s\) neither captured nor declared/);
    expect(r.stderr).toMatch(/"diagram.png": explanation {3}# a diagram, not a real run/);
  });
});

describe('the config loader no longer takes three commands down with it', () => {
  // loadConfig is reached by capture, verify and lint alike, so one unguarded
  // read produced the same crash on all three.
  for (const cmd of ['lint post.md', 'capture', 'verify', 'verify --ci-only']) {
    it(`tells ${cmd} to run init when there is no config`, () => {
      const dir = keep(sandbox({ 'post.md': '![d](d.png)\n' }));
      const r = run(cmd.split(' '), dir);
      expectNoCrash(r);
      expect(r.code).toBe(1);
      expect(r.stderr).toMatch(/No evidence.config.json in .+\. Run: evidence init/);
    });
  }

  it('reports malformed config JSON with the offending token', () => {
    const dir = keep(sandbox({ 'evidence.config.json': '{ "captures": [ }', 'post.md': 'x' }));
    const r = run(['lint', 'post.md'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/evidence.config.json is not valid JSON - Unexpected token/);
  });

  // The README advertises this rejection as the security model. A reader who
  // tries it should see the point being made, not a stack trace.
  it('names the unknown key the strict schema exists to reject', () => {
    const evil = JSON.stringify({
      captures: [{ name: 't', mode: 'exec', command: 'npm test', content: '<html>fake</html>' }],
    });
    const dir = keep(sandbox({ 'evidence.config.json': evil, 'post.md': 'x' }));
    const r = run(['lint', 'post.md'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/captures\[0\] {2}unknown key "content"/);
  });
});

describe('verify and capture refuse bad state legibly', () => {
  // Provenance is the subject of this tool, so a doctored manifest is a finding
  // to report, not an exception to raise.
  it('names the fabricated key in a doctored manifest', () => {
    const doctored = JSON.stringify({ ...MANIFEST, fabricated: true });
    const dir = keep(
      sandbox({
        'evidence.config.json': CONFIG,
        'evidence/tests-passing.png': 'png',
        'evidence/tests-passing.json': doctored,
      }),
    );
    const r = run(['verify'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/unknown key "fabricated"/);
  });

  it('refuses to capture outside a git repository', () => {
    const dir = keep(sandbox({ 'evidence.config.json': CONFIG }));
    const r = run(['capture'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/No git commit to record this capture against/);
    expect(r.stderr).toMatch(/not a git repository/);
  });

  it('reports a malformed package.json during init', () => {
    const dir = keep(sandbox({ 'package.json': '{ "name": "x", "scripts": { ' }));
    const r = run(['init'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/package.json is not valid JSON/);
  });
});

describe('usage', () => {
  it('keeps its exit code and wording for an unknown command', () => {
    const r = run(['frobnicate'], lab);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe('usage: evidence <init|capture|verify [--ci-only]|lint <post.md...>>\n');
  });

  it('keeps its exit code and wording for lint with no paths', () => {
    const r = run(['lint'], lab);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe('usage: evidence lint <post.md> [more.md ...]\n');
  });
});
