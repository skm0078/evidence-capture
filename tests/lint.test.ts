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
    const r = lintPost(post('---\nimages:\n  "fake.png": evidence\n---\n\n![f](fake.png)'), root);
    expect(r.ok).toBe(false);
    expect(r.problem).toContain('images["fake.png"]');
    expect(r.problem).toMatch(/got "evidence"/);
  });

  // The value an author reaches for when the image really is a captured run, so
  // the rejection alone teaches nothing. One line has to carry the whole rule:
  // what is assignable, and why this is not.
  it('teaches the rule instead of only refusing the value', () => {
    const r = lintPost(post('---\nimages:\n  "fake.png": evidence\n---\n\n![f](fake.png)'), root);
    expect(r.problem).toMatch(/only explanation or decoration may be declared/);
    expect(r.problem).toMatch(/manifest is what proves an image is evidence/);
    expect(r.problem).toMatch(/needs no declaration/);
  });

  // The bug this all exists for. A publish gate that crashes fails at the exact
  // moment someone is trying to publish, and tells them nothing.
  it('reports a rejected declaration rather than throwing', () => {
    expect(() =>
      lintPost(post('---\nimages:\n  "fake.png": evidence\n---\n\n![f](fake.png)'), root),
    ).not.toThrow();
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

describe('lintPost on a post it cannot read', () => {
  // Every case here used to end the process with a stack trace. A post that
  // cannot be linted is a result like any other, so a batch run survives it.
  const problem = (body: string): string => {
    const r = lintPost(post(body), root);
    expect(r.ok).toBe(false);
    expect(r.findings).toHaveLength(0);
    return r.problem ?? '';
  };

  it('REJECTS a declaration value that is merely wrong', () => {
    expect(problem('---\nimages:\n  "d.png": chart\n---\n\n![d](d.png)')).toBe(
      'images["d.png"]  got "chart", expected "explanation" or "decoration"',
    );
  });

  // YAML is case-sensitive and the enum is not tolerant, so a legal word in the
  // wrong case is a realistic typo that deserves to name both halves.
  it('REJECTS a valid word in the wrong case, and says which case is wanted', () => {
    const p = problem('---\nimages:\n  "h.jpg": Decoration\n---\n\n![h](h.jpg)');
    expect(p).toMatch(/got "Decoration"/);
    expect(p).toMatch(/"explanation" or "decoration"/);
  });

  it('names the images key when the mapping is a list', () => {
    expect(problem('---\nimages:\n  - "d.png"\n---\n\n![d](d.png)')).toBe(
      'images  got array, expected object',
    );
  });

  it('names the images key when the mapping is a bare string', () => {
    expect(problem('---\nimages: "d.png"\n---\n\n![d](d.png)')).toBe(
      'images  got string, expected object',
    );
  });

  // The near-miss of the guard that already returns {} for an absent key.
  it('names the images key when it is present but empty', () => {
    expect(problem('---\nimages:\n---\n\n![d](d.png)')).toBe('images  got null, expected object');
  });

  it('names the image whose value is a nested mapping', () => {
    const p = problem('---\nimages:\n  "d.png":\n    kind: explanation\n---\n\n![d](d.png)');
    expect(p).toBe('images["d.png"]  got object, expected "explanation" or "decoration"');
  });

  it('reports every bad declaration, not just the first', () => {
    const p = problem('---\nimages:\n  "d.png": 3\n  "h.jpg": true\n---\n\n![d](d.png)');
    expect(p).toMatch(/images\["d.png"\] {2}got number/);
    expect(p).toMatch(/images\["h.jpg"\] {2}got boolean/);
  });

  // The line number counts from the start of the post, not from the start of
  // the frontmatter block yaml was handed. Off by one is worse than absent: it
  // sends the author to a line that is not the one with the mistake.
  it('reports an unterminated quote at its line in the post', () => {
    const p = problem('---\nimages:\n  "d.png: explanation\n---\n\n![d](d.png)');
    expect(p).toMatch(/frontmatter is not valid YAML/);
    expect(p).toMatch(/line 3/);
  });

  // An editor configured for tabs turns a valid post into a crash, which makes
  // this far more likely than its obscurity suggests.
  it('reports a tab used for indentation, at its line in the post', () => {
    const p = problem('---\n\timages: x\n---\n\n![d](d.png)');
    expect(p).toMatch(/Tabs are not allowed as indentation/);
    expect(p).toMatch(/line 2/);
  });

  it('reports a duplicate key, which is how a moved image gets re-declared', () => {
    const body = '---\nimages:\n  "d.png": explanation\n  "d.png": decoration\n---\n\n![d](d.png)';
    expect(problem(body)).toMatch(/Map keys must be unique/);
    expect(problem(body)).toMatch(/line 4/);
  });

  it('drops the caret excerpt that follows a yaml message', () => {
    const p = problem('---\nimages:\n  "d.png: explanation\n---\n\n![d](d.png)');
    expect(p).not.toContain('\n');
    expect(p).not.toMatch(/:$/);
  });

  it('reports a missing file as a missing file, not as a missing image', () => {
    const r = lintPost(join(root, 'no-such-post.md'), root);
    expect(r.problem).toBe('file not found');
    expect(r.findings).toHaveLength(0);
  });

  // existsSync passes for a directory, so a guard before the read cannot help.
  it('reports a directory rather than letting the read fail', () => {
    const r = lintPost(join(root, 'evidence'), root);
    expect(r.problem).toBe('is a directory, not a file');
  });
});

describe('parseDeclarations', () => {
  it('returns empty for frontmatter that is not a mapping', () => {
    expect(parseDeclarations('---\njust a string\n---\n')).toEqual({});
  });

  it('returns empty when there is no images key at all', () => {
    expect(parseDeclarations('---\ntitle: hello\n---\n')).toEqual({});
  });

  // Rejection is still the invariant. Only the presentation changed, and this
  // is the seam where the rule is enforced.
  it('REJECTS a bad declaration by throwing, which lintPost turns into a result', () => {
    expect(() => parseDeclarations('---\nimages:\n  "d.png": evidence\n---\n')).toThrow(
      /got "evidence"/,
    );
  });
});
