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

/**
 * An author copies the frontmatter block this tool prints as a remedy, deletes
 * the two example entries, and is left with `images:` and nothing under it. YAML
 * reads that as null, the schema wanted an object, and the whole post was
 * refused over a block that declares nothing - the same thing the post said
 * before the key existed. `images: {}` passed and a bare `cover_image:` was
 * tolerated elsewhere, so this one key refused a shape the tool had taught.
 */
describe('an images key with nothing under it declares nothing', () => {
  it('reads a bare images key as no declarations', () => {
    expect(parseDeclarations('---\ntitle: hello\nimages:\n---\n')).toEqual(new Map());
  });

  it('reads an images key holding only a comment the same way', () => {
    expect(parseDeclarations('---\nimages:\n  # nothing to declare yet\n---\n')).toEqual(new Map());
  });

  it('still agrees with the empty mapping that always passed', () => {
    expect(parseDeclarations('---\nimages:\n---\n')).toEqual(
      parseDeclarations('---\nimages: {}\n---\n'),
    );
  });

  it('still keeps the declarations when there are some', () => {
    const parsed = parseDeclarations('---\nimages:\n  "d.png": decoration\n---\n');
    expect(parsed.get('d.png')).toBe('decoration');
  });
});

/**
 * A refusal that only diagnoses is a refusal the author has to guess their way
 * out of. Every other one in this tool names a fix; this one said "got null,
 * expected object" and stopped there.
 */
describe('a rejected images key names the fix', () => {
  const messageFor = (yaml: string): string => {
    try {
      parseDeclarations(yaml);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    return '';
  };

  it('shows the shape it wanted when the key holds a scalar', () => {
    const message = messageFor('---\nimages: nonsense\n---\n');
    expect(message).toContain('got string');
    expect(message).toContain('"path.png: decoration"');
    expect(message).toContain('remove the images key');
  });

  it('shows the same fix when the key holds a list', () => {
    expect(messageFor('---\nimages:\n  - a.png\n---\n')).toContain('remove the images key');
  });

  it('leaves the evidence rule alone, which already named its own fix', () => {
    expect(messageFor('---\nimages:\n  "d.png": evidence\n---\n')).toContain('got "evidence"');
  });
});
