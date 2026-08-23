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
  fix: [
    'An embed this tool could not read has to be rewritten before it can be checked:',
    'give the tag a literal src, define the [label]: the image points at, or put a',
    'path containing spaces in <angle brackets>.',
    'If you were naming a tag in a sentence rather than embedding anything, wrap it',
    'in backticks - "use <img loading=lazy>" is a tag to a renderer, and telling you',
    'to give your own sentence a src is advice nobody can follow.',
    'Some cannot be rewritten - an imported binding is the only form next/image',
    'optimises, and a bundler, not this tool, decides what it resolves to. Declare',
    'those in frontmatter under the ref exactly as it is printed above, braces and',
    'all:',
    '  images:',
    '    "{heroImage}": explanation',
  ],
};

/** On the same stream as the findings, or half of the output means nothing. */
export function printRemedies(findings: readonly ImageFinding[]): void {
  for (const [remedy, advice] of Object.entries(ADVICE)) {
    if (advice.length > 0 && findings.some((f) => f.remedy === remedy)) {
      for (const line of advice) out(line);
    }
  }
}

/**
 * "Neither captured nor declared" was printed over every failure, including the
 * ones where the tool could not read the embed at all - for which capturing and
 * declaring are both beside the point, and neither is what the finding said.
 */
export function summarize(findings: readonly ImageFinding[]): string {
  const unreadable = findings.filter((f) => f.remedy === 'fix').length;
  const unbacked = findings.length - unreadable;
  const parts: string[] = [];
  if (unbacked > 0) parts.push(`${plural(unbacked, 'image')} neither captured nor declared`);
  if (unreadable > 0) parts.push(`${plural(unreadable, 'image')} this tool could not read`);
  return `${parts.join(', ')}.`;
}
