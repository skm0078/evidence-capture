import { checkRef, type ImageFinding } from './check';
import { UserError } from './errors';
import { declarationsFrom } from './read/declarations';
import { readFrontmatter } from './read/frontmatter';
import { scanPost } from './scan';
import { readTextFile } from './sys/files';

export type { ImageKind } from './read/declarations';
export type { ImageFinding, Remedy } from './check';

/**
 * What the gate examined, printed on every verdict.
 *
 * "Zero images because the file was mojibake", "zero images because the syntax
 * was invisible" and "zero images because there are none" used to render
 * identically, as one filename line. A census cannot be reached without a
 * successful decode and a completed scan, which is what makes a pass a positive
 * statement rather than an absence of complaints.
 */
export interface Census {
  lineCount: number;
  frontmatter: boolean;
  /** Distinct destinations, which is what `findings` reports one line each for. */
  total: number;
  withManifest: number;
  declared: number;
  failing: number;
  /** Embeds beyond the first of a destination already counted in `total`. */
  repeats: number;
  fenceCount: number;
  ignoredInCode: number;
}

export interface LintResult {
  post: string;
  findings: ImageFinding[];
  ok: boolean;
  census?: Census;
  /**
   * Set when the post could not be linted at all: bytes that are not text,
   * structure this tool refuses to guess at, a declaration the schema rejects.
   * Separate from findings because there is no image ref to hang it on, and
   * because one bad post must not decide the verdict on every other post in the
   * same run.
   */
  problem?: string;
}

/**
 * Every ref lands in exactly one bucket and the buckets have to sum. The old
 * verdict was `findings.every(ok)`, which is vacuously true on an empty array -
 * so a file that was never parsed reported green. Counting instead of trusting
 * an empty list is what stops a future quiet `continue` from reopening that.
 */
function census(findings: ImageFinding[], scan: ReturnType<typeof scanPost>, fm: boolean): Census {
  const withManifest = findings.filter((f) => f.ok && f.kind === 'evidence').length;
  const declared = findings.filter((f) => f.ok && f.kind !== 'evidence').length;
  const failing = findings.filter((f) => !f.ok).length;

  if (findings.length !== scan.refs.length || withManifest + declared + failing !== findings.length) {
    throw new Error('image refs were lost between scanning and reporting');
  }

  return {
    lineCount: scan.lineCount,
    frontmatter: fm,
    total: findings.length,
    withManifest,
    declared,
    failing,
    repeats: scan.repeats,
    fenceCount: scan.fenceCount,
    ignoredInCode: scan.ignoredInCode,
  };
}

function inspectPost(postPath: string, repoRoot: string, evidenceDir: string): LintResult {
  const markdown = readTextFile(postPath);
  const frontmatter = readFrontmatter(markdown);
  const declared = declarationsFrom(frontmatter.doc);
  const scan = scanPost(markdown, frontmatter);

  const findings = scan.refs.map((ref) => checkRef(ref, repoRoot, evidenceDir, declared));
  const counted = census(findings, scan, frontmatter.present);

  return { post: postPath, findings, ok: counted.failing === 0, census: counted };
}

/**
 * The gate between capture and publish.
 *
 * The tool guarantees artifacts on disk are real. It guarantees nothing about
 * what an author drops into a post - which is exactly how the fabricated
 * screenshots got embedded. So every image in a post must either carry a
 * manifest, or be declared as explanation or decoration by the author.
 *
 * Silence is not a pass. An undeclared image with no manifest fails, and a post
 * the tool could not read is a refusal, not a clean bill of health.
 *
 * A post that cannot be read or whose declarations are rejected comes back as a
 * failed result rather than a throw. Anything else is a fault in this tool, not
 * in the post, so it is left to reach the entry point unaltered.
 */
export function lintPost(postPath: string, repoRoot: string, evidenceDir = 'evidence'): LintResult {
  try {
    return inspectPost(postPath, repoRoot, evidenceDir);
  } catch (e) {
    if (e instanceof UserError) {
      return { post: postPath, findings: [], ok: false, problem: e.message };
    }
    throw e;
  }
}
