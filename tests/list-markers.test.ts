import { describe, it, expect } from 'vitest';
import { readFrontmatter } from '../src/read/frontmatter';
import { scanPost } from '../src/scan';

const scan = (text: string): ReturnType<typeof scanPost> => scanPost(text, readFrontmatter(text));
const refs = (text: string): string[] => scan(text).refs.map((r) => r.ref);

const TAB = '\t';

interface Fence {
  name: string;
  open: string;
  close: string;
}

const FENCES: Fence[] = [
  { name: 'a backtick fence', open: '```md', close: '```' },
  { name: 'a tilde fence', open: '~~~md', close: '~~~' },
  { name: 'a long fence', open: '`````md', close: '`````' },
];

const MARKERS = ['-', '*', '+', '1.', '1)'];

/**
 * The sample inside the block and the screenshot below it are the two halves of
 * the same defect: whichever one the walk gets wrong, the other is the one the
 * author hears about.
 */
const body = (marker: string, fence: Fence): string[] => {
  const pad = ' '.repeat(marker.length + 1);
  return [
    `${marker} ${fence.open}`,
    `${pad}![sample](inside-the-sample.png)`,
    `${pad}${fence.close}`,
    '',
    `${pad}![the run](evidence/real.png)`,
  ];
};

const indent = (lines: string[]): string[] => lines.map((l) => (l === '' ? '' : `   ${l}`));
const quote = (lines: string[]): string[] => lines.map((l) => (l === '' ? '>' : `> ${l}`));

const NESTINGS: { name: string; wrap: (lines: string[]) => string[] }[] = [
  { name: 'at the margin', wrap: (lines) => lines },
  { name: 'inside another item', wrap: (lines) => ['1. Outer step', '', ...indent(lines)] },
  { name: 'inside a block quote', wrap: (lines) => quote(lines) },
];

/**
 * One bug with three faces, and the table exists so that a future change cannot
 * fix one spelling of it and leave the rest.
 *
 * A block opener written on the same line as a list marker was invisible here,
 * and the consequence ran in both directions. The block's CLOSING fence was read
 * as an opening one, so it ran to the end of the item and blanked every image
 * below it - a post a renderer publishes screenshots from reported no images to
 * check and exited 0. Meanwhile the sample INSIDE the block stayed visible, so
 * the gate failed a placeholder path from within a code sample and never
 * mentioned the screenshot the post actually publishes. Declaring that
 * placeholder - which is what the printed remedy asked for - turned the gate
 * green on a post whose real image had never been checked.
 */
describe('a block opener on a list-marker line opens a block', () => {
  for (const nesting of NESTINGS) {
    for (const marker of MARKERS) {
      for (const fence of FENCES) {
        it(`reads ${fence.name} after "${marker}" ${nesting.name}`, () => {
          const text = `${nesting.wrap(body(marker, fence)).join('\n')}\n`;
          const result = scan(text);
          expect(result.refs.map((r) => r.ref)).toEqual(['evidence/real.png']);
          expect(result.fenceCount).toBe(1);
          expect(result.ignoredInCode).toBe(1);
        });
      }
    }
  }
});

/**
 * The silent pass, stated on its own because it is the worst outcome this gate
 * has: two images a renderer publishes, and a verdict of no images to check.
 */
describe('a fence opened on a marker line does not swallow the item below it', () => {
  const text = [
    '- ```bash',
    '  npm test',
    '  ```',
    '',
    '  ![result](evidence/tests.png)',
    '',
    '  ![coverage](evidence/coverage.png)',
    '',
  ].join('\n');

  it('sees both images the item publishes', () => {
    expect(refs(text)).toEqual(['evidence/tests.png', 'evidence/coverage.png']);
  });

  it('counts one fence, not the closing run read as a second opener', () => {
    expect(scan(text).fenceCount).toBe(1);
  });

  it('has nothing left to ignore, because nothing was blanked', () => {
    expect(scan(text).ignoredInCode).toBe(0);
  });
});

/**
 * The same rule for HTML. Markdown is inert inside a `pre` block, so image
 * syntax in there is text a renderer publishes as characters, and reporting it
 * named an embed the post does not have. A tag inside the block is a different
 * matter: a browser parses it, so it stays a real embed.
 */
describe('an HTML block opens on a marker line too', () => {
  const inside = [
    '- <pre>',
    '  ![shot](fabricated.png)',
    '  </pre>',
    '',
    '  ![the run](evidence/real.png)',
    '',
  ].join('\n');

  it('does not report markdown image syntax inside the block', () => {
    expect(refs(inside)).toEqual(['evidence/real.png']);
  });

  it('counts what it left inside the block, so the skip is not silent', () => {
    expect(scan(inside).ignoredInCode).toBe(1);
  });

  it('still sees an img tag inside the block, which a browser does render', () => {
    expect(refs('- <pre>\n  <img src="evidence/real.png">\n  </pre>\n')).toEqual([
      'evidence/real.png',
    ]);
  });
});

/**
 * Written with a tab or with spaces, the same post has to reach the same
 * verdict. A tab after a marker is one character and three columns, so the two
 * spellings put the item's content at the same column and nothing below them
 * should be able to tell the difference.
 */
describe('a marker-line fence reads the same written with a tab', () => {
  const tabbed = `-${TAB}\`\`\`md\n${TAB}![sample](inside.png)\n${TAB}\`\`\`\n\n${TAB}![the run](evidence/real.png)\n`;
  const spaced = '-   ```md\n    ![sample](inside.png)\n    ```\n\n    ![the run](evidence/real.png)\n';

  it('sees the image below the block in both spellings', () => {
    expect(refs(tabbed)).toEqual(['evidence/real.png']);
    expect(refs(tabbed)).toEqual(refs(spaced));
  });

  it('counts the same fence in both spellings', () => {
    expect(scan(tabbed).fenceCount).toBe(scan(spaced).fenceCount);
    expect(scan(tabbed).fenceCount).toBe(1);
  });
});

/**
 * Five or more columns of spacing after a marker is the one gap CommonMark
 * treats differently: the item's content starts one column past the marker, and
 * everything past that is four columns in, which is an indented code block. A
 * renderer publishes nothing from these lines, so reporting the image and
 * failing it named an embed the post does not publish.
 */
describe('a wide gap after a list marker is indented code', () => {
  it('publishes nothing from a marker followed by two tabs', () => {
    const result = scan(`-${TAB}${TAB}![x](x.png)\n`);
    expect(result.refs).toEqual([]);
    expect(result.ignoredInCode).toBe(1);
  });

  it('reaches the same verdict for the eight-space twin', () => {
    expect(refs('-        ![x](x.png)\n')).toEqual([]);
  });

  it('reaches the same verdict under a numbered marker', () => {
    expect(refs(`1.${TAB}${TAB}![x](x.png)\n`)).toEqual([]);
  });

  // The boundary, in both directions. Four columns of spacing is still the
  // item's own content, and failing these would be the false failure the wide
  // rule exists to avoid.
  it('still sees an image after four spaces, which is ordinary spacing', () => {
    expect(refs('-    ![x](evidence/real.png)\n')).toEqual(['evidence/real.png']);
  });

  it('still sees an image after one tab, which is three columns', () => {
    expect(refs(`-${TAB}![x](evidence/real.png)\n`)).toEqual(['evidence/real.png']);
  });

  it('still sees an image after a single space', () => {
    expect(refs('- ![x](evidence/real.png)\n')).toEqual(['evidence/real.png']);
  });
});
