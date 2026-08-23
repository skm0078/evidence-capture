import { UserError } from '../errors';
import { columnsFrom, type Line } from './lines';
import type { Span } from './ref';

export interface Blocks {
  /** Regions no renderer reads as either markdown or HTML. */
  opaque: Span[];
  /** Regions where markdown is inert but a browser still parses tags: `<pre>`. */
  literal: Span[];
  fenceCount: number;
}

const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const LIST_MARKER = /^[ \t]*([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const HTML_BLOCK = /^[ \t]*<(pre|script|style|textarea)(?=[ \t>]|$)/i;
const HEADING = /^[ \t]*#{1,6}([ \t]|$)/;

const INDENTED_CODE = 4;
const MAX_BLOCK_INDENT = 3;
/** Past four columns of spacing CommonMark puts the item's content one column along. */
const WIDE_MARKER = 5;

/**
 * A line that starts a block of its own rather than continuing the one above.
 * Inlines are parsed one block at a time, so this is as far as a code span or
 * any other inline construct from the line above may reach.
 */
export const opensNewBlock = (line: Line): boolean =>
  isHeading(line) || LIST_MARKER.test(line.content);

/** A heading holds one line, so nothing in it continues onto the next. */
export const isHeading = (line: Line): boolean => HEADING.test(line.content);

/**
 * Where a list item's content starts, or null when the line opens no item.
 *
 * The gap is measured from the column just past the marker, which is where the
 * author's spacing actually begins. Measured from column zero a tab came out
 * one column too wide, so "-<TAB>" set the item's content at column 5 where
 * CommonMark sets it at 4 - and every following line indented by one tab then
 * looked shallower than its own item. It fell out of the item, was read against
 * the margin instead, and four columns at the margin is an indented code block:
 * a post whose images a renderer publishes reported no images at all.
 */
function itemIndent(line: Line): number | null {
  const m = LIST_MARKER.exec(line.content);
  if (m === null) return null;
  const marker = m[1] ?? '';
  const spacing = m[2] ?? '';
  const afterMarker = line.indent + marker.length;
  const gap = columnsFrom(spacing, afterMarker);
  const width = spacing === '' || gap >= WIDE_MARKER ? 1 : gap;
  return afterMarker + width;
}

/** A backtick fence's info string may not contain a backtick, or `a ` b` opens one. */
const opensFence = (marker: string, info: string): boolean =>
  !(marker.startsWith('`') && info.includes('`'));

const fenceCloser = (marker: string): RegExp =>
  new RegExp(`^[ \\t]*${marker.startsWith('`') ? '`' : '~'}{${marker.length},}[ \\t]*$`);

/**
 * A fence ends at its closing run, or where its container ends: a block quote
 * that stops being quoted, and a list item that stops being indented, each take
 * an unterminated fence with them, which is what a renderer does. Only a fence
 * at the top level with no closer at all is genuinely ambiguous, and that one is
 * refused rather than guessed at, because the two guesses available ("the rest
 * is code" and "none of it is") disagree about every image below it.
 */
function endOfFence(lines: Line[], open: number, marker: string, base: number, quote: number): number {
  const closer = fenceCloser(marker);
  for (let j = open + 1; j < lines.length; j++) {
    const line = lines[j];
    if (line === undefined || line.blank) continue;
    if (line.quote >= quote && line.indent - base <= MAX_BLOCK_INDENT && closer.test(line.content)) {
      return j;
    }
    if (line.quote < quote || line.indent < base) return j - 1;
  }
  if (quote > 0 || base > 0) return lines.length - 1;
  throw new UserError(
    `a code fence opens on line ${open + 1} and is never closed - this tool cannot tell code from prose below it`,
  );
}

/**
 * The refusal names the fix, because the likeliest cause of it is not markup at
 * all: a sentence that begins "<pre> is what you reach for" opens a block on
 * every CommonMark renderer, and everything below it stops being markdown. The
 * author's fix is backticks, and the message used to leave them to guess that.
 */
function endOfHtmlBlock(lines: Line[], open: number, kind: string, quote: number): number {
  const closer = new RegExp(`</${kind}>`, 'i');
  for (let j = open; j < lines.length; j++) {
    const line = lines[j];
    if (line === undefined) continue;
    if (closer.test(line.content)) return j;
    if (j > open && !line.blank && line.quote < quote) return j - 1;
  }
  throw new UserError(
    `a <${kind}> block opens on line ${open + 1} and is never closed - this tool cannot tell markup from prose below it. Add a </${kind}>, or write it in backticks if you meant to name the tag rather than open a block`,
  );
}

/** Blank lines belong to the block only when indented code resumes after them. */
function endOfIndented(lines: Line[], open: number, base: number): number {
  let last = open;
  for (let j = open + 1; j < lines.length; j++) {
    const line = lines[j];
    if (line === undefined) break;
    if (line.blank) continue;
    if (line.indent - base < INDENTED_CODE) break;
    last = j;
  }
  return last;
}

const spanOf = (lines: Line[], from: number, to: number): Span => [
  lines[from]?.start ?? 0,
  lines[to]?.end ?? lines[from]?.end ?? 0,
];

/**
 * One pass, because the answers depend on each other: a list marker sets the
 * indentation a fence below it is measured against, and a line inside a fence
 * must not be read as a list marker. Running the two separately let a bullet
 * inside a code sample move the column every later fence was judged by.
 *
 * "1. do this" followed by a code block indented four spaces is the ordinary
 * shape of a numbered instruction, and it used to be invisible here - so the
 * census said the post had no code fences and every image inside one was
 * reported as an embed the author had to remove.
 */
export function findBlocks(lines: Line[]): Blocks {
  const opaque: Span[] = [];
  const literal: Span[] = [];
  const items: number[] = [];
  let fenceCount = 0;
  let paragraph = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line === undefined) {
      i++;
      continue;
    }
    if (line.blank) {
      paragraph = false;
      i++;
      continue;
    }

    while (items.length > 0 && line.indent < (items[items.length - 1] ?? 0)) items.pop();
    const base = items[items.length - 1] ?? 0;
    const relative = line.indent - base;

    const fence = FENCE.exec(line.content);
    const marker = fence?.[1];
    if (marker !== undefined && relative <= MAX_BLOCK_INDENT && opensFence(marker, fence?.[2] ?? '')) {
      const close = endOfFence(lines, i, marker, base, line.quote);
      opaque.push(spanOf(lines, i, close));
      fenceCount++;
      paragraph = false;
      i = close + 1;
      continue;
    }

    const html = HTML_BLOCK.exec(line.content)?.[1]?.toLowerCase();
    if (html !== undefined && relative <= MAX_BLOCK_INDENT) {
      const close = endOfHtmlBlock(lines, i, html, line.quote);
      // Only `<pre>` keeps its tags live: a browser parses an `<img>` inside one
      // and shows the image, while script, style and textarea are raw text.
      (html === 'pre' ? literal : opaque).push(spanOf(lines, i, close));
      paragraph = false;
      i = close + 1;
      continue;
    }

    // Indentation cannot open a code block in the middle of a paragraph, so a
    // wrapped sentence is not mistaken for one.
    if (!paragraph && relative >= INDENTED_CODE) {
      const close = endOfIndented(lines, i, base);
      opaque.push(spanOf(lines, i, close));
      i = close + 1;
      continue;
    }

    const item = itemIndent(line);
    if (item !== null) items.push(item);
    paragraph = !HEADING.test(line.content);
    i++;
  }

  return { opaque, literal, fenceCount };
}
