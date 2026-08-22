import { UserError } from '../errors';
import { findBlocks } from './blocks';
import { toLines } from './lines';
import type { Span } from './ref';

export interface Masked {
  /** The post with code and comments blanked out. Offsets and lines are intact. */
  visible: string;
  /** The inverse: only what was blanked. Scanned solely to count what was skipped. */
  hidden: string;
  /** Ranges of `visible` where markdown is inert but a browser still reads tags. */
  literal: Span[];
  fenceCount: number;
}

const BLANK = ' ';

/**
 * Blanking rather than deleting is what lets a finding carry a line number the
 * author can act on: every offset in the masked text still matches the file.
 */
function render(text: string, masked: Uint8Array, wantMasked: boolean): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    if (ch === '\n') out += ch;
    else out += (masked[i] === 1) === wantMasked ? ch : BLANK;
  }
  return out;
}

function blank(masked: Uint8Array, from: number, to: number): void {
  for (let i = from; i < to && i < masked.length; i++) masked[i] = 1;
}

/**
 * Backtick runs are matched by length and only within one line.
 *
 * CommonMark lets a code span cross a line break, and this deliberately does
 * not. The trade is not symmetric: refusing to cross means an image written
 * inside a code span that straddles two lines is reported, and the author fixes
 * it by putting the span on one line. Crossing means a stray backtick pairs with
 * another one several lines away and blanks whatever is between them - which is
 * an embed the gate then never sees, and no remedy the author can be offered.
 * The first error is a nuisance with a way out; the second is the failure this
 * tool exists to prevent.
 */
function maskCodeSpans(text: string, masked: Uint8Array): void {
  for (const line of toLines(text)) {
    let i = 0;
    while (i < line.text.length) {
      if (line.text[i] !== '`' || masked[line.start + i] === 1) {
        i++;
        continue;
      }
      let openEnd = i;
      while (line.text[openEnd] === '`') openEnd++;
      const runLength = openEnd - i;

      let j = openEnd;
      let closeStart = -1;
      while (j < line.text.length) {
        if (line.text[j] !== '`') {
          j++;
          continue;
        }
        let runEnd = j;
        while (line.text[runEnd] === '`') runEnd++;
        if (runEnd - j === runLength) {
          closeStart = runEnd;
          break;
        }
        j = runEnd;
      }

      // An unmatched run is literal text, so what follows it stays visible.
      if (closeStart === -1) {
        i = openEnd;
        continue;
      }
      blank(masked, line.start + i, line.start + closeStart);
      i = closeStart;
    }
  }
}

/** A commented-out image is not an embed on any platform this tool targets. */
function maskComments(text: string, masked: Uint8Array): void {
  const visible = render(text, masked, false);
  let from = 0;
  for (;;) {
    const open = visible.indexOf('<!--', from);
    if (open === -1) return;
    const close = visible.indexOf('-->', open + 4);
    if (close === -1) {
      const line = visible.slice(0, open).split('\n').length;
      throw new UserError(
        `an HTML comment opens on line ${line} and is never closed - this tool cannot tell comment from prose below it`,
      );
    }
    blank(masked, open, close + 3);
    from = close + 3;
  }
}

/**
 * `bodyStart` blanks the frontmatter block: it is YAML, not markdown, and an
 * image path inside a description string is not an embed.
 */
export function maskNonProse(text: string, bodyStart: number): Masked {
  const masked = new Uint8Array(text.length);
  blank(masked, 0, bodyStart);

  // Blank the frontmatter before block detection, not after: a bare ``` or a
  // <pre inside a YAML block scalar would otherwise open a fence that swallows
  // real prose below it. Newlines are kept so line numbers stay true.
  const body = text.slice(0, bodyStart).replace(/[^\n]/g, ' ') + text.slice(bodyStart);
  const { opaque, literal, fenceCount } = findBlocks(toLines(body));
  for (const [from, to] of opaque) blank(masked, from, to);

  maskCodeSpans(text, masked);
  maskComments(text, masked);

  // The frontmatter is excluded from `hidden` too: it is reported by the
  // frontmatter reader, not counted as prose this tool chose to skip.
  const hiddenMask = masked.slice();
  for (let i = 0; i < bodyStart && i < hiddenMask.length; i++) hiddenMask[i] = 0;

  return {
    visible: render(text, masked, false),
    hidden: render(text, hiddenMask, true),
    literal,
    fenceCount,
  };
}
