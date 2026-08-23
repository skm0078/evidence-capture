import { UserError } from '../errors';
import { findBlocks, isHeading, opensNewBlock } from './blocks';
import { tagRanges } from './html';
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

const anyMasked = (masked: Uint8Array, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (masked[i] === 1) return true;
  return false;
};

/**
 * Unbroken runs of prose lines, which is as far as a code span may reach.
 *
 * A blank line ends the block a renderer parses inlines within, so no code span
 * can cross one. Nor can one cross into a new list item, a heading, or a change
 * of block-quote depth - each of those is a block of its own. A line that is
 * already masked ends a run too: a backtick inside a fence must never pair with
 * one outside it.
 */
function proseRuns(text: string, masked: Uint8Array): Span[] {
  const runs: Span[] = [];
  let from = -1;
  let to = -1;
  let quote = 0;
  const close = (): void => {
    if (from !== -1) runs.push([from, to]);
    from = -1;
  };

  for (const line of toLines(text)) {
    const stop = Math.min(line.end, text.length);
    if (line.blank || anyMasked(masked, line.start, stop)) {
      close();
      continue;
    }
    if (from !== -1 && (line.quote !== quote || opensNewBlock(line))) close();
    if (from === -1) {
      from = line.start;
      quote = line.quote;
    }
    to = stop;
    if (isHeading(line)) close();
  }
  close();
  return runs;
}

/**
 * The same text with every backtick inside a tag replaced by a space, so the
 * pass below cannot see one. A backtick in an attribute value is part of the
 * value; only a renderer's inline parser makes a code span, and it never looks
 * inside a tag. Character for character, so every offset still lines up with the
 * file.
 */
function outsideTags(text: string, masked: Uint8Array): string {
  const tags = tagRanges(render(text, masked, false));
  let out = '';
  let at = 0;
  for (const [from, to] of tags) {
    out += text.slice(at, from) + text.slice(from, to).replace(/`/g, BLANK);
    at = to;
  }
  return out + text.slice(at);
}

/** The end of the next backtick run of exactly `length` before `to`, or -1. */
function closingRun(text: string, from: number, to: number, length: number): number {
  let i = from;
  while (i < to) {
    if (text[i] !== '`') {
      i++;
      continue;
    }
    let end = i;
    while (end < to && text[end] === '`') end++;
    if (end - i === length) return end;
    i = end;
  }
  return -1;
}

/**
 * Backtick runs are matched by length, within one run of prose lines.
 *
 * This used to pair within a single line, which is not what CommonMark says: a
 * code span may cross a hard wrap. The cost was a phantom - a wrapped span was
 * read as document prose, and the image syntax inside it became a FAIL naming a
 * file the post does not embed, with a printed remedy that would have had the
 * author declare a file that does not exist.
 *
 * The fear that bought the line rule was a stray backtick pairing with another
 * "several lines away" and blanking an embed in between. A blank line is the
 * bound that answers it: a renderer parses inlines one block at a time, so a
 * span that reaches past a blank line is one no renderer would form either. And
 * whatever is blanked here is still scanned and counted as ignored, so the trade
 * is visible on every run rather than silent.
 */
function maskCodeSpans(text: string, masked: Uint8Array): void {
  const delimiters = outsideTags(text, masked);
  for (const [runStart, runEnd] of proseRuns(text, masked)) {
    let i = runStart;
    while (i < runEnd) {
      if (delimiters[i] !== '`') {
        i++;
        continue;
      }
      let openEnd = i;
      while (openEnd < runEnd && delimiters[openEnd] === '`') openEnd++;
      const closeStart = closingRun(delimiters, openEnd, runEnd, openEnd - i);

      // An unmatched run is literal text, so what follows it stays visible.
      if (closeStart === -1) {
        i = openEnd;
        continue;
      }
      blank(masked, i, closeStart);
      i = closeStart;
    }
  }
}

/** Nothing but whitespace and block-quote markers before it on its own line. */
function opensLine(text: string, at: number): boolean {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  return /^[ \t>]*$/.test(text.slice(start, at));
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
      // Where it sits decides what it is. Beginning a line, `<!--` opens an HTML
      // block that runs to the end of the document, and with no closer anywhere
      // this tool genuinely cannot tell comment from prose below it. Mid-line it
      // is inline raw HTML instead, and inline raw HTML with no closer is not
      // markup at all - a renderer publishes the characters, so "a comment opens
      // with <!--" is a sentence, and refusing the post over it would be the
      // gate failing ordinary writing.
      if (!opensLine(visible, open)) {
        from = open + 4;
        continue;
      }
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
