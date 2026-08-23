import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  CONFIG,
  MANIFEST,
  NO_VERDICT,
  cleanSandboxes,
  expectNoCrash,
  labFiles,
  run,
  sandbox,
} from './support/cli';

let lab = '';
beforeAll(() => {
  lab = sandbox(labFiles());
});
afterAll(cleanSandboxes);

describe('lint refuses bad input without crashing', () => {
  // The reported bug, end to end. This is the single most likely mistake a
  // user makes, on the command that gates publishing.
  it('teaches the rule when an author declares an image as evidence', () => {
    const r = run(['lint', 'posts/evidence-value.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('images["d.png"]');
    expect(r.stdout).toMatch(/got "evidence"/);
    expect(r.stdout).toMatch(/only explanation or decoration may be declared/);
    expect(r.stdout).toMatch(/manifest is what proves an image is evidence/);
    expect(r.stdout).toMatch(/needs no declaration/);
  });

  it('reports broken frontmatter with the line it is on', () => {
    const r = run(['lint', 'posts/broken-yaml.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/frontmatter is not valid YAML/);
    expect(r.stdout).toMatch(/line 3/);
  });

  it('reports a directory instead of failing on the read', () => {
    const r = run(['lint', 'posts'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/is a directory, not a file/);
  });

  // A missing file is not a missing image, and telling an author to declare an
  // image inside a file that does not exist is advice they cannot act on.
  it('reports a missing post without asking for a frontmatter declaration', () => {
    const r = run(['lint', 'posts/nope.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/file not found/);
    expect(r.stdout).toMatch(/1 post\(s\) could not be linted/);
    expect(r.stdout).not.toMatch(/neither captured nor declared/);
  });

  // One bad post used to abort the run, hiding the verdict on every post after
  // it. In CI that turns a single typo into a report about nothing.
  it('lints every other post in the batch', () => {
    const r = run(['lint', 'posts/evidence-value.md', 'posts/clean.md'], lab);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/got "evidence"/);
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
    expect(r.stdout).toMatch(/1 image neither captured nor declared\./);
    expect(r.stdout).toMatch(/"diagram.png": explanation {3}# a diagram, not a real run/);
  });
});

describe('the config loader no longer takes three commands down with it', () => {
  // loadConfig is reached by capture, verify and lint alike, so one unguarded
  // read produced the same crash on all three.
  for (const cmd of ['lint post.md', 'capture', 'verify', 'verify --ci-only']) {
    it(`tells ${cmd} to run init when there is no config`, () => {
      const dir = sandbox({ 'post.md': '![d](d.png)\n' });
      const r = run(cmd.split(' '), dir);
      expectNoCrash(r);
      expect(r.code).toBe(NO_VERDICT);
      expect(r.stderr).toMatch(/No evidence.config.json in .+\. Run: evidence init/);
    });
  }

  it('reports malformed config JSON with the offending token', () => {
    const dir = sandbox({ 'evidence.config.json': '{ "captures": [ }', 'post.md': 'x' });
    const r = run(['lint', 'post.md'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toMatch(/evidence.config.json is not valid JSON - Unexpected token/);
  });

  // The README advertises this rejection as the security model. A reader who
  // tries it should see the point being made, not a stack trace.
  it('names the unknown key the strict schema exists to reject', () => {
    const evil = JSON.stringify({
      captures: [{ name: 't', mode: 'exec', command: 'npm test', content: '<html>fake</html>' }],
    });
    const dir = sandbox({ 'evidence.config.json': evil, 'post.md': 'x' });
    const r = run(['lint', 'post.md'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toMatch(/captures\[0\] {2}unknown key "content"/);
  });
});

describe('verify and capture refuse bad state legibly', () => {
  // Provenance is the subject of this tool, so a doctored manifest is a finding
  // to report, not an exception to raise.
  it('names the fabricated key in a doctored manifest', () => {
    const doctored = JSON.stringify({ ...MANIFEST, fabricated: true });
    const dir = sandbox({
      'evidence.config.json': CONFIG,
      'evidence/tests-passing.png': 'png',
      'evidence/tests-passing.json': doctored,
    });
    const r = run(['verify'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/unknown key "fabricated"/);
  });

  it('refuses to capture outside a git repository', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG });
    const r = run(['capture'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toMatch(/No git commit to record this capture against/);
    expect(r.stderr).toMatch(/not a git repository/);
  });

  it('reports a malformed package.json during init', () => {
    const dir = sandbox({ 'package.json': '{ "name": "x", "scripts": { ' });
    const r = run(['init'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toMatch(/package.json is not valid JSON/);
  });
});

describe('usage', () => {
  it('keeps its exit code and wording for an unknown command', () => {
    const r = run(['frobnicate'], lab);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toBe('usage: evidence <init|capture|verify [--ci-only]|lint <post.md...>>\n');
  });

  it('keeps its exit code and wording for lint with no paths', () => {
    const r = run(['lint'], lab);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toBe('usage: evidence lint <post.md> [more.md ...]\n');
  });
});
