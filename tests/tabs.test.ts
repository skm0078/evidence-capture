import { describe, it, expect } from 'vitest';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';

const scan = (text: string): ReturnType<typeof scanPost> => scanPost(text, readFrontmatter(text));
const refs = (text: string): string[] => scan(text).refs.map((r) => r.ref);

const TAB = '\t';

/**
 * A tab after a list marker is one character and a variable number of columns,
 * and how many depends on the column it starts at. The marker's gap was measured
 * from column zero instead, which made "-<TAB>" five columns wide where
 * CommonMark makes it four - so every line indented by one tab under that item
 * looked shallower than the item it belonged to, fell out of it, and was
 * measured against the margin, where four columns is an indented code block.
 *
 * The same post written with spaces was read correctly throughout. This is the
 * only shape found in this pass where the gate passed a post a renderer
 * publishes images from.
 */
describe('a list item written with a tab holds its content', () => {
  it('sees the images under a tabbed bullet, as it does under a spaced one', () => {
    const tabbed = `-${TAB}Step one:\n\n${TAB}![a](evidence/a.png)\n\n${TAB}![b](evidence/b.png)\n`;
    const spaced = '-   Step one:\n\n    ![a](evidence/a.png)\n\n    ![b](evidence/b.png)\n';
    expect(refs(tabbed)).toEqual(['evidence/a.png', 'evidence/b.png']);
    expect(refs(tabbed)).toEqual(refs(spaced));
  });

  // A numbered marker is two characters wide, so its tab is two columns rather
  // than three - the same rule, arriving at a different number.
  it('sees an image under a tabbed numbered item', () => {
    expect(refs(`1.${TAB}Step one:\n\n${TAB}![a](evidence/a.png)\n`)).toEqual(['evidence/a.png']);
  });

  it('sees an image under a tab that follows a space', () => {
    expect(refs(`- ${TAB}Step one:\n\n${TAB}![a](evidence/a.png)\n`)).toEqual(['evidence/a.png']);
  });

  it('sees an image under an item nested inside a tabbed one', () => {
    const text = `-${TAB}outer\n\n${TAB}-${TAB}inner\n\n${TAB}${TAB}![a](evidence/a.png)\n`;
    expect(refs(text)).toEqual(['evidence/a.png']);
  });

  it('does not report an image that is genuinely in a four-space block', () => {
    expect(refs(`Written like this:\n\n${TAB}![a](fabricated.png)\n`)).toEqual([]);
  });
});

/**
 * The mirror of the same arithmetic. With the item's content one column too far
 * along, a fence indented by one tab was three columns too deep to open a fence
 * at the margin - so the census said the post had no code fences, and a
 * placeholder path inside the sample became a FAIL telling the author to declare
 * a file that does not exist.
 */
describe('a code fence written with a tab is still a code fence', () => {
  const sample = `![the run](path/to/shot.png)`;

  it('reads a backtick fence indented by a tab under a tabbed item', () => {
    const text = `-${TAB}Copy this in:\n${TAB}\`\`\`markdown\n${TAB}${sample}\n\n${TAB}Caption below it.\n${TAB}\`\`\`\n`;
    const result = scan(text);
    expect(result.refs).toEqual([]);
    expect(result.fenceCount).toBe(1);
    expect(result.ignoredInCode).toBe(1);
  });

  it('reads a tilde fence indented by a tab under a tabbed item', () => {
    const text = `-${TAB}Copy this in:\n${TAB}~~~markdown\n${TAB}${sample}\n${TAB}~~~\n`;
    const result = scan(text);
    expect(result.refs).toEqual([]);
    expect(result.fenceCount).toBe(1);
  });

  it('reads a fence indented by two tabs under a nested tabbed item', () => {
    const text = `-${TAB}outer\n\n${TAB}-${TAB}inner\n\n${TAB}${TAB}\`\`\`md\n${TAB}${TAB}${sample}\n${TAB}${TAB}\`\`\`\n`;
    expect(scan(text).fenceCount).toBe(1);
  });

  it('still sees an image below the item, back at the margin', () => {
    const text = `-${TAB}Copy this in:\n${TAB}\`\`\`md\n${TAB}${sample}\n${TAB}\`\`\`\n\n![b](evidence/b.png)\n`;
    expect(refs(text)).toEqual(['evidence/b.png']);
  });
});
