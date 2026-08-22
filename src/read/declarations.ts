import { z } from 'zod';
import { UserError, describeIssue, issuePath } from '../errors';

export type ImageKind = 'evidence' | 'explanation' | 'decoration';

// Declarations are author-supplied, so they are validated rather than trusted.
// An unknown kind must fail loudly - "evidence" is not a value an author may
// assign, because that is the claim the manifest exists to back.
const declarationSchema = z.record(z.string(), z.enum(['explanation', 'decoration']));

// "evidence" is the one rejected value worth explaining rather than merely
// refusing. It is what an author reaches for when the image really is a
// captured run, so the rule, not the rejection, is what they are missing.
const EVIDENCE_RULE =
  'got "evidence" - only explanation or decoration may be declared; a manifest is what proves an image is evidence, so an image with one needs no declaration';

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
 * A Map, not a plain object.
 *
 * These keys are filenames an author typed, and `declared[ref]` on an object
 * reaches Object.prototype for them: an image called `constructor` or
 * `toString` resolved to an inherited function, which is truthy, so it passed
 * the gate - and the finding it produced carried a `kind` that was a function
 * rather than a kind, which JSON.stringify then dropped entirely. A Map makes
 * "author data, not properties" legible at the call site instead of depending on
 * everyone remembering a guard.
 */
export function declarationsFrom(doc: unknown): Map<string, ImageKind> {
  if (typeof doc !== 'object' || doc === null || !('images' in doc)) return new Map();

  const parsed = declarationSchema.safeParse(doc.images);
  if (!parsed.success) throw new UserError(describeDeclarationIssues(parsed.error.issues));
  return new Map(Object.entries(parsed.data));
}
