import { existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { UserError, describeIssue, describeThrown, issuePath, readTextFile } from './errors';

export type ImageKind = 'evidence' | 'explanation' | 'decoration';

export interface ImageFinding {
  ref: string;
  kind: ImageKind | 'undeclared';
  ok: boolean;
  reason: string;
}

export interface LintResult {
  post: string;
  findings: ImageFinding[];
  ok: boolean;
  /**
   * Set when the post could not be linted at all: unreadable file, broken
   * frontmatter, a declaration the schema rejects. Separate from findings
   * because there is no image ref to hang it on - the declarations are read
   * before the refs are - and because one bad post must not decide the verdict
   * on every other post in the same run.
   */
  problem?: string;
}

// Declarations are author-supplied, so they are validated rather than trusted.
// An unknown kind must fail loudly - "evidence" is not a value an author may
// assign, because that is the claim the manifest exists to back.
const declarationSchema = z.record(z.string(), z.enum(['explanation', 'decoration']));

// "evidence" is the one rejected value worth explaining rather than merely
// refusing. It is what an author reaches for when the image really is a
// captured run, so the rule, not the rejection, is what they are missing.
const EVIDENCE_RULE =
  'got "evidence" - only explanation or decoration may be declared; a manifest is what proves an image is evidence, so an image with one needs no declaration';

/** Markdown image syntax plus the `cover_image:` frontmatter key dev.to uses. */
export function extractImages(markdown: string): string[] {
  const refs = new Set<string>();

  for (const m of markdown.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)) {
    if (m[1]) refs.add(m[1]);
  }
  for (const m of markdown.matchAll(/^cover_image:\s*(\S+)\s*$/gm)) {
    if (m[1]) refs.add(m[1].replace(/^["']|["']$/g, ''));
  }
  return [...refs];
}

function describeDeclarationIssues(issues: readonly z.ZodIssue[]): string {
  return issues
    .map((issue) => {
      const at = issuePath(['images', ...issue.path]);
      const bad = issue.code === 'invalid_enum_value' && issue.received === 'evidence';
      return `${at}  ${bad ? EVIDENCE_RULE : describeIssue(issue)}`;
    })
    .join('\n');
}

/**
 * yaml counts lines from the start of the block it was handed; the author is
 * looking at the whole post. The block always begins on line 2, because the
 * frontmatter pattern anchors the opening fence to line 1 - so a line number
 * left as yaml reported it would point one line short of the mistake.
 */
function relocate(message: string): string {
  return message.replace(/\bline (\d+)/, (_match, n: string) => `line ${Number(n) + 1}`);
}

export function parseDeclarations(markdown: string): Record<string, ImageKind> {
  const fm = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm?.[1]) return {};

  let doc: unknown;
  try {
    doc = parseYaml(fm[1]);
  } catch (e) {
    // Only yaml's first line names the problem; below it is a caret excerpt
    // that does not survive being indented under a FAIL line. The colon that
    // introduces that excerpt goes with it, or the message hangs mid-sentence.
    const [why = ''] = describeThrown(e).split('\n');
    throw new UserError(`frontmatter is not valid YAML - ${relocate(why.replace(/:$/, ''))}`);
  }

  if (typeof doc !== 'object' || doc === null) return {};
  if (!('images' in doc)) return {};

  const parsed = declarationSchema.safeParse(doc.images);
  if (!parsed.success) throw new UserError(describeDeclarationIssues(parsed.error.issues));
  return parsed.data;
}

/**
 * A published image may be referenced by a raw.githubusercontent URL rather
 * than a path, which is how the fabricated screenshots were embedded. Both
 * forms have to resolve to the same file, or the gate is trivially bypassed by
 * switching to the URL form.
 */
export function resolveToEvidence(ref: string, evidenceDir: string): string | null {
  const marker = `/${evidenceDir}/`;
  const idx = ref.indexOf(marker);
  if (idx !== -1) return join(evidenceDir, basename(ref.slice(idx + marker.length)));
  if (ref.startsWith(`${evidenceDir}/`) || ref.startsWith(`./${evidenceDir}/`)) {
    return join(evidenceDir, basename(ref));
  }
  return null;
}

function inspectPost(postPath: string, repoRoot: string, evidenceDir: string): LintResult {
  const markdown = readTextFile(postPath);
  const declared = parseDeclarations(markdown);
  const findings: ImageFinding[] = [];

  for (const ref of extractImages(markdown)) {
    const evidencePath = resolveToEvidence(ref, evidenceDir);

    if (evidencePath) {
      const manifest = join(repoRoot, evidencePath.replace(/\.[^.]+$/, '.json'));
      if (existsSync(manifest)) {
        findings.push({ ref, kind: 'evidence', ok: true, reason: 'manifest present' });
      } else {
        findings.push({
          ref,
          kind: 'undeclared',
          ok: false,
          reason: `looks like evidence but has no manifest at ${evidencePath.replace(/\.[^.]+$/, '.json')}`,
        });
      }
      continue;
    }

    const kind = declared[ref] ?? declared[basename(ref)];
    if (kind) {
      findings.push({ ref, kind, ok: true, reason: `declared ${kind}` });
    } else {
      findings.push({
        ref,
        kind: 'undeclared',
        ok: false,
        reason: 'no manifest and not declared as explanation or decoration',
      });
    }
  }

  return { post: postPath, findings, ok: findings.every((f) => f.ok) };
}

/**
 * The gate between capture and publish.
 *
 * The tool guarantees artifacts on disk are real. It guarantees nothing about
 * what an author drops into a post - which is exactly how the fabricated
 * screenshots got embedded. So every image in a post must either carry a
 * manifest, or be declared as explanation or decoration by the author.
 *
 * Silence is not a pass. An undeclared image with no manifest fails.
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
