import { describe, it, expect } from 'vitest';
import { declarationsFrom, type ImageKind } from '../src/read/declarations';
import { readFrontmatter } from '../src/read/frontmatter';

/**
 * Read through the frontmatter reader, the way `lint` reaches them. These used
 * to go through a wrapper exported from `lint` for no other reason than that
 * this file imported it from there.
 */
const parseDeclarations = (markdown: string): Map<string, ImageKind> =>
  declarationsFrom(readFrontmatter(markdown).doc);

describe('parseDeclarations', () => {
  it('returns empty for a post with no frontmatter', () => {
    expect(parseDeclarations('![a](x.png)')).toEqual(new Map());
  });

  it('returns empty for frontmatter that is not a mapping', () => {
    expect(parseDeclarations('---\njust a string\n---\n')).toEqual(new Map());
  });

  it('returns empty when there is no images key at all', () => {
    expect(parseDeclarations('---\ntitle: hello\n---\n')).toEqual(new Map());
  });

  // Rejection is still the invariant. Only the presentation changed, and this
  // is the seam where the rule is enforced.
  it('REJECTS a bad declaration by throwing, which lintPost turns into a result', () => {
    expect(() => parseDeclarations('---\nimages:\n  "d.png": evidence\n---\n')).toThrow(
      /got "evidence"/,
    );
  });
});
