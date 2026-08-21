import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractImages, parseDeclarations, resolveToEvidence, lintPost } from '../src/lint';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ev-lint-'));
  mkdirSync(join(root, 'evidence'));
  // A captured artifact: PNG plus the manifest that makes it checkable.
  writeFileSync(join(root, 'evidence', 'tests-passing.png'), 'png');
  writeFileSync(join(root, 'evidence', 'tests-passing.json'), '{}');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const post = (body: string): string => {
  const p = join(root, 'post.md');
  writeFileSync(p, body);
  return p;
};

describe('extractImages', () => {
  it('finds markdown images and the dev.to cover_image', () => {
    const refs = extractImages(
      '---\ncover_image: https://x/evidence/tests-passing.png\n---\n\n![a](diagram.png)\n',
    );
    expect(refs).toContain('diagram.png');
    expect(refs).toContain('https://x/evidence/tests-passing.png');
  });
});

describe('resolveToEvidence', () => {
  // The fabricated screenshots were embedded by raw.githubusercontent URL, not
  // by path. If only paths resolved, switching to the URL form would bypass
  // the gate entirely.
  it('resolves a raw URL back to the local evidence path', () => {
    expect(
      resolveToEvidence(
        'https://raw.githubusercontent.com/u/r/master/evidence/tests-passing.png',
        'evidence',
      ),
    ).toBe(join('evidence', 'tests-passing.png'));
  });

  it('resolves a relative path', () => {
    expect(resolveToEvidence('./evidence/tests-passing.png', 'evidence')).toBe(
      join('evidence', 'tests-passing.png'),
    );
  });

  it('returns null for an unrelated image', () => {
    expect(resolveToEvidence('https://images.unsplash.com/photo-1', 'evidence')).toBeNull();
  });
});

describe('lintPost', () => {
  it('passes an evidence image that has a manifest', () => {
    const r = lintPost(post('![t](./evidence/tests-passing.png)'), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('evidence');
  });

  // The core case. This is precisely how the fabrications got published.
  it('FAILS an undeclared image with no manifest', () => {
    const r = lintPost(post('![t](./screenshots/hand-made.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/not declared/);
  });

  it('FAILS an evidence-shaped image whose manifest is missing', () => {
    const r = lintPost(post('![t](./evidence/never-captured.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/no manifest/);
  });

  it('passes an image declared as decoration', () => {
    const r = lintPost(
      post('---\nimages:\n  "hero.jpg": decoration\n---\n\n![h](hero.jpg)'),
      root,
    );
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('decoration');
  });

  it('passes an image declared as explanation', () => {
    const r = lintPost(
      post('---\nimages:\n  "arch.svg": explanation\n---\n\n![a](arch.svg)'),
      root,
    );
    expect(r.ok).toBe(true);
  });

  // An author may not simply assert "evidence" - that is the claim a manifest
  // exists to back, so allowing it as a declaration would reopen the hole.
  it('REJECTS an author declaring something as evidence', () => {
    expect(() =>
      lintPost(post('---\nimages:\n  "fake.png": evidence\n---\n\n![f](fake.png)'), root),
    ).toThrow();
  });

  it('resolves a raw URL to its manifest and passes', () => {
    const r = lintPost(
      post('![t](https://raw.githubusercontent.com/u/r/master/evidence/tests-passing.png)'),
      root,
    );
    expect(r.ok).toBe(true);
  });

  it('reports every image, not just the first failure', () => {
    const r = lintPost(post('![a](one.png)\n![b](two.png)'), root);
    expect(r.findings).toHaveLength(2);
    expect(r.ok).toBe(false);
  });
});

describe('parseDeclarations', () => {
  it('returns empty for a post with no frontmatter', () => {
    expect(parseDeclarations('![a](x.png)')).toEqual({});
  });
});
