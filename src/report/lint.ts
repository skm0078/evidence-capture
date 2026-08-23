import type { Census, ImageFinding, LintResult, Remedy } from '../lint';
import { indent, out, safeValue } from './emit';

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * Printed on every verdict, pass or fail. A pass is a statement about what was
 * examined - the encoding it was read as, how much of it there was, and where
 * every image ref went - because "no output" and "nothing found" used to look
 * the same, and one of them meant the file was never parsed.
 */
function printCensus(c: Census): void {
  out(`  utf-8, ${plural(c.lineCount, 'line')}, frontmatter ${c.frontmatter ? 'present' : 'absent'}`);
  if (c.total === 0) out('  no images to check');
  else {
    out(
      `  ${plural(c.total, 'image')}: ${c.withManifest} with manifest, ${c.declared} declared, ${c.failing} failing`,
    );
  }
  // One line per destination, so a destination embedded twice is one finding.
  // Said out loud, because the count above it is a count of destinations and it
  // is printed under the word "images".
  if (c.repeats > 0) {
    const verb = c.repeats === 1 ? 'points' : 'point';
    out(`  ${plural(c.repeats, 'further embed')} ${verb} at a destination already listed`);
  }
  out(
    `  ${plural(c.fenceCount, 'code fence')}, ${plural(c.ignoredInCode, 'image ref')} inside code ignored`,
  );
}

export function printPost(r: LintResult): void {
  out(r.post);
  if (r.census !== undefined) printCensus(r.census);
  for (const f of r.findings) {
    out(`${f.ok ? '  ok  ' : '  FAIL'} ${safeValue(f.ref)}  (line ${f.line})\n${indent(f.reason)}`);
  }
}

/**
 * Keyed by the whole `Remedy` union, so a remedy added later cannot be given out
 * with no advice attached. `fix` reached the findings without an arm here and
 * printed nothing at all, because the parameter had been widened to `string` at
 * the call site - which is exactly where the compiler would otherwise have said
 * so.
 */
const ADVICE: Record<Remedy, readonly string[]> = {
  none: [],
  declare: [
    'Capture it, or declare it in frontmatter:',
    '  images:',
    '    "diagram.png": explanation   # a diagram, not a real run',
    '    "hero.jpg": decoration       # claims nothing',
  ],
  capture: [
    'An image under the evidence directory needs a captured manifest.',
    'Run: evidence capture   (or move the image out of that directory)',
  ],
  // Two routes, both stated before either is detailed. The block used to open on
  // "rewrite it", with the declaration route eleven lines below - so the reader
  // whose embed cannot be rewritten at all, which is the commonest case here,
  // was told first to do the one thing that is impossible for it.
  fix: [
    'An embed this tool could not read is reported rather than skipped. Either',
    'rewrite it so it can be read, or declare what it claims.',
    'To rewrite: give the tag a literal src, give an empty destination a path,',
    'define the [label]: the image points at, or put a path containing spaces in',
    '<angle brackets> - or write each of its spaces as %20.',
    'To declare: use the ref exactly as printed above, braces and all. This is the',
    'only route for an embed that cannot be rewritten - an imported binding is the',
    'one form next/image optimises, and a bundler, not this tool, decides what it',
    'resolves to:',
    '  images:',
    '    "{heroImage}": explanation',
    'If you were naming a tag in a sentence rather than embedding anything, wrap it',
    'in backticks - "use <img loading=lazy>" is a tag to a renderer, and telling you',
    'to give your own sentence a src is advice nobody can follow.',
  ],
  inline: [
    'Inline image data carries its own bytes, so there is no file to capture and',
    'no manifest that could back it. Declare what it claims, under the ref exactly',
    'as printed above - the digest stands for the bytes, so it changes when they do:',
    '  images:',
    '    "data:image/png;sha256-0123abcd": decoration',
  ],
};

/**
 * A few named refs, one per line, rather than all of them run together.
 *
 * The refs are already listed in full above; this list exists only to bind a
 * block of advice to the failures it answers. A post embedding several
 * raw.githubusercontent URLs put four of them on one line and ran past the line
 * cap mid-URL, so the header meant to say which findings these were ended in an
 * ellipsis instead.
 */
const MAX_NAMED = 4;

function printAddressees(findings: readonly ImageFinding[]): void {
  const elide = findings.length > MAX_NAMED + 1;
  const named = elide ? findings.slice(0, MAX_NAMED) : findings;
  out('For:');
  for (const f of named) out(`  ${safeValue(f.ref)}  (line ${f.line})`);
  if (elide) out(`  and ${plural(findings.length - named.length, 'other')}`);
}

/**
 * On the same stream as the findings, or half of the output means nothing.
 *
 * Each block says which failures it answers. They used to print one after
 * another with nothing joining them to anything, so a post with an uncaptured
 * screenshot and an unreadable tag got two paragraphs of advice and no way to
 * tell which paragraph was about which.
 */
export function printRemedies(findings: readonly ImageFinding[]): void {
  let printed = false;
  for (const [remedy, advice] of Object.entries(ADVICE)) {
    const answered = findings.filter((f) => f.remedy === remedy);
    if (advice.length === 0 || answered.length === 0) continue;
    if (printed) out('');
    printed = true;
    printAddressees(answered);
    for (const line of advice) out(line);
  }
}

/**
 * "Neither captured nor declared" was printed over every failure, including the
 * ones where the tool could not read the embed at all - for which capturing and
 * declaring are both beside the point, and neither is what the finding said.
 */
export function summarize(findings: readonly ImageFinding[]): string {
  const unreadable = findings.filter((f) => f.remedy === 'fix').length;
  const inline = findings.filter((f) => f.remedy === 'inline').length;
  const unbacked = findings.length - unreadable - inline;
  const parts: string[] = [];
  if (unbacked > 0) parts.push(`${plural(unbacked, 'image')} neither captured nor declared`);
  // Never "not captured": there is nothing there to capture.
  if (inline > 0) parts.push(`${plural(inline, 'inline image')} not declared`);
  if (unreadable > 0) parts.push(`${plural(unreadable, 'image')} this tool could not read`);
  return `${parts.join(', ')}.`;
}
