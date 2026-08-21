import { existsSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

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
}

// Declarations are author-supplied, so they are validated rather than trusted.
// An unknown kind must fail loudly - "evidence" is not a value an author may
// assign, because that is the claim the manifest exists to back.
const declarationSchema = z.record(z.string(), z.enum(['explanation', 'decoration']));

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

export function parseDeclarations(markdown: string): Record<string, ImageKind> {
  const fm = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm?.[1]) return {};
  const doc: unknown = parseYaml(fm[1]);
  if (typeof doc !== 'object' || doc === null) return {};
  const images = (doc as Record<string, unknown>).images;
  if (images === undefined) return {};
  return declarationSchema.parse(images);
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

/**
 * The gate between capture and publish.
 *
 * The tool guarantees artifacts on disk are real. It guarantees nothing about
 * what an author drops into a post - which is exactly how the fabricated
 * screenshots got embedded. So every image in a post must either carry a
 * manifest, or be declared as explanation or decoration by the author.
 *
 * Silence is not a pass. An undeclared image with no manifest fails.
 */
export function lintPost(postPath: string, repoRoot: string, evidenceDir = 'evidence'): LintResult {
  const markdown = readFileSync(postPath, 'utf8');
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
