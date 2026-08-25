import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintPost } from '../src/lint';
import { resolveToEvidence } from '../src/resolve';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

let root = '';

beforeEach(() => {
  root = makeTmp('ev-lint-');
  mkdirSync(join(root, 'evidence'));
  // A captured artifact: PNG plus the manifest that makes it checkable.
  writeFileSync(join(root, 'evidence', 'tests-passing.png'), 'png');
  writeFileSync(join(root, 'evidence', 'tests-passing.json'), validManifest('tests-passing'));
});

afterEach(() => removeTmp(root));

const post = (body: string): string => {
  const p = join(root, 'post.md');
  writeFileSync(p, body);
  return p;
};

/**
 * The reproduction that started this: a post with one markdown image and one
 * HTML image reported exactly one image, and the fabricated one in the `<img>`
 * tag went out unremarked.
 */
describe('lintPost sees every embed form', () => {
  it('reports both a markdown image and an img tag', () => {
    const r = lintPost(post('![a](made-up.png)\n\n<img src="evidence/fabricated.png">\n'), root);
    expect(r.findings).toHaveLength(2);
    expect(r.findings.map((f) => f.ref)).toEqual(['made-up.png', 'evidence/fabricated.png']);
    expect(r.ok).toBe(false);
  });

  it('reports a reference-style image', () => {
    const r = lintPost(post('![a][one]\n\n[one]: fabricated.png\n'), root);
    expect(r.findings).toHaveLength(1);
    expect(r.ok).toBe(false);
  });
});

/**
 * Declaration keys are filenames an author typed. Looked up on a plain object
 * they reached Object.prototype, so an image named `toString` resolved to an
 * inherited function - truthy, therefore a pass - and the finding it produced
 * carried a `kind` that JSON.stringify then dropped on the floor.
 */
describe('inherited property names are not declarations', () => {
  for (const name of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty']) {
    it(`FAILS an image named ${name}`, () => {
      const r = lintPost(post(`![x](img/${name})`), root);
      expect(r.ok).toBe(false);
      expect(r.findings[0]?.reason).toMatch(/not declared/);
    });
  }

  it('keeps kind a kind, so it survives being serialised', () => {
    const r = lintPost(post('![x](img/toString)'), root);
    const roundTripped: unknown = JSON.parse(JSON.stringify(r.findings[0]));
    expect(roundTripped).toMatchObject({ kind: 'undeclared', ok: false });
  });

  it('still honours a real declaration that happens to be named that', () => {
    const r = lintPost(post('---\nimages:\n  "toString.png": decoration\n---\n\n![x](toString.png)'), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('decoration');
  });
});

/**
 * The gate used to decide "this is evidence" from the presence of a sibling
 * filename, so `touch evidence/anything.json` passed with no captured run and
 * no image on disk behind it. That falsifies the one claim the tool makes.
 */
describe('an evidence claim is checked, not counted', () => {
  it('FAILS an empty file standing in for a manifest', () => {
    writeFileSync(join(root, 'evidence', 'empty.json'), '');
    writeFileSync(join(root, 'evidence', 'empty.png'), 'png');
    const r = lintPost(post('![x](./evidence/empty.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/not a valid manifest/);
  });

  it('FAILS a manifest that is JSON but not a manifest', () => {
    writeFileSync(join(root, 'evidence', 'junk.json'), '{"name":"x"}');
    writeFileSync(join(root, 'evidence', 'junk.png'), 'png');
    const r = lintPost(post('![x](./evidence/junk.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/not a valid manifest/);
  });

  it('FAILS a directory standing in for a manifest', () => {
    mkdirSync(join(root, 'evidence', 'dir.json'));
    writeFileSync(join(root, 'evidence', 'dir.png'), 'png');
    const r = lintPost(post('![x](./evidence/dir.png)'), root);
    expect(r.ok).toBe(false);
  });

  // A manifest with no image beside it describes a capture nobody can look at.
  it('FAILS a valid manifest whose image is not on disk', () => {
    writeFileSync(join(root, 'evidence', 'ghost.json'), validManifest('ghost'));
    const r = lintPost(post('![x](./evidence/ghost.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/does not/);
  });

  it('passes when the manifest validates and the image is there', () => {
    const r = lintPost(post('![x](./evidence/tests-passing.png)'), root);
    expect(r.ok).toBe(true);
  });
});

/**
 * A pass is a statement about what was examined. Reaching the census requires a
 * successful decode and a completed scan, which is what stops "nothing was
 * found" from meaning "nothing was read".
 */
describe('the census', () => {
  it('passes a post with no images, and says that is what it found', () => {
    const r = lintPost(post('# Prose only\n\nNothing to embed.\n'), root);
    expect(r.ok).toBe(true);
    expect(r.census?.total).toBe(0);
    expect(r.census?.lineCount).toBe(3);
    expect(r.census?.frontmatter).toBe(false);
  });

  it('accounts for every ref in exactly one bucket', () => {
    const body =
      '---\nimages:\n  "hero.jpg": decoration\n---\n\n![t](./evidence/tests-passing.png)\n![h](hero.jpg)\n![n](nope.png)\n';
    const c = lintPost(post(body), root).census;
    expect(c).toMatchObject({ total: 3, withManifest: 1, declared: 1, failing: 1 });
    expect(c?.frontmatter).toBe(true);
  });

  it('reports what it skipped inside code, so a skip is never silent', () => {
    const c = lintPost(post('```md\n![a](x.png)\n```\n'), root).census;
    expect(c).toMatchObject({ total: 0, fenceCount: 1, ignoredInCode: 1 });
  });

  it('has no census for a post it refused, so a refusal cannot read as a pass', () => {
    const r = lintPost(post('```\nunclosed fence\n'), root);
    expect(r.ok).toBe(false);
    expect(r.census).toBeUndefined();
    expect(r.problem).toMatch(/never closed/);
  });
});

/**
 * Written as `./evidence` or `evidence/`, the configured directory matched
 * nothing - so every genuinely captured image fell through to the declaration
 * branch and the tool advised relabelling verified evidence as decoration.
 */
describe('the configured directory is normalised', () => {
  for (const dir of ['evidence', './evidence', 'evidence/']) {
    it(`recognises captured evidence when outputDir is ${JSON.stringify(dir)}`, () => {
      expect(resolveToEvidence('evidence/tests-passing.png', dir)).toBe(
        'evidence/tests-passing.png',
      );
      expect(lintPost(post('![t](evidence/tests-passing.png)'), root, dir).ok).toBe(true);
    });
  }
});

/**
 * A failure carries the remedy that would fix it. Telling an author to declare
 * an image that lives under the evidence directory is advice they cannot act on.
 */
describe('remedies', () => {
  it('asks for a declaration for an ordinary undeclared image', () => {
    const r = lintPost(post('![a](screenshots/hand-made.png)'), root);
    expect(r.findings[0]?.remedy).toBe('declare');
  });

  it('asks for a capture for an evidence-shaped image with no manifest', () => {
    const r = lintPost(post('![a](evidence/never-captured.png)'), root);
    expect(r.findings[0]?.remedy).toBe('capture');
  });

  it('asks for a fix when the embed itself cannot be read', () => {
    const r = lintPost(post('<img src={hero} />'), root);
    expect(r.findings[0]?.remedy).toBe('fix');
  });
});

/**
 * Silence is not a pass, and this is the shape that produced one. A sentence
 * naming the comment opener paired with a genuine draft note further down the
 * post, and the undeclared screenshot between them was blanked - so the census
 * said no images and the gate exited 0 on a post that publishes one.
 */
describe('a comment marker in prose cannot blank an embed below it', () => {
  const body = [
    'A comment opens with <!-- and closes with the matching marker.',
    '',
    '![shot](hand-made.png)',
    '',
    '<!-- draft note: tighten this -->',
    '',
  ].join('\n');

  it('FAILS the post rather than reporting no images', () => {
    const r = lintPost(post(body), root);
    expect(r.ok).toBe(false);
    expect(r.census?.total).toBe(1);
    expect(r.findings.map((f) => f.ref)).toEqual(['hand-made.png']);
  });
});

