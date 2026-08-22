const TAB_STOP = 4;
const MAX_QUOTE_INDENT = 4;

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
 * Columns, not characters. A tab is one character and four columns, and every
 * block rule below is expressed as a number of columns of indentation.
 */
export function columnsOf(text: string): number {
  let columns = 0;
  for (const ch of text) {
    if (ch === ' ') columns++;
    else if (ch === '\t') columns += TAB_STOP - (columns % TAB_STOP);
    else break;
  }
  return columns;
}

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
