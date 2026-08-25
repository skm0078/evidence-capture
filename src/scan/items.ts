import { columnsFrom, MAX_BLOCK_INDENT, WIDE_MARKER, type Line } from './lines';

const LIST_MARKER = /^[ \t]*([-+*]|\d{1,9}[.)])([ \t]+|$)/;

/**
 * `- - -` and `* * *` are thematic breaks, and the spec gives the break
 * precedence over the list item they otherwise look like. Only those two
 * spellings can collide with a marker; `___` shares no character with one.
 */
const THEMATIC_BREAK = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,})$/;

/** Whether a line begins a list item, which is a block of its own. */
export const opensItem = (content: string): boolean =>
  !THEMATIC_BREAK.test(content) && LIST_MARKER.test(content);

interface Marker {
  /** The column the item's content is measured from. */
  item: number;
  /** The column the text after the marker actually begins at. */
  column: number;
  /** That text, with the marker and its spacing removed. */
  rest: string;
}

/**
 * The marker at the head of `content`, whose first character sits at column
 * `at`, or null when there is none.
 *
 * The gap is measured from the column just past the marker, which is where the
 * author's spacing actually begins. Measured from column zero a tab came out
 * one column too wide, so "-<TAB>" set the item's content at column 5 where
 * CommonMark sets it at 4 - and every following line indented by one tab then
 * looked shallower than its own item.
 *
 * `item` and `column` are the same number for ordinary spacing and part company
 * past four columns of it: CommonMark puts the item's content one column past
 * the marker there and leaves the rest of the gap as content, which is four or
 * more columns of indentation and therefore a code block. A renderer publishes
 * nothing from "-<TAB><TAB>![x](x.png)"; reporting the image and failing it
 * named an embed the post does not publish.
 */
function readMarker(content: string, at: number): Marker | null {
  if (THEMATIC_BREAK.test(content)) return null;
  const m = LIST_MARKER.exec(content);
  if (m === null) return null;

  const marker = m[1] ?? '';
  const spacing = m[2] ?? '';
  const afterMarker = at + columnsFrom(content, at) + marker.length;
  const gap = columnsFrom(spacing, afterMarker);
  const wide = spacing === '' || gap >= WIDE_MARKER;

  return {
    item: wide ? afterMarker + 1 : afterMarker + gap,
    column: afterMarker + gap,
    rest: content.slice(m[0].length),
  };
}

export interface Opened {
  /** What is left of the line once every marker it opens has been taken off. */
  content: string;
  /** The column that content begins at. */
  indent: number;
}

/**
 * Takes every list marker that opens on this line off the front of it, pushing
 * each item's content column onto `items`, and returns what is left.
 *
 * A block opener written on a marker line is a block opener: "- ```bash" opens
 * a fence exactly as "```bash" does, and "- <pre>" opens an HTML block. Reading
 * only whole-line openers made both invisible, and the fence case was the worse
 * of the two - with the opener missed, the block's closing fence was read as an
 * opening one and ran to the end of the item, blanking every image below it. A
 * post a renderer publishes two images from reported no images to check.
 *
 * A marker may carry at most three columns inside its container; past that the
 * line is indented code and opens no item at all, so the walk stops rather than
 * consuming one. That is also what keeps the caller's code-block rule honest
 * for the wide-gap marker above: the loop stops on the item it just opened.
 */
export function openItems(line: Line, items: number[]): Opened {
  let content = line.content;
  let at = 0;
  for (;;) {
    const indent = at + columnsFrom(content, at);
    if (indent - (items[items.length - 1] ?? 0) > MAX_BLOCK_INDENT) return { content, indent };

    const marker = readMarker(content, at);
    if (marker === null) return { content, indent };
    items.push(marker.item);
    content = marker.rest;
    at = marker.column;
  }
}
