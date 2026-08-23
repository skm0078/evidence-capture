import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONFIG,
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

/**
 * Three codes, on the axis of who fixes it. With one non-zero code a CI job
 * cannot tell "this post contains an image nobody captured" from "the gate did
 * not run here" without scraping stderr, and those need opposite responses.
 */
describe('exit codes distinguish a verdict from no verdict', () => {
  it('exits 0 when the post is clean', () => {
    expect(run(['lint', 'posts/clean.md'], lab).code).toBe(0);
  });

  it('exits 1 when the post has something the author must fix', () => {
    expect(run(['lint', 'posts/undeclared.md'], lab).code).toBe(1);
  });

  it('exits 2 when it could not reach a verdict at all', () => {
    const dir = sandbox({ 'post.md': 'x' });
    expect(run(['lint', 'post.md'], dir).code).toBe(NO_VERDICT);
  });
});

/**
 * A pass has to say what it examined. "No images because the bytes were
 * mojibake" and "no images because there are none" used to print the same
 * single line.
 */
describe('lint states what it read', () => {
  it('prints the encoding, the size and where every ref went', () => {
    const r = run(['lint', 'posts/clean.md'], lab);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/utf-8, \d+ lines, frontmatter present/);
    expect(r.stdout).toContain('2 images: 1 with manifest, 1 declared, 0 failing');
    expect(r.stdout).toMatch(/\d+ code fences, \d+ image refs inside code ignored/);
  });

  it('says out loud that a post with no images has none', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': '# Prose\n\nNothing.\n' });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('no images to check');
  });
});

/**
 * Each of these used to exit 0 with a single filename line - a green gate on a
 * post the tool had not actually examined.
 */
describe('the silent passes are closed end to end', () => {
  it('refuses a post saved as UTF-16 rather than reporting it clean', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG });
    const body = '---\nimages:\n  "a.png": decoration\n---\n\n![b](hand-made.png)\n';
    writeFileSync(join(dir, 'utf16.md'), Buffer.from(body, 'utf16le'));
    const r = run(['lint', 'utf16.md'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/not readable as text/);
  });

  it('FAILS a fabricated screenshot embedded with an img tag', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': '<img src="evidence/fake.png">\n' });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('1 image: 0 with manifest, 0 declared, 1 failing');
  });

  it('FAILS an evidence path whose manifest is an empty file', () => {
    const dir = sandbox({
      'evidence.config.json': CONFIG,
      'evidence/forged.json': '',
      'p.md': '![x](evidence/forged.png)\n',
    });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/not a valid manifest/);
  });

  // The post about this tool discusses image syntax inside fences, and a gate
  // that fails it is asking for an image that is not there to be removed.
  it('passes a post that only shows image syntax inside a fence', () => {
    const body = '# How to embed\n\n```md\n![a](evidence/example.png)\n```\n';
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': body });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('1 image ref inside code ignored');
  });
});

describe('the advice matches the failure', () => {
  it('tells the author to capture, not to declare, for an evidence path', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': '![x](evidence/uncaptured.png)\n' });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/needs a captured manifest/);
    expect(r.stdout).not.toMatch(/"hero.jpg": decoration/);
  });
});

/**
 * A ref carrying terminal escapes used to reach stdout verbatim and erase the
 * gate's own FAIL lines from the log above it.
 */
describe('nothing untrusted reaches a stream unescaped', () => {
  it('escapes control characters in a name it prints back', () => {
    const esc = String.fromCharCode(27);
    const config = JSON.stringify({
      outputDir: 'evidence',
      captures: [{ name: `t${esc}[2K${esc}[1A`, mode: 'exec', command: 'npm test' }],
    });
    const dir = sandbox({ 'evidence.config.json': config, 'evidence/other.json': '{}' });
    const r = run(['verify'], dir);
    expect(`${r.stdout}${r.stderr}`).not.toContain(esc);
    expect(r.stderr).toContain(`${String.fromCharCode(92)}x1b`);
  });
});

describe('init never destroys a config', () => {
  it('refuses to write over one that is already there', () => {
    const pkg = '{"scripts":{"test":"vitest"}}';
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'package.json': pkg });
    const r = run(['init'], dir);
    expectNoCrash(r);
    expect(r.code).toBe(NO_VERDICT);
    expect(r.stderr).toMatch(/already here/);
  });
});

/**
 * Every failure has to carry advice an author can act on, and the summary above
 * it has to describe the failures it is summarising.
 */
describe('the summary and the advice match the findings', () => {
  const UNREADABLE = '<img src={hero} />\n';

  it('offers a remedy for an embed it could not read, instead of nothing', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': UNREADABLE });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/rewrite it so it can be read, or declare what it claims/);
  });

  // Capturing and declaring are both beside the point for an embed the tool
  // could not read, and neither is what the finding said.
  it('does not call an unreadable embed uncaptured and undeclared', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': UNREADABLE });
    const r = run(['lint', 'p.md'], dir);
    expect(r.stdout).toMatch(/1 image this tool could not read\./);
    expect(r.stdout).not.toMatch(/neither captured nor declared/);
  });

  it('counts the two kinds separately when a post has both', () => {
    const body = `![a](hand-made.png)\n\n${UNREADABLE}`;
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': body });
    const r = run(['lint', 'p.md'], dir);
    expect(r.stdout).toMatch(
      /1 image neither captured nor declared, 1 image this tool could not read\./,
    );
  });
});

/**
 * A dependency that writes straight to stderr lands in the middle of a verdict,
 * past the escaping and the line cap that make the output readable at all.
 */
describe('a library warning is contained', () => {
  const TAGGED = '---\n!!unknown-tag x\n---\n\n# Post\n\nNothing to embed.\n';

  it('routes the warning through this tool, not through Node', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': TAGGED });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(0);
    expect(r.stderr).toMatch(/^warning: /m);
    expect(r.stderr).not.toMatch(/trace-warnings/);
    expect(r.stderr).not.toMatch(/^\(node:\d+\)/m);
  });

  it('still reaches a verdict, and prints the census for it', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': TAGGED });
    const r = run(['lint', 'p.md'], dir);
    expect(r.stdout).toContain('no images to check');
  });
});
