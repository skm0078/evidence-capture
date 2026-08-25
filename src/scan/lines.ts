const TAB_STOP = 4;
const MAX_QUOTE_INDENT = 4;

// The column thresholds CommonMark states its block rules in terms of. They sit
// with the column arithmetic because the block walker and the list-item rule
// both measure against them, and the two drifting apart is what let a fence and
// the item holding it disagree about which column either one started at.

/** Four columns past its container opens a code block. */
export const INDENTED_CODE = 4;

/** A fence, an HTML block or a list marker may carry at most three. */
export const MAX_BLOCK_INDENT = 3;

/** Past four columns of spacing CommonMark puts the item's content one column along. */
export const WIDE_MARKER = 5;

export interface Line {
  /** The line as the document has it, without its terminator. */
  text: string;
  start: number;
  /** Offset just past the line's newline. */
  end: number;
  /** The same line with any block-quote markers removed. */
  content: string;
  /** Columns of leading whitespace in `content`, tabs expanded to four-column stops. */
  indent: number;
  /** How many `>` markers were stripped. */
  quote: number;
  blank: boolean;
}

/**
 * Columns, not characters, and measured from `from` rather than from zero.
 *
 * A tab is one character and however many columns are left before the next
 * stop, so how wide it is depends on where it starts. A run of whitespace after
 * a list marker starts at the column past that marker, and measuring it from
 * zero instead made a tab four columns wide there where CommonMark makes it
 * three - which moved the column every line inside that item was judged by.
 */
export function columnsFrom(text: string, from: number): number {
  let column = from;
  for (const ch of text) {
    if (ch === ' ') column++;
    else if (ch === '\t') column += TAB_STOP - (column % TAB_STOP);
    else break;
  }
  return column - from;
}

/** Leading whitespace of a line, which begins at column zero by definition. */
export const columnsOf = (text: string): number => columnsFrom(text, 0);

/**
 * Block-quote markers come off before any block rule looks at a line, because
 * every rule below - fence, indented code, HTML block - is written in terms of
 * what the line says inside its container. A fence written as "> ```" matched
 * none of them, so an image quoted inside a code block was reported as an embed.
 */
function stripQuotes(text: string): { content: string; quote: number } {
  let i = 0;
  let quote = 0;
  for (;;) {
    let j = i;
    let spaces = 0;
    while (spaces < MAX_QUOTE_INDENT && (text[j] === ' ' || text[j] === '\t')) {
      j++;
      spaces++;
    }
    if (text[j] !== '>') return { content: text.slice(i), quote };
    j++;
    if (text[j] === ' ' || text[j] === '\t') j++;
    i = j;
    quote++;
  }
}

export function toLines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    const end = nl === -1 ? text.length : nl;
    const raw = text.slice(start, end).replace(/\r$/, '');
    const { content, quote } = stripQuotes(raw);
    out.push({
      text: raw,
      start,
      end: end + 1,
      content,
      indent: columnsOf(content),
      quote,
      blank: content.trim() === '',
    });
    if (nl === -1) return out;
    start = nl + 1;
  }
}
