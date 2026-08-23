import type { Frontmatter } from '../read/frontmatter';
import { coverImage } from '../read/frontmatter';
import { shortenDataUri } from './data-uri';
import { scanImages } from './images';
import { maskNonProse } from './mask';
import { lineAt, type ImageRef } from './ref';

export interface ScanResult {
  /** One per distinct destination, in the order the post reaches them. */
  refs: ImageRef[];
  /** Embeds dropped by `refs` because that destination is already listed. */
  repeats: number;
  /** Refs found inside code or comments. Counted and printed, never silently dropped. */
  ignoredInCode: number;
  fenceCount: number;
  lineCount: number;
}

function countLines(text: string): number {
  if (text === '') return 0;
  const newlines = text.split('\n').length - 1;
  return text.endsWith('\n') ? newlines : newlines + 1;
}

interface Deduped {
  refs: ImageRef[];
  repeats: number;
}

/**
 * A ref is deduplicated by what it points at, which is what the old `Set` did
 * and what keeps a cover image that repeats in the body from being reported
 * twice. Refs the tool could not resolve carry their reason into the key, so two
 * different problems on the same line never collapse into one.
 *
 * What it drops is returned rather than discarded. The same destination embedded
 * on two lines is two tags, and a census that called that "1 image" was counting
 * destinations while saying images - a small lie in the one line of output whose
 * whole job is to state what was examined.
 */
function dedupe(refs: ImageRef[]): Deduped {
  const seen = new Set<string>();
  const out: ImageRef[] = [];
  let repeats = 0;
  for (const r of refs) {
    const key = JSON.stringify([r.ref, r.problem]);
    if (seen.has(key)) {
      repeats++;
      continue;
    }
    seen.add(key);
    out.push(r);
  }
  return { refs: out, repeats };
}

function coverRef(text: string, fm: Frontmatter): ImageRef[] {
  const cover = coverImage(fm.doc);
  if (cover === null) return [];
  const at = text.slice(0, fm.endOffset).search(/^cover_image\s*:/m);
  return [{ ref: cover, line: at === -1 ? 1 : lineAt(text, at) }];
}

/**
 * The one deliberate blind spot in the gate is code and comments, and it is made
 * safe by being counted rather than assumed: whatever is skipped is reported as
 * a number on every run, so "the post has no images" can never mean "the scanner
 * quietly threw some away".
 */
export function scanPost(text: string, fm: Frontmatter): ScanResult {
  const { visible, hidden, literal, fenceCount } = maskNonProse(text, fm.endOffset);
  const shown = scanImages(visible, literal);

  // Shortened before deduplication, so two embeds of the same inline image
  // collapse the way two embeds of the same filename do.
  const named = [...coverRef(text, fm), ...shown.refs].map(shortenDataUri);
  const found = dedupe(named);
  // Sorted by line so the report reads down the post the way the author does.
  const refs = found.refs.sort((a, b) => a.line - b.line);

  // Not deduplicated: this is the number the reader weighs a quiet pass against,
  // so it counts occurrences rather than destinations.
  const skipped = [...shown.inert, ...scanImages(hidden).refs];

  return {
    refs,
    repeats: found.repeats,
    ignoredInCode: skipped.length,
    fenceCount,
    lineCount: countLines(text),
  };
}
