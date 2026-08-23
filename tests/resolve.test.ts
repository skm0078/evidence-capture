import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintPost } from '../src/lint';
import { resolveToEvidence } from '../src/resolve';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

let root = '';

beforeEach(() => {
  root = makeTmp('ev-resolve-');
  mkdirSync(join(root, 'evidence'));
  writeFileSync(join(root, 'evidence', 'tests-passing.png'), 'png');
  writeFileSync(join(root, 'evidence', 'tests-passing.json'), validManifest('tests-passing'));
});

afterEach(() => removeTmp(root));

const post = (body: string): string => {
  const p = join(root, 'post.md');
  writeFileSync(p, body);
  return p;
};

const RAW = 'https://raw.githubusercontent.com/u/r/master/evidence/tests-passing.png';

/**
 * A query string and a fragment address a response, not a file. Reading them as
 * part of the filename got the verdict wrong in both directions at once.
 */
describe('a destination resolves by its path', () => {
  // The ordinary GitHub raw form. The consumer post is already built on raw
  // URLs, so this is not a hypothetical shape.
  it('resolves genuine evidence carrying a query string', () => {
    expect(resolveToEvidence('evidence/tests-passing.png?raw=1', 'evidence')).toBe(
      'evidence/tests-passing.png',
    );
    expect(lintPost(post('![t](evidence/tests-passing.png?raw=1)'), root).ok).toBe(true);
  });

  it('resolves a raw URL carrying a query string', () => {
    expect(lintPost(post(`![t](${RAW}?raw=1)`), root).ok).toBe(true);
  });

  // A browser strips the fragment and fetches what is in front of it, so this
  // publishes fabricated.png while the gate reported a manifest for it.
  it('FAILS a fabricated image with the evidence directory in its fragment', () => {
    expect(resolveToEvidence('fabricated.png#/evidence/tests-passing.png', 'evidence')).toBeNull();
    const r = lintPost(post('![x](fabricated.png#/evidence/tests-passing.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/not declared/);
  });

  it('FAILS a fabricated image with the evidence directory in its query string', () => {
    const r = lintPost(post('![x](fabricated.png?from=/evidence/tests-passing.png)'), root);
    expect(r.ok).toBe(false);
  });

  it('honours a declaration for an image that carries a query string', () => {
    const body = '---\nimages:\n  "hero.jpg": decoration\n---\n\n![h](hero.jpg?v=2)\n';
    expect(lintPost(post(body), root).ok).toBe(true);
  });
});

/**
 * Every other path in the report is spelled the way the post spells it. The
 * manifest path was joined with the platform separator, so one line of a Windows
 * run came back with a backslash in the middle of it.
 */
describe('paths are printed the way a post writes them', () => {
  it('answers with forward slashes', () => {
    expect(resolveToEvidence(RAW, 'evidence')).toBe('evidence/tests-passing.png');
    expect(resolveToEvidence('./evidence/x.png', 'evidence')).toBe('evidence/x.png');
  });

  it('names the manifest with forward slashes when the capture is missing', () => {
    const r = lintPost(post('![x](evidence/never-captured.png)'), root);
    expect(r.findings[0]?.reason).toContain('evidence/never-captured.json');
    expect(r.findings[0]?.reason).not.toContain(String.fromCharCode(92));
  });

  it('reads a Windows-style path in a post as the same evidence file', () => {
    expect(resolveToEvidence('evidence\\tests-passing.png', 'evidence')).toBe(
      'evidence/tests-passing.png',
    );
  });

  // A static site serves out of a publishing root the URL does not carry, so
  // captures in public/evidence are fetched as /evidence/... . Matching only
  // the configured path meant a correct post failed for an image the tool had
  // captured itself, and neither printed remedy was available.
  it('resolves a served path that drops the publishing root', () => {
    expect(resolveToEvidence('/evidence/tests-passing.png', 'public/evidence')).toBe(
      'public/evidence/tests-passing.png',
    );
    expect(resolveToEvidence('evidence/tests-passing.png', 'public/evidence')).toBe(
      'public/evidence/tests-passing.png',
    );
  });

  // The suffix match is anchored on the whole directory rather than searched
  // for. A search would let an unrelated directory borrow a manifest that
  // describes a different file.
  it('does not let an unrelated directory ending in the same name resolve', () => {
    expect(resolveToEvidence('/vendor/evidence/tests-passing.png', 'public/evidence')).toBeNull();
    expect(resolveToEvidence('/a/b/evidence/tests-passing.png', 'public/evidence')).toBeNull();
    expect(resolveToEvidence('/tests-passing.png', 'public/evidence')).toBeNull();
  });
});
