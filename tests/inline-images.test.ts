import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintPost } from '../src/lint';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

let root = '';

beforeEach(() => {
  root = makeTmp('ev-inline-');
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

const refs = (text: string): string[] =>
  scanPost(text, readFrontmatter(text)).refs.map((r) => r.ref);

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const OTHER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * An inline image is bytes, not a file. It can never carry a manifest, so the
 * only verdict left is what the author says it claims - and exempting it
 * instead would have made base64 the one spelling the gate had nothing to say
 * about, which is the failure this whole tool exists to stop.
 *
 * The destination is the image itself, three hundred characters of it, so the
 * ref is rewritten to the media type and a short digest. A remedy nobody can
 * type is a remedy nobody follows.
 */
describe('an inline image is declared, never captured', () => {
  it('fails an undeclared inline image', () => {
    const r = lintPost(post(`![arrow](${PIXEL})\n`), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/no manifest can back/);
  });

  it('offers the declaration remedy rather than telling the author to capture it', () => {
    expect(lintPost(post(`![arrow](${PIXEL})\n`), root).findings[0]?.remedy).toBe('inline');
  });

  it('prints a ref an author can copy into frontmatter', () => {
    const printed = lintPost(post(`![arrow](${PIXEL})\n`), root).findings[0]?.ref ?? '';
    expect(printed).toMatch(/^data:image\/png;sha256-[0-9a-f]{8}$/);
  });

  it('passes once that ref is declared', () => {
    const key = lintPost(post(`![arrow](${PIXEL})\n`), root).findings[0]?.ref ?? '';
    const body = `---\nimages:\n  ${JSON.stringify(key)}: decoration\n---\n\n![arrow](${PIXEL})\n`;
    const r = lintPost(post(body), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('decoration');
  });

  it('reads the same inline image twice as one destination', () => {
    const scan = scanPost(`![a](${PIXEL})\n\n![b](${PIXEL})\n`, readFrontmatter(''));
    expect(scan.refs).toHaveLength(1);
    expect(scan.repeats).toBe(1);
  });

  it('reads two different inline images as two destinations', () => {
    expect(refs(`![a](${PIXEL})\n\n![b](${OTHER})\n`)).toHaveLength(2);
  });

  it('gives different bytes a different digest', () => {
    const [a] = refs(`![a](${PIXEL})\n`);
    const [b] = refs(`![b](${PIXEL.replace('==', 'Ag==')})\n`);
    expect(a).not.toBe(b);
  });

  it('reads an inline image in a tag the same way it reads one in markdown', () => {
    expect(refs(`<img src="${OTHER}" />\n`)).toEqual(refs(`![a](${OTHER})\n`));
    expect(refs(`<img src="${OTHER}" />\n`)[0]).toMatch(/^data:image\/gif;sha256-/);
  });

  /**
   * Base64 is spelled in an alphabet that includes the slash, so a payload can
   * contain the evidence directory as a substring. Resolved as a path it found
   * a real manifest and passed - a fabricated screenshot certified by an
   * artifact it has nothing to do with.
   */
  it('never resolves an inline image into the evidence directory', () => {
    const forged = 'data:image/png;base64,QUJD/evidence/tests-passing.png';
    const r = lintPost(post(`![a](${forged})\n`), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/no manifest can back/);
  });
});
