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

// Every other refusal in this tool names a fix. This one used to read "got
// string, expected object", which states the mismatch and leaves the author to
// invent the shape that would satisfy it.
const SHAPE_RULE =
  'expected one indented "path.png: explanation" or "path.png: decoration" line per image beneath it - or remove the images key, which is what a post declaring nothing needs';

function describeDeclarationIssue(issue: z.ZodIssue): string {
  if (issue.code === 'invalid_enum_value' && issue.received === 'evidence') return EVIDENCE_RULE;
  if (issue.path.length === 0 && issue.code === 'invalid_type') {
    return `got ${issue.received}, ${SHAPE_RULE}`;
  }
  return describeIssue(issue);
}

function describeDeclarationIssues(issues: readonly z.ZodIssue[]): string {
  return issues
    .map((issue) => `${issuePath(['images', ...issue.path])}  ${describeDeclarationIssue(issue)}`)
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

  // An `images:` key with nothing under it is YAML null, and it is exactly what
  // an author is left holding after copying the frontmatter block this tool
  // prints as a remedy and deleting the two example entries. The schema wanted
  // an object, so the whole post was refused - manifest-backed images included -
  // over a block that declares nothing, which is the same thing the post said
  // before the key was added. `images: {}` passed and a bare `cover_image:` was
  // tolerated, so this one key was uniquely unforgiving about a shape the tool
  // itself had taught.
  const images: unknown = doc.images;
  if (images === null || images === undefined) return new Map();

  const parsed = declarationSchema.safeParse(images);
  if (!parsed.success) throw new UserError(describeDeclarationIssues(parsed.error.issues));
  return new Map(Object.entries(parsed.data));
}
