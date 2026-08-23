import { createHash } from 'node:crypto';
import type { ImageRef } from './ref';

const DATA_URI = /^data:([^,;]*)/i;
const DIGEST_CHARS = 8;

/**
 * An inline image, named by what it is rather than by where it lives.
 *
 * A `data:` URI carries its own bytes. It references no file, so no manifest can
 * ever back it, and the destination a post writes for it is the image itself -
 * three hundred characters of base64 that no author can be asked to copy into a
 * declaration key. Printed whole it also buried the finding it belonged to.
 *
 * So the ref is rewritten to the media type plus a short digest of the URI. That
 * keeps the one property the rest of the tool needs from a destination: two
 * different inline images are two destinations, and the same icon embedded twice
 * is one - which is what the census counts and says out loud. The digest is
 * copied off the FAIL line the same way a computed `src` already is.
 */
export function shortenDataUri(ref: ImageRef): ImageRef {
  const m = DATA_URI.exec(ref.ref);
  if (m === null) return ref;
  const digest = createHash('sha256').update(ref.ref).digest('hex').slice(0, DIGEST_CHARS);
  return { ...ref, ref: `data:${m[1] ?? ''};sha256-${digest}` };
}

export const isDataUri = (ref: string): boolean => DATA_URI.test(ref);
