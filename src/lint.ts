import { join, posix } from 'node:path';
import { UserError } from './errors';
import { readManifest } from './manifest';
import { declarationsFrom, type ImageKind } from './read/declarations';
import { readFrontmatter } from './read/frontmatter';
import { manifestFor, resolveToEvidence, stripLocation } from './resolve';
import { scanPost } from './scan';
import type { ImageRef } from './scan/ref';
import { probe, readTextFile } from './sys/files';

export type { ImageKind } from './read/declarations';

/**
 * A failure carries what would fix it. Telling an author to declare an image in
 * frontmatter is wrong advice for one that lives under the evidence directory:
 * the only remedy there is to capture it or move it, and a gate that gives an
 * unfollowable instruction is a gate that gets switched off.
 */
export type Remedy = 'none' | 'declare' | 'capture' | 'fix';

export interface ImageFinding {
  ref: string;
  line: number;
  kind: ImageKind | 'undeclared';
  ok: boolean;
  reason: string;
  remedy: Remedy;
}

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
  total: number;
  withManifest: number;
  declared: number;
  failing: number;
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
 * The manifest is opened and validated, not merely counted.
 *
 * A presence check alone meant `touch evidence/anything.json` passed the gate,
 * with no captured run and no image on disk behind it - which falsifies the one
 * claim this tool makes. A failure here is a finding rather than a throw, so a
 * single unreadable manifest cannot take down the verdict on the rest of the
 * post.
 */
function checkEvidence(ref: ImageRef, repoRoot: string, evidencePath: string): ImageFinding {
  const base = {
    ref: ref.ref,
    line: ref.line,
    kind: 'undeclared' as const,
    ok: false,
    remedy: 'capture' as const,
  };
  const manifestPath = manifestFor(evidencePath);
  const presence = probe(join(repoRoot, manifestPath));

  if (presence === 'absent') {
    return { ...base, reason: `looks like evidence but has no manifest at ${manifestPath}` };
  }
  if (presence === 'unreadable') {
    return { ...base, reason: `its manifest at ${manifestPath} exists but cannot be read` };
  }

  try {
    readManifest(join(repoRoot, manifestPath));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { ...base, reason: `its manifest at ${manifestPath} is not a valid manifest` };
  }

  if (probe(join(repoRoot, evidencePath)) !== 'present') {
    return { ...base, reason: `its manifest at ${manifestPath} exists but ${evidencePath} does not` };
  }
  return {
    ref: ref.ref,
    line: ref.line,
    kind: 'evidence',
    ok: true,
    reason: 'manifest present',
    remedy: 'none',
  };
}

function checkRef(
  ref: ImageRef,
  repoRoot: string,
  evidenceDir: string,
  declared: Map<string, ImageKind>,
): ImageFinding {
  // An embed this tool could not resolve is reported, never skipped: a source
  // computed at build time or a reference label with no definition is precisely
  // a case where the gate must say it cannot check, rather than stay quiet.
  if (ref.problem !== undefined) {
    return {
      ref: ref.ref,
      line: ref.line,
      kind: 'undeclared',
      ok: false,
      reason: ref.problem,
      remedy: 'fix',
    };
  }

  const evidencePath = resolveToEvidence(ref.ref, evidenceDir);
  if (evidencePath !== null) return checkEvidence(ref, repoRoot, evidencePath);

  // A declaration is matched against the path a reader fetches, so `hero.jpg`
  // still covers `hero.jpg?v=2`.
  const path = stripLocation(ref.ref);
  const kind = declared.get(ref.ref) ?? declared.get(path) ?? declared.get(posix.basename(path));
  if (kind !== undefined) {
    return {
      ref: ref.ref,
      line: ref.line,
      kind,
      ok: true,
      reason: `declared ${kind}`,
      remedy: 'none',
    };
  }
  return {
    ref: ref.ref,
    line: ref.line,
    kind: 'undeclared',
    ok: false,
    reason: 'no manifest and not declared as explanation or decoration',
    remedy: 'declare',
  };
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
