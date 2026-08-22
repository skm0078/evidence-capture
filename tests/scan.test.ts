import { describe, it, expect } from 'vitest';
import { UserError } from '../src/errors';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';

const scan = (text: string): ReturnType<typeof scanPost> => scanPost(text, readFrontmatter(text));
const refs = (text: string): string[] => scan(text).refs.map((r) => r.ref);
const problems = (text: string): string[] =>
  scan(text).refs.flatMap((r) => (r.problem === undefined ? [] : [r.problem]));

describe('markdown images', () => {
  it('finds an inline image', () => {
    expect(refs('![a](diagram.png)')).toEqual(['diagram.png']);
  });

  it('finds the dev.to cover_image from parsed frontmatter', () => {
    const text = '---\ncover_image: https://x/evidence/t.png\n---\n\n![a](d.png)\n';
    expect(refs(text)).toEqual(['https://x/evidence/t.png', 'd.png']);
  });

  // Only the frontmatter is deduped against the body, exactly as before: a
  // cover image repeated in the post is one image, not two findings.
  it('reports a repeated ref once', () => {
    expect(refs('![a](x.png)\n\n![b](x.png)')).toEqual(['x.png']);
  });

  it('records the line each ref is on', () => {
    expect(scan('one\ntwo\n![a](x.png)').refs[0]?.line).toBe(3);
  });
});

// The default screenshot filename on both Windows and macOS contains spaces,
// so this is the normal case rather than an edge case.
describe('destinations with spaces', () => {
  it('reads the CommonMark angle-bracket form whole', () => {
    expect(refs('![a](<Screen Shot 2026.png>)')).toEqual(['Screen Shot 2026.png']);
  });

  it('does not invent a truncated destination for the bare form', () => {
    expect(refs('![a](Screen Shot 2026.png)')).not.toContain('Screen');
  });

  it('reports the bare form as written, with the two spellings that work', () => {
    expect(refs('![a](Screen Shot 2026.png)')).toEqual(['Screen Shot 2026.png']);
    expect(problems('![a](Screen Shot 2026.png)')[0]).toMatch(/could not be read/);
  });

  it('keeps a title out of the destination', () => {
    expect(refs('![a](shot.png "why ) not")')).toEqual(['shot.png']);
  });

  it('keeps balanced parentheses inside the destination', () => {
    expect(refs('![a](img(1).png)')).toEqual(['img(1).png']);
  });
});

describe('reference-style images', () => {
  it('resolves a full reference', () => {
    expect(refs('![a][r1]\n\n[r1]: evidence/x.png')).toEqual(['evidence/x.png']);
  });

  it('resolves a collapsed reference', () => {
    expect(refs('![r1][]\n\n[r1]: evidence/x.png')).toEqual(['evidence/x.png']);
  });

  it('resolves a shortcut reference, case-insensitively', () => {
    expect(refs('![Hero]\n\n[hero]: hero.jpg')).toEqual(['hero.jpg']);
  });

  // A label with no definition renders as literal text, so nothing publishes -
  // but the author meant to embed something, and the gate says so.
  it('reports a full reference whose label has no definition', () => {
    expect(problems('![a][missing]')[0]).toMatch(/no \[label\]: definition/);
  });

  // The one form that is indistinguishable from prose. Flagging it would turn
  // ordinary sentences into failures.
  it('leaves an undefined shortcut alone, because it is prose', () => {
    expect(refs('a sentence with ![brackets] in it')).toEqual([]);
  });
});

describe('HTML embeds', () => {
  // The form a fabricated screenshot actually arrives in on dev.to, Hashnode
  // and MDX - and the one the markdown-only patterns could not see at all.
  it('finds a plain img tag', () => {
    expect(refs('<img src="evidence/fabricated.png">')).toEqual(['evidence/fabricated.png']);
  });

  it('finds an unquoted src', () => {
    expect(refs('<figure><img src=evidence/x.png alt=hi></figure>')).toEqual(['evidence/x.png']);
  });

  it('finds a self-closing tag', () => {
    expect(refs('<img alt="a" src="x.png" />')).toEqual(['x.png']);
  });

  it('finds a lazy-loaded data-src', () => {
    expect(refs('<img data-src="lazy.png">')).toEqual(['lazy.png']);
  });

  it('finds every candidate in a picture srcset', () => {
    const text = '<picture><source srcset="a.png 1x, b.png 2x"><img src="c.png"></picture>';
    expect(refs(text)).toEqual(['a.png', 'b.png', 'c.png']);
  });

  it('ignores a source element that belongs to a video', () => {
    expect(refs('<video><source src="clip.mp4"></video>')).toEqual([]);
  });

  it('finds a src containing a space and a quoted angle bracket', () => {
    expect(refs('<img src="Screen Shot 2026.png">')).toEqual(['Screen Shot 2026.png']);
  });

  // A destination computed at build time cannot be proven at lint time, which
  // is precisely when the gate must refuse rather than wave it through.
  it('reports an MDX expression source rather than skipping it', () => {
    expect(problems('<img src={hero} />')[0]).toMatch(/computed at build time/);
  });

  it('reports an img tag with nothing it can read', () => {
    expect(problems('<img alt="just alt text">')[0]).toMatch(/no src/);
  });
});

/**
 * A post that documents image syntax is the case this tool will meet first,
 * because the post about this tool is one. Every ref below is discussed, not
 * embedded, and a gate that fails them is asking the author to remove an image
 * that is not there.
 */
describe('code and comments are not embeds', () => {
  it('ignores an image inside a fenced block, and counts what it ignored', () => {
    const text = 'text\n\n```md\n![a](fabricated.png)\n```\n';
    const result = scan(text);
    expect(result.refs).toEqual([]);
    expect(result.fenceCount).toBe(1);
    expect(result.ignoredInCode).toBe(1);
  });

  it('ignores a tilde fence and a fence with a longer closing run', () => {
    expect(refs('~~~\n![a](x.png)\n~~~~\n')).toEqual([]);
  });

  it('ignores an image inside an inline code span', () => {
    expect(refs('write `![a](fabricated.png)` to embed one')).toEqual([]);
  });

  it('ignores an img tag inside a fenced block', () => {
    expect(refs('```html\n<img src="fabricated.png">\n```\n')).toEqual([]);
  });

  it('ignores a commented-out image', () => {
    expect(refs('<!-- ![a](hidden.png) -->')).toEqual([]);
  });

  // NEW: the frontmatter key was matched by a `gm` pattern over the whole
  // document, so a fenced example of dev.to frontmatter became an image ref -
  // an unsatisfiable failure about an image the post never embeds.
  it('ignores a cover_image line shown inside a fence', () => {
    const text = '# Post\n\n```yaml\ncover_image: https://x/never-published.png\n```\n';
    expect(refs(text)).toEqual([]);
  });

  it('still sees an image outside the fences around it', () => {
    const text = '```\nnot ![a](hidden.png)\n```\n\n![b](real.png)\n\n```\ncode\n```\n';
    const result = scan(text);
    expect(result.refs.map((r) => r.ref)).toEqual(['real.png']);
    expect(result.fenceCount).toBe(2);
  });

  it('treats an unmatched backtick as literal, leaving what follows visible', () => {
    expect(refs('a lone ` backtick\n\n![b](real.png)')).toEqual(['real.png']);
  });
});

/**
 * Structure the tool cannot resolve is refused, not guessed at. Both available
 * guesses - "the rest is code" and "none of it is" - silently discard something.
 */
describe('ambiguous structure is refused', () => {
  it('REFUSES an unterminated fence', () => {
    expect(() => scan('```\n![a](x.png)\n')).toThrow(UserError);
    expect(() => scan('```\n![a](x.png)\n')).toThrow(/never closed/);
  });

  it('REFUSES an unterminated HTML comment', () => {
    expect(() => scan('<!-- ![a](x.png)\nmore text\n')).toThrow(/never closed/);
  });

  it('REFUSES frontmatter that opens and never closes', () => {
    expect(() => readFrontmatter('---\nimages:\n  "a.png": decoration\n')).toThrow(/never closed/);
  });
});

describe('frontmatter is not scanned as markdown', () => {
  // dev.to's own frontmatter carries prose, and an image path inside a
  // description string is not an embed.
  it('ignores image syntax inside a frontmatter value', () => {
    expect(refs('---\ndescription: "see ![a](x.png)"\n---\n\ntext\n')).toEqual([]);
  });

  // The most prominent image on a dev.to post used to vanish entirely if its
  // filename contained a space, because the pattern demanded \S+.
  it('reads a quoted cover_image whose filename contains a space', () => {
    expect(refs('---\ncover_image: "evidence/fabricated one.png"\n---\n')).toEqual([
      'evidence/fabricated one.png',
    ]);
  });

  it('ignores a body line that merely starts with cover_image', () => {
    expect(refs('---\ntitle: x\n---\n\ncover_image: https://x/y.png\n')).toEqual([]);
  });
});

describe('census facts', () => {
  it('counts lines the way an editor numbers them', () => {
    expect(scan('a\nb\nc\n').lineCount).toBe(3);
    expect(scan('a\nb\nc').lineCount).toBe(3);
  });

  it('reports zero images as zero, not as an absence of output', () => {
    const result = scan('# Just prose\n\nNo images here.\n');
    expect(result.refs).toEqual([]);
    expect(result.ignoredInCode).toBe(0);
    expect(result.fenceCount).toBe(0);
  });
});
