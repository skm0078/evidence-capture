import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintPost } from '../src/lint';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

let root = '';

beforeEach(() => {
  root = makeTmp('ev-false-');
  mkdirSync(join(root, 'evidence'));
  writeFileSync(join(root, 'evidence', 'tests-passing.png'), 'png');
  writeFileSync(join(root, 'evidence', 'tests-passing.json'), validManifest('tests-passing'));
});

afterEach(() => removeTmp(root));

const post = (body: string): string => {
  const p = join(root, 'post.md');
  writeFileSync(p, body);
  return p;
};

const declaring = (key: string, body: string): string =>
  `---\nimages:\n  ${JSON.stringify(key)}: explanation\n---\n\n${body}`;

/**
 * A gate that fails a correct post gets switched off, and then it protects
 * nothing. Everything below is a post that should pass, or a failure whose
 * printed remedy could not be carried out.
 */
describe('an embed this tool cannot read can still be answered', () => {
  // The root cause: the problem branch returned before the declaration was ever
  // looked up, so a ref the scanner could not fully read had no passing state at
  // all. Whatever the author wrote in frontmatter, the answer was the same FAIL.
  it('accepts a declaration for a reference label with no definition', () => {
    const r = lintPost(post(declaring('[missing]', '![a][missing]\n')), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('explanation');
  });

  it('still FAILS the same embed when it is not declared', () => {
    const r = lintPost(post('![a][missing]\n'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.remedy).toBe('fix');
  });

  it('accepts a declaration for a destination it could not read', () => {
    const body = '![a](Screen Shot 2026.png)\n';
    expect(lintPost(post(declaring('Screen Shot 2026.png', body)), root).ok).toBe(true);
  });
});

/**
 * The only form next/image optimises is an imported binding, and README names
 * MDX as a target. The binding name as the post writes it is the one thing
 * visible here, so that - braces and all - is the declaration key, and the
 * remedy says so.
 */
describe('an MDX Image with an imported binding', () => {
  const BODY = '<Image src={heroImage} width={800} />\n';

  it('FAILS undeclared, because a bundler decides what it resolves to', () => {
    const r = lintPost(post(BODY), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/computed at build time/);
  });

  it('names the binding as the post writes it, so the ref is findable', () => {
    expect(lintPost(post(BODY), root).findings[0]?.ref).toBe('{heroImage}');
  });

  it('passes when the author declares that exact ref', () => {
    const r = lintPost(post(declaring('{heroImage}', BODY)), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('explanation');
  });
});

/**
 * `<Image>` is the ordinary way to refer to next/image in a sentence, and an
 * `<img>` with no attributes displays nothing at all. Both used to FAIL, with a
 * remedy telling the author to give their prose a literal src.
 */
describe('prose that names a tag is prose', () => {
  for (const body of [
    'The <Image> component wants a width.\n',
    'A plain <img> tag has no such opinion.\n',
    'An <image> in an SVG is a different thing again.\n',
  ]) {
    it(`passes ${JSON.stringify(body.trim())}`, () => {
      const r = lintPost(post(body), root);
      expect(r.ok).toBe(true);
      expect(r.census?.total).toBe(0);
    });
  }

  // The near miss: a tag that carries attributes but no source it can read is
  // markup someone wrote, not a sentence, and it stays reported. A JSX spread
  // has exactly that shape and does carry a source, so this side of the line
  // cannot be given away.
  it('still reports a tag that carries attributes but no source', () => {
    const r = lintPost(post('<img alt="just alt text">\n'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/no src/);
  });

  // Which leaves the sentence that does carry an attribute. It is reported, so
  // it has to be answerable: the printed ref is a declaration key like any
  // other, and backticks - not a literal src - are the fix the remedy names.
  it('takes a declaration under the ref it printed for such a tag', () => {
    const body = 'Use <img loading="lazy"> for below-the-fold images.\n';
    expect(lintPost(post(body), root).findings[0]?.ref).toBe('<img>');
    expect(lintPost(post(declaring('<img>', body)), root).ok).toBe(true);
  });

  it('passes the same sentence written in backticks, and counts what it skipped', () => {
    const body = 'Use `<img loading="lazy">` for below-the-fold images.\n';
    const r = lintPost(post(body), root);
    expect(r.ok).toBe(true);
    expect(r.census).toMatchObject({ total: 0, ignoredInCode: 1 });
  });
});

/**
 * A code span may cross a hard wrap. Read line by line, the wrapped one became
 * document prose, and the image syntax inside it a FAIL naming a file the post
 * does not embed - answered by a remedy that would have had the author declare
 * that file into existence.
 */
describe('a code span broken across a hard wrap', () => {
  const WRAPPED =
    'An embed is written `![alt](phantom.png) with a caption after it, or\n' +
    'as an HTML tag instead`, depending on the platform.\n';

  it('embeds nothing, so the post passes', () => {
    const r = lintPost(post(WRAPPED), root);
    expect(r.ok).toBe(true);
    expect(r.findings).toHaveLength(0);
  });

  it('counts what it skipped, so the pass is not a silence', () => {
    expect(lintPost(post(WRAPPED), root).census?.ignoredInCode).toBe(1);
  });
});

/**
 * Reproduced and left as it is. A `<details>` block ends at a blank line on a
 * CommonMark renderer, so an image written directly under `<summary>` publishes
 * as characters there and as an image elsewhere. The gate reports it, which is
 * the recoverable direction: an author can capture it or declare it, where a
 * skip would put an unbacked screenshot into the one shape nobody checks.
 */
describe('an image inside details with no blank line', () => {
  const BODY = '<details>\n<summary>Show the run</summary>\n![a](made-up.png)\n</details>\n';

  it('is reported rather than skipped', () => {
    const r = lintPost(post(BODY), root);
    expect(r.census?.total).toBe(1);
    expect(r.findings[0]?.line).toBe(3);
  });

  it('passes on the evidence path, so the report is answerable', () => {
    const captured = BODY.replace('made-up.png', 'evidence/tests-passing.png');
    expect(lintPost(post(captured), root).ok).toBe(true);
  });
});

/**
 * "<pre> is what you reach for when whitespace matters" opens an HTML block on
 * every CommonMark renderer, and everything below it stops being markdown. The
 * refusal is right; it just did not say what to do about it.
 */
describe('a paragraph that opens with a block tag', () => {
  it('is refused with the fix named', () => {
    const r = lintPost(post('<pre> is what you reach for when whitespace matters.\n'), root);
    expect(r.ok).toBe(false);
    expect(r.problem).toMatch(/never closed/);
    expect(r.problem).toMatch(/backticks/);
  });

  it('passes once the tag is written in backticks', () => {
    const r = lintPost(post('`<pre>` is what you reach for when whitespace matters.\n'), root);
    expect(r.ok).toBe(true);
  });
});

/**
 * The same destination embedded twice is two tags. The census called it one
 * image, under a heading that says images.
 */
describe('the census counts what it says it counts', () => {
  it('reports a repeated destination once, and says how many repeats there were', () => {
    const c = lintPost(post('![a](made-up.png)\n\n![b](made-up.png)\n'), root).census;
    expect(c).toMatchObject({ total: 1, failing: 1, repeats: 1 });
  });

  it('counts a cover image embedded again in the body as a repeat', () => {
    const body = '---\ncover_image: made-up.png\n---\n\n![a](made-up.png)\n';
    expect(lintPost(post(body), root).census?.repeats).toBe(1);
  });

  it('counts occurrences of a skipped ref, not destinations', () => {
    const c = lintPost(post('```md\n![a](x.png)\n![a](x.png)\n```\n'), root).census;
    expect(c).toMatchObject({ total: 0, ignoredInCode: 2 });
  });
});

/**
 * The remedy this tool prints is a frontmatter block with two example entries in
 * it. Delete the examples, as an author with nothing to declare would, and what
 * is left is `images:` on its own - which used to refuse the entire post, its
 * captured evidence along with everything else. The gate taught a shape it then
 * rejected.
 */
describe('an images key left empty does not refuse the post', () => {
  const captured = '![t](evidence/tests-passing.png)\n';

  it('passes a post whose only image is manifest-backed', () => {
    const r = lintPost(post(`---\ntitle: t\nimages:\n---\n\n${captured}`), root);
    expect(r.problem).toBeUndefined();
    expect(r.ok).toBe(true);
    expect(r.census).toMatchObject({ total: 1, withManifest: 1, failing: 0 });
  });

  it('reaches the same verdict as the empty mapping that always passed', () => {
    const bare = lintPost(post(`---\nimages:\n---\n\n${captured}`), root);
    const empty = lintPost(post(`---\nimages: {}\n---\n\n${captured}`), root);
    expect(bare.ok).toBe(empty.ok);
    expect(bare.census).toEqual(empty.census);
  });

  // Empty means undeclared, not exempt. The gate must still fail what nothing
  // backs, or the remedy block would become a way of switching it off.
  it('still FAILS an undeclared image under an empty images key', () => {
    const r = lintPost(post('---\nimages:\n---\n\n![a](hand-made.png)\n'), root);
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.remedy).toBe('declare');
  });
});
