import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintPost } from '../src/lint';
import { fetchedPath, resolveToEvidence } from '../src/resolve';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

let root = '';

const captured = (name: string): void => {
  writeFileSync(join(root, 'evidence', `${name}.png`), 'png');
  writeFileSync(join(root, 'evidence', `${name}.json`), validManifest(name));
};

beforeEach(() => {
  root = makeTmp('ev-encoded-');
  mkdirSync(join(root, 'evidence'));
  captured('tests-passing');
  captured('load test');
  captured('café');
});

afterEach(() => removeTmp(root));

const post = (body: string): string => {
  const p = join(root, 'post.md');
  writeFileSync(p, body);
  return p;
};

/**
 * An editor percent-encodes a destination on paste and on drag-and-drop, and a
 * CommonMark renderer emits the encoded spelling for a path written plainly. The
 * manifest was sought under the encoded name and never found, and no declaration
 * could rescue it either: a path under the evidence directory is answered by a
 * manifest or not at all, and that branch is taken first.
 */
describe('a percent-encoded destination is the file it spells', () => {
  it('resolves an encoded space back to the captured artifact', () => {
    expect(resolveToEvidence('evidence/load%20test.png', 'evidence')).toBe('evidence/load test.png');
    expect(lintPost(post('![a](evidence/load%20test.png)\n'), root).ok).toBe(true);
  });

  it('resolves an encoded accented name back to the captured artifact', () => {
    expect(lintPost(post('![a](evidence/caf%C3%A9.png)\n'), root).ok).toBe(true);
  });

  it('resolves an encoded raw URL the same way', () => {
    const url = 'https://raw.githubusercontent.com/u/r/master/evidence/load%20test.png';
    expect(resolveToEvidence(url, 'evidence')).toBe('evidence/load test.png');
  });

  it('strips the query and the fragment before decoding, not after', () => {
    // %23 is a hash inside the filename. Decoded first it would have become the
    // fragment marker and taken the rest of the name off with it.
    expect(fetchedPath('a%23b.png?raw=1#frag')).toBe('a#b.png');
  });

  it('accepts a declaration written under the decoded name', () => {
    const body = '---\nimages:\n  "my shot.png": decoration\n---\n\n![a](art/my%20shot.png)\n';
    expect(lintPost(post(body), root).ok).toBe(true);
  });

  // Whatever an author typed reaches this. A stray percent sign is ordinary in
  // a filename, and throwing on one would refuse a post over a character.
  it('leaves a malformed escape exactly as written', () => {
    expect(fetchedPath('evidence/100%.png')).toBe('evidence/100%.png');
    expect(fetchedPath('evidence/x%zz.png')).toBe('evidence/x%zz.png');
    expect(fetchedPath('evidence/half%C3.png')).toBe('evidence/half%C3.png');
    expect(lintPost(post('![a](evidence/100%.png)\n'), root).problem).toBeUndefined();
  });
});

/**
 * The gate printed two ways to write a path containing spaces. One of them
 * worked; the other landed on the encoding gap above and produced a fresh,
 * unrecoverable failure on the same image - advice that moved the author from a
 * reportable state into an unfixable one. Both are followed here rather than
 * read.
 */
describe('both remedies for a path containing spaces can be carried out', () => {
  const broken = '![a](evidence/load test.png)\n';

  it('reports the unwritable form, naming the two forms that work', () => {
    const r = lintPost(post(broken), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/<path with spaces\.png>\) or with %20/);
  });

  it('passes once the path is written in angle brackets', () => {
    expect(lintPost(post('![a](<evidence/load test.png>)\n'), root).ok).toBe(true);
  });

  it('passes once the spaces are written as %20', () => {
    expect(lintPost(post('![a](evidence/load%20test.png)\n'), root).ok).toBe(true);
  });
});
