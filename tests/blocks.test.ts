import { describe, it, expect } from 'vitest';
import { UserError } from '../src/errors';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';

const scan = (text: string): ReturnType<typeof scanPost> => scanPost(text, readFrontmatter(text));
const refs = (text: string): string[] => scan(text).refs.map((r) => r.ref);

/**
 * A gate that fails a correct post gets switched off, and then it protects
 * nothing. Every shape below is ordinary writing that a renderer publishes no
 * image from, and every one of them used to be reported as an embed the author
 * had to remove - advice about an image that is not there.
 */
describe('a code block indented under a list item is still a code block', () => {
  // "1. do this" followed by a code block is the normal shape of a numbered
  // instruction. The fence sits four spaces in, which put it past the three a
  // fence was allowed, so the block was invisible and everything in it was prose.
  it('sees a fence indented four spaces inside a numbered item', () => {
    const text = '1. Run the suite\n\n    ```md\n    ![a](fabricated.png)\n    ```\n';
    const result = scan(text);
    expect(result.refs).toEqual([]);
    expect(result.fenceCount).toBe(1);
    expect(result.ignoredInCode).toBe(1);
  });

  it('sees a fence under a bullet', () => {
    expect(refs('- Check it\n\n  ```md\n  ![a](fabricated.png)\n  ```\n')).toEqual([]);
  });

  it('sees a fence under a nested item, at the depth that item sets', () => {
    const text = '1. one\n   - two\n\n     ```md\n     ![a](fabricated.png)\n     ```\n';
    expect(refs(text)).toEqual([]);
  });

  it('sees a fence that opens directly under the item, with no blank line', () => {
    expect(refs('1. Run it\n    ```md\n    ![a](fabricated.png)\n    ```\n')).toEqual([]);
  });

  // The item ends, so the fence ends with it. Refusing the post instead would be
  // the same false failure by another route.
  it('ends a list fence where the list item ends, rather than refusing the post', () => {
    const text = '1. one\n\n    ```md\n    ![a](hidden.png)\n\nBack at the margin: ![b](real.png)\n';
    expect(refs(text)).toEqual(['real.png']);
  });

  it('still sees an image below the block, at the margin', () => {
    const text = '1. one\n\n    ```md\n    ![a](hidden.png)\n    ```\n\n![b](real.png)\n';
    expect(refs(text)).toEqual(['real.png']);
  });
});

describe('a fence inside a block quote is a fence', () => {
  it('sees a quoted fence and counts it', () => {
    const result = scan('> ```md\n> ![a](fabricated.png)\n> ```\n');
    expect(result.refs).toEqual([]);
    expect(result.fenceCount).toBe(1);
    expect(result.ignoredInCode).toBe(1);
  });

  // A block quote ends at the first unquoted line, and takes its fence with it.
  it('ends a quoted fence where the quote ends', () => {
    expect(refs('> ```md\n> ![a](hidden.png)\n\nOutside: ![b](real.png)\n')).toEqual(['real.png']);
  });

  it('sees a quoted image that is not inside a fence', () => {
    expect(refs('> Look: ![a](real.png)\n')).toEqual(['real.png']);
  });
});

describe('an indented code block is a code block', () => {
  // Four spaces after a blank line is the oldest code syntax markdown has, and
  // no renderer produces an image from a line inside one.
  it('ignores an image in a four-space block, and counts what it ignored', () => {
    const result = scan('Written like this:\n\n    ![a](fabricated.png)\n\nDone.\n');
    expect(result.refs).toEqual([]);
    expect(result.ignoredInCode).toBe(1);
  });

  it('ignores an img tag in a four-space block', () => {
    expect(refs('Like so:\n\n    <img src="fabricated.png">\n\nDone.\n')).toEqual([]);
  });

  it('ignores a block whose lines are separated by a blank one', () => {
    const text = 'Two of them:\n\n    ![a](one.png)\n\n    ![b](two.png)\n\nDone.\n';
    expect(refs(text)).toEqual([]);
  });

  // Indentation cannot open a code block in the middle of a paragraph, so a
  // sentence that wraps with a hanging indent still embeds its image.
  it('does not read a wrapped sentence as code', () => {
    expect(refs('A sentence that runs on\n    and shows ![a](real.png) here\n')).toEqual([
      'real.png',
    ]);
  });

  it('reads four spaces under a list item as content, not as code', () => {
    expect(refs('1. one\n\n    ![a](real.png)\n')).toEqual(['real.png']);
  });
});

describe('markdown inside an HTML block is text, not an embed', () => {
  // No inline markdown is processed inside an HTML block, so this publishes the
  // characters and no image at all.
  it('ignores markdown image syntax inside a pre block', () => {
    const result = scan('<pre>\n![shot](fabricated.png)\n</pre>\n');
    expect(result.refs).toEqual([]);
    expect(result.ignoredInCode).toBe(1);
  });

  // A browser still parses tags inside `<pre>`, so an img there is a real embed
  // and blanking the whole block would have hidden it.
  it('still sees an img tag inside a pre block', () => {
    expect(refs('<pre>\n<img src="fabricated.png">\n![md](text.png)\n</pre>\n')).toEqual([
      'fabricated.png',
    ]);
  });

  it('ignores both syntaxes inside a script block, where neither renders', () => {
    const result = scan('<script>\nvar s = 1; // <img src="x.png">\n</script>\n');
    expect(result.refs).toEqual([]);
    expect(result.ignoredInCode).toBe(1);
  });

  it('closes the block on the same line when it opens and closes there', () => {
    expect(refs('<pre>example</pre>\n\n![a](real.png)\n')).toEqual(['real.png']);
  });

  // A blank line ends the ordinary HTML block forms, so this image is markdown
  // again and does embed.
  it('leaves a details block alone, because markdown resumes inside it', () => {
    expect(refs('<details>\n<summary>x</summary>\n\n![a](real.png)\n\n</details>\n')).toEqual([
      'real.png',
    ]);
  });

  it('REFUSES a raw-text block that never closes', () => {
    expect(() => scan('<pre>\n![a](x.png)\n')).toThrow(UserError);
    expect(() => scan('<pre>\n![a](x.png)\n')).toThrow(/never closed/);
  });
});

/**
 * Deliberate, and stated here so the trade is visible rather than assumed.
 *
 * CommonMark lets a code span cross a line break, and so does this - as far as
 * the blank line that ends the block a renderer parses inlines within. Matching
 * inside one line produced a phantom instead: a span broken across a hard wrap
 * was read as document prose, so the image syntax inside it became a FAIL
 * naming a file the post does not embed, answered by a printed remedy that
 * would have had the author declare a file that does not exist.
 *
 * The blank line is what makes crossing safe. A stray backtick can now reach
 * only to the end of its own block, which is exactly as far as a renderer would
 * let it reach, and whatever it hides is counted as ignored on every run.
 */
describe('a code span is matched within one block', () => {
  it('ignores an image inside a span written across a line break', () => {
    expect(refs('text `![a](x.png)\nstill code` more\n')).toEqual([]);
  });

  it('counts what the wrapped span hid, so the skip is not silent', () => {
    expect(scan('text `![a](x.png)\nstill code` more\n').ignoredInCode).toBe(1);
  });

  it('ignores the same span written on one line', () => {
    expect(refs('text `![a](x.png)` more\n')).toEqual([]);
  });

  it('does not pair a stray backtick with one in another paragraph', () => {
    expect(refs('a stray ` backtick\n\n![b](real.png)\n\nand another `\n')).toEqual(['real.png']);
  });

  it('does not pair a stray backtick with one inside a fence', () => {
    const text = 'a stray ` backtick and ![b](real.png)\n\n```\ncode `here`\n```\n';
    expect(refs(text)).toEqual(['real.png']);
  });

  // A blank line is not the only thing that ends a block, and each of these is
  // a place a renderer starts parsing inlines afresh.
  it('does not pair a backtick with one in the next list item', () => {
    expect(refs('- one `\n- two ![a](real.png) `\n')).toEqual(['real.png']);
  });

  it('does not pair a backtick in a heading with one on the line below', () => {
    expect(refs('# a ` heading\ntext ![a](real.png) `\n')).toEqual(['real.png']);
  });

  it('does not pair a backtick across a change of quote depth', () => {
    expect(refs('a stray `\n> quoted ![a](real.png) `\n')).toEqual(['real.png']);
  });

  it('still spans a wrap inside one list item', () => {
    expect(refs('- one `![a](x.png)\n  still code` two\n')).toEqual([]);
  });
});

describe('findings read down the post', () => {
  // The two scanners used to run one after the other, so every markdown image
  // was listed before every HTML one however the post was written.
  it('orders an img tag above a markdown image that comes after it', () => {
    expect(refs('<img src="first.png">\n\n![second](second.png)\n')).toEqual([
      'first.png',
      'second.png',
    ]);
  });
});

/**
 * Where the marker sits decides what it is. At the start of a line, `<!--` opens
 * an HTML block that runs to the end of the document, and with no closer this
 * tool genuinely cannot tell comment from prose below it. Mid-line it is inline
 * raw HTML instead, and inline raw HTML with no closer is not markup at all - a
 * renderer publishes the characters, so a sentence naming the opener is a
 * sentence, and refusing the post over it is the gate failing correct writing.
 */
describe('an unclosed comment marker mid-sentence is prose', () => {
  it('lints a sentence that names the comment opener', () => {
    const text = 'A comment opens with <!-- and everything after it is ignored.\n\n![a](real.png)\n';
    expect(refs(text)).toEqual(['real.png']);
  });

  it('does not blank the rest of the line it appears on', () => {
    expect(refs('Written <!-- like this, and ![a](real.png) still embeds.\n')).toEqual(['real.png']);
  });

  it('still refuses one that opens a line and never closes', () => {
    expect(() => scan('<!-- never closed\n\n![a](x.png)\n')).toThrow(UserError);
    expect(() => scan('<!-- never closed\n\n![a](x.png)\n')).toThrow(/never closed/);
  });

  it('still refuses one that opens a quoted line and never closes', () => {
    expect(() => scan('> <!-- never closed\n\n![a](x.png)\n')).toThrow(/never closed/);
  });

  it('still masks a comment that does close', () => {
    expect(refs('<!-- ![a](x.png) -->\n\n![b](real.png)\n')).toEqual(['real.png']);
  });
});

/**
 * The other half of the same rule, and the dangerous half.
 *
 * The previous pass answered a mid-sentence opener with no closer anywhere. The
 * case it left open is a post that has both: a sentence naming the opener, and a
 * genuine draft note further down. Those two paired across everything between
 * them, so a screenshot with no manifest and no declaration was blanked and the
 * gate reported success on a post that publishes it.
 *
 * A renderer would not pair them. Inlines are parsed one block at a time, so a
 * mid-line opener reaches no further than the block it sits in - and a marker
 * that pairs with nothing is text, which is exactly what a renderer publishes.
 */
describe('a comment marker in prose does not pair with a real one below it', () => {
  const post = [
    'A comment opens with <!-- and closes with the matching marker.',
    '',
    '![shot](undeclared.png)',
    '',
    '<!-- draft note: rewrite this section -->',
    '',
  ].join('\n');

  it('reports the image between the sentence and the real comment', () => {
    expect(refs(post)).toEqual(['undeclared.png']);
  });

  it('still masks the real comment further down', () => {
    const withImage = post.replace('draft note: rewrite this section', '![d](drafted.png)');
    expect(refs(withImage)).toEqual(['undeclared.png']);
  });

  // The bound is the block, not the line. A comment written across a hard wrap
  // inside one paragraph is a comment, and the image in it is not published.
  it('still pairs a comment wrapped inside one paragraph', () => {
    expect(refs('Some text <!-- a note\n![a](x.png) still note --> done.\n')).toEqual([]);
  });

  it('does not pair across two list items, which are two blocks', () => {
    expect(refs('- one <!-- note\n- two ![a](real.png) --> three\n')).toEqual(['real.png']);
  });
});
