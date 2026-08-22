import { parse as parseYaml } from 'yaml';
import { UserError, describeThrown } from '../errors';

export interface Frontmatter {
  present: boolean;
  /** The parsed YAML document, or undefined when the post has no frontmatter. */
  doc: unknown;
  /** Offset in the post where the body begins; the block itself is not markdown. */
  endOffset: number;
}

/**
 * yaml counts lines from the start of the block it was handed; the author is
 * looking at the whole post. The block always begins on line 2, because a
 * frontmatter block only counts when its opening fence is line 1 - so a line
 * number left as yaml reported it would point one line short of the mistake.
 */
function relocate(message: string): string {
  return message.replace(/\bline (\d+)/, (_match, n: string) => `line ${Number(n) + 1}`);
}

const isFence = (line: string): boolean => line.replace(/\r$/, '') === '---';

/**
 * The block is located by whole lines rather than by a pattern anchored to
 * offset zero. That anchor is what a UTF-8 BOM used to defeat: one invisible
 * character ahead of the fence and every declaration in the file was discarded
 * without a word. Decoding now strips the BOM, and this reads lines, so neither
 * layer depends on the other getting it right.
 */
export function readFrontmatter(text: string): Frontmatter {
  const lines = text.split('\n');
  if (lines.length === 0 || lines[0] === undefined || !isFence(lines[0])) {
    return { present: false, doc: undefined, endOffset: 0 };
  }

  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line !== undefined && isFence(line)) {
      close = i;
      break;
    }
  }

  // Guessing here would mean choosing between "the whole post is frontmatter"
  // and "there is no frontmatter", and both silently discard something. The
  // gate does not get to pick; it refuses and says which line opened the block.
  if (close === -1) {
    throw new UserError(
      'frontmatter opens on line 1 but is never closed - add a --- line to end it, or remove the opening ---',
    );
  }

  // Lines came from a \n split, so on a CRLF file each still ends in \r.
  // Interior ones survive the rejoin as legal \r\n breaks, but the last
  // has no newline after it, and yaml folds that \r into the value.
  const block = lines.slice(1, close).map((l) => l.replace(/\r$/, '')).join('\n');
  const endOffset = lines.slice(0, close + 1).reduce((n, l) => n + l.length + 1, 0);

  let doc: unknown;
  try {
    doc = parseYaml(block);
  } catch (e) {
    // Only yaml's first line names the problem; below it is a caret excerpt
    // that does not survive being indented under a FAIL line. The colon that
    // introduces that excerpt goes with it, or the message hangs mid-sentence.
    const [why = ''] = describeThrown(e).split('\n');
    throw new UserError(`frontmatter is not valid YAML - ${relocate(why.replace(/:$/, ''))}`);
  }

  return { present: true, doc, endOffset: Math.min(endOffset, text.length) };
}

/**
 * Read from the parsed document, never by pattern over the post. A `gm` regex
 * for `cover_image:` also harvested the line out of any fenced block that
 * happened to show dev.to frontmatter as an example - an unsatisfiable failure,
 * since the author cannot remove an image the post does not embed. Parsing also
 * picks up quoted values, so a cover image whose filename contains a space
 * stops being invisible.
 */
export function coverImage(doc: unknown): string | null {
  if (typeof doc !== 'object' || doc === null || !('cover_image' in doc)) return null;
  const value: unknown = doc.cover_image;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}
