import { describe, it, expect } from 'vitest';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';

const scan = (text: string): ReturnType<typeof scanPost> => scanPost(text, readFrontmatter(text));
const refs = (text: string): string[] => scan(text).refs.map((r) => r.ref);

const NBSP = String.fromCharCode(160);

/**
 * The two scanners used to run as separate passes over the same text, so each
 * read the other's insides as prose. Both directions produced a finding naming
 * an image the post does not embed - and a FAIL an author cannot act on is how a
 * gate loses the argument about whether to keep running it.
 */
describe('one syntax does not read the other as prose', () => {
  it('does not report markdown written inside an alt attribute', () => {
    const text = '<img src="evidence/tests-passing.png" alt="![shot](fabricated.png)">\n';
    expect(refs(text)).toEqual(['evidence/tests-passing.png']);
  });

  it('does not report markdown written inside a title on any tag', () => {
    expect(refs('<a title="![shot](fabricated.png)">link</a>\n')).toEqual([]);
  });

  // A renderer contributes nothing from a tag inside alt text, so there is no
  // second image here to report.
  it('does not report a tag written inside markdown alt text', () => {
    const text = '![alt <img src="fabricated.png"> more](evidence/tests-passing.png)\n';
    expect(refs(text)).toEqual(['evidence/tests-passing.png']);
  });

  it('still reads a destination in angle brackets, which looks like a tag', () => {
    expect(refs('![a](<Screen Shot 2026.png>)')).toEqual(['Screen Shot 2026.png']);
  });

  it('still finds an image that follows a tag on the same line', () => {
    expect(refs('<figure>![a](real.png)</figure>')).toEqual(['real.png']);
  });

  it('leaves an autolink alone and finds the image beside it', () => {
    expect(refs('<https://example.com/page> and ![a](real.png)')).toEqual(['real.png']);
  });
});

/**
 * The verdict has to be about the image the reader is shown. Each of these had
 * the gate reading a different attribute, or a different tag, from the one a
 * browser acts on.
 */
describe('the tag is read the way a browser reads it', () => {
  // The HTML parser drops a repeated attribute; a Map keyed by name kept the
  // last one, so a manifest was certified for an image nobody sees.
  it('keeps the first src when a tag carries two', () => {
    expect(refs('<img src="fabricated.png" src="evidence/tests-passing.png">')).toEqual([
      'fabricated.png',
    ]);
  });

  it('keeps the first src when the second is separated by a no-break space', () => {
    const text = `<img src="fabricated.png"${NBSP}src="evidence/tests-passing.png">`;
    expect(refs(text)).toEqual(['fabricated.png']);
  });

  it('keeps the first value of a repeated data-src', () => {
    expect(refs('<img data-src="fabricated.png" data-src="other.png">')).toEqual([
      'fabricated.png',
    ]);
  });

  // The tree builder rewrites a start tag named `image` to `img`, so this
  // renders everywhere and was seen nowhere.
  it('finds a legacy image tag', () => {
    expect(refs('<image src="fabricated.png">')).toEqual(['fabricated.png']);
  });

  it('finds the MDX Image component, which parses as the same tag', () => {
    expect(refs('<Image src="fabricated.png" width={800} />')).toEqual(['fabricated.png']);
  });

  it('reports an Image whose source is computed rather than skipping it', () => {
    const problems = scan('<Image src={hero} />').refs.flatMap((r) =>
      r.problem === undefined ? [] : [r.problem],
    );
    expect(problems[0]).toMatch(/computed at build time/);
  });

  // A tag may not contain a blank line, and a `<` in prose that never closes
  // must not swallow the paragraphs below it.
  it('does not read an unclosed angle bracket across a blank line', () => {
    expect(refs('a <b and\n\nthen ![a](real.png)\n')).toEqual(['real.png']);
  });

  /**
   * Widening the tag set to `<image>` made this more likely, not less: `<Image>`
   * lowercases to the same name and is how anyone refers to next/image in a
   * sentence. A tag carrying nothing embeds nothing - an empty element displays
   * no image - so there is no claim here to check.
   */
  it('reads a bare tag name in a sentence as prose, not as an embed', () => {
    expect(refs('The <Image> component wants a width.\n')).toEqual([]);
    expect(refs('A plain <img> tag has no such opinion.\n')).toEqual([]);
  });

  it('still finds the image beside a tag named in prose', () => {
    expect(refs('An <img> is how ![a](real.png) gets embedded.\n')).toEqual(['real.png']);
  });
});

/**
 * A backtick inside a tag is part of an attribute value, not a code span. The
 * masking pass ran first and did not know that, so an MDX template literal -
 * the ordinary way to avoid repeating a directory across a series - had its two
 * backticks paired and the path between them blanked. What reached the report
 * was an opening brace, a run of spaces and a closing brace, and the remedy told
 * the author to declare exactly that: a key whose only working spelling was a
 * run of spaces as long as the path it had replaced.
 */
describe('backticks inside a tag are not a code span', () => {
  const literal = '<Image src={`${base}/tests-passing.png`} width={800} />\n';

  it('reports the template literal as the post writes it', () => {
    expect(refs(literal)).toEqual(['{`${base}/tests-passing.png`}']);
  });

  it('says it cannot check what the expression resolves to', () => {
    expect(scan(literal).refs[0]?.problem).toMatch(/computed at build time/);
  });

  it('does not swallow an image that follows the tag', () => {
    expect(refs(`${literal}\n![a](real.png)\n`)).toEqual([
      '{`${base}/tests-passing.png`}',
      'real.png',
    ]);
  });

  it('leaves a code span that wraps a whole tag alone, because that is prose', () => {
    expect(refs('Use `<img loading=lazy>` for that.\n')).toEqual([]);
  });

  it('still masks an ordinary code span written beside a tag', () => {
    expect(refs('<figure>x</figure> and `![a](x.png)` after it\n')).toEqual([]);
  });
});
