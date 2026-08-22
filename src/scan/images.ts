import { pictureRanges, readTagAt } from './html';
import { nextImageStart, readDefinitions, readImageAt } from './markdown';
import { inSpan, type ImageRef, type Span } from './ref';

export interface ImageScan {
  refs: ImageRef[];
  /** Markdown images inside an HTML block, where no renderer processes them. */
  inert: ImageRef[];
}

/**
 * One left-to-right walk over both syntaxes.
 *
 * They used to run as two independent passes over the same text, and each read
 * the other's insides as prose: `alt="![shot](fabricated.png)"` produced a
 * finding naming an image the post does not embed, and an `<img>` written inside
 * a markdown alt text - where a renderer contributes it to nothing - produced a
 * second one. Whichever token opens first wins here, which is the order a
 * renderer resolves them in, and neither can reach inside the other.
 */
export function scanImages(text: string, literal: readonly Span[] = []): ImageScan {
  const defs = readDefinitions(text);
  const pictures = pictureRanges(text);
  const refs: ImageRef[] = [];
  const inert: ImageRef[] = [];
  let i = 0;

  while (i < text.length) {
    const bang = nextImageStart(text, i);
    const tagOpen = text.indexOf('<', i);
    if (bang === -1 && tagOpen === -1) break;

    if (tagOpen === -1 || (bang !== -1 && bang < tagOpen)) {
      const image = readImageAt(text, bang, defs);
      if (image === null) {
        i = bang + 2;
        continue;
      }
      if (inSpan(literal, bang)) {
        // Counted, not reported: inside an HTML block this is literal text. The
        // walk resumes just past the `![` rather than past the whole image,
        // because a tag written within it does still render.
        inert.push(image.ref);
        i = bang + 2;
        continue;
      }
      refs.push(image.ref);
      i = image.end;
      continue;
    }

    const tag = readTagAt(text, tagOpen, pictures);
    if (tag === null) {
      i = tagOpen + 1;
      continue;
    }
    refs.push(...tag.refs);
    i = tag.end;
  }

  return { refs, inert };
}
