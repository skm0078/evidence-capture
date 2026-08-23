import { describe, it, expect, afterAll } from 'vitest';
import { CONFIG, cleanSandboxes, run, sandbox } from './support/cli';

afterAll(cleanSandboxes);

/**
 * A finding and the advice that answers it were written to different streams,
 * so redirecting either one left the other talking about nothing: a FAIL with
 * no remedy, or a remedy naming a file the reader can no longer see. The report
 * is what this command produces, and it now arrives whole on one stream.
 */
describe('a finding and its remedy stay together', () => {
  const post = '![hand-made](screenshots/hand-made.png)\n';

  it('carries the finding, the summary and the remedy on stdout alone', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': post });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/FAIL screenshots\/hand-made\.png/);
    expect(r.stdout).toMatch(/1 image neither captured nor declared\./);
    expect(r.stdout).toMatch(/Capture it, or declare it in frontmatter:/);
  });

  it('leaves stderr for what is not a report', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': post });
    expect(run(['lint', 'p.md'], dir).stderr).toBe('');
  });

  // A post that could not be read is a verdict on that post, so it belongs with
  // the verdicts on the others rather than on the stream nobody kept.
  it('keeps a refusal with the posts it was reached alongside', () => {
    const dir = sandbox({
      'evidence.config.json': CONFIG,
      'bad.md': '---\nimages: "d.png"\n---\n\n![d](d.png)\n',
      'good.md': '# Prose\n\nNothing.\n',
    });
    const r = run(['lint', 'bad.md', 'good.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/FAIL bad\.md/);
    expect(r.stdout).toMatch(/1 post\(s\) could not be linted\./);
    expect(r.stdout).toContain('good.md');
    expect(r.stderr).toBe('');
  });
});

/**
 * The one form next/image optimises cannot be rewritten into something this
 * tool can resolve, so the remedy has to name the key that does make it pass.
 */
describe('the remedy for an embed that cannot be rewritten', () => {
  it('names the declaration key, braces and all', () => {
    const dir = sandbox({
      'evidence.config.json': CONFIG,
      'p.md': '<Image src={heroImage} width={800} />\n',
    });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/FAIL \{heroImage\}/);
    expect(r.stdout).toMatch(/the ref exactly as printed above, braces and all/);
    expect(r.stdout).toContain('"{heroImage}": explanation');
  });
});

/**
 * A tag carrying nothing at all is prose and is no longer reported. One
 * carrying an attribute but no source this tool can read still is, because a
 * JSX spread and a sentence are the same shape here and only one of them
 * embeds anything. What told them apart was missing from the advice: "give the
 * tag a literal src" is not something the author of a sentence about
 * `<img loading=lazy>` can do, and an instruction nobody can follow is how a
 * gate gets switched off.
 */
describe('the remedy for a tag named in a sentence', () => {
  const PLAIN = 'Use <img loading="lazy"> for below-the-fold images.\n';
  const QUOTED = 'Use `<img loading="lazy">` for below-the-fold images.\n';

  it('offers backticks, not a literal src', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': PLAIN });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/FAIL <img>/);
    expect(r.stdout).toMatch(/wrap it\s+in backticks/);
  });

  it('has nothing left to say once the sentence is in backticks', () => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': QUOTED });
    const r = run(['lint', 'p.md'], dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/no images to check/);
  });
});

/**
 * A dependency writing to stderr on its own account lands past the escaping and
 * the line cap that make this output readable. One warning was contained; a
 * hundred of them are the same failure by volume, and frontmatter that uses a
 * collection as a map key emits one per key.
 */
describe('library warnings are contained by volume as well as by shape', () => {
  // yaml warns once per document, so the volume arrives one post at a time -
  // which is how a batch run over a directory of posts meets it.
  const POST = '---\n? [a, b]\n: value\n---\n\n# Post\n';
  const batch = (n: number): Record<string, string> => {
    const files: Record<string, string> = { 'evidence.config.json': CONFIG };
    for (let i = 0; i < n; i++) files[`p${i}.md`] = POST;
    return files;
  };
  const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i}.md`);

  it('routes them through this tool rather than through Node', () => {
    const dir = sandbox(batch(1));
    const r = run(['lint', ...names(1)], dir);
    expect(r.code).toBe(0);
    expect(r.stderr).toMatch(/^warning: Keys with collection values/m);
    expect(r.stderr).not.toMatch(/^\(node:\d+\)/m);
    expect(r.stderr).not.toMatch(/trace-warnings/);
  });

  it('caps them, and says that is what it did', () => {
    const dir = sandbox(batch(9));
    const r = run(['lint', ...names(9)], dir);
    const warnings = r.stderr.split('\n').filter((l) => l.startsWith('warning: '));
    expect(warnings).toHaveLength(5);
    expect(warnings[4]).toBe('warning: further warnings from this run are not shown');
  });

  it('still reaches a verdict on every post, and prints the census for each', () => {
    const dir = sandbox(batch(9));
    const r = run(['lint', ...names(9)], dir);
    expect(r.code).toBe(0);
    expect(r.stdout.split('\n').filter((l) => l === '  no images to check')).toHaveLength(9);
  });
});

/**
 * Advice that is not addressed to anything is advice about nothing. The blocks
 * used to print one after another with no line joining them to the failures
 * above, so a post carrying an uncaptured screenshot, an unreadable tag and an
 * inline image got three paragraphs and no way to tell which answered which.
 *
 * The `fix` block also opened on "rewrite it", with the declaration route eleven
 * lines below - and the commonest embed it is printed for, a src a bundler
 * resolves, is precisely the one that cannot be rewritten.
 */
describe('each remedy says which findings it answers', () => {
  const MIXED = [
    '![a](hand-made.png)',
    '',
    '<img src={hero} />',
    '',
    '![c](evidence/nope.png)',
  ].join('\n');

  const lintMixed = (): ReturnType<typeof run> => {
    const dir = sandbox({ 'evidence.config.json': CONFIG, 'p.md': `${MIXED}\n` });
    return run(['lint', 'p.md'], dir);
  };

  it('heads every remedy block with the refs it is for', () => {
    const r = lintMixed();
    expect(r.code).toBe(1);
    expect(r.stdout.split('\n').filter((l) => l === 'For:')).toHaveLength(3);
    expect(r.stdout).toMatch(/For:\n {2}hand-made\.png {2}\(line 1\)\nCapture it, or declare it/);
    expect(r.stdout).toMatch(/For:\n {2}evidence\/nope\.png {2}\(line 5\)\nAn image under the/);
    expect(r.stdout).toMatch(/For:\n {2}\{hero\} {2}\(line 3\)\nAn embed this tool could not read/);
  });

  it('opens the unreadable-embed advice on both routes, not on the impossible one', () => {
    const lines = lintMixed().stdout.split('\n');
    const at = lines.indexOf('An embed this tool could not read is reported rather than skipped. Either');
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe('rewrite it so it can be read, or declare what it claims.');
  });
});
