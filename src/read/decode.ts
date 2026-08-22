import { UserError } from '../errors';

/**
 * `readFileSync(path, 'utf8')` cannot fail. Handed UTF-16 or a PNG it returns
 * mojibake, which matches no image syntax, so the gate reported a clean post it
 * had never actually read. Decoding has to be able to say no.
 *
 * `ignoreBOM: false` also strips a UTF-8 BOM, which is what used to hide
 * frontmatter from a pattern anchored to `---` at offset zero.
 */
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

const TAB = 9;
const LINE_FEED = 10;
const FORM_FEED = 12;
const CARRIAGE_RETURN = 13;
const FIRST_PRINTABLE = 32;
const DELETE = 127;
const ESCAPE = 27;

/**
 * Tab, newline, carriage return and form feed are the only control characters
 * that belong in prose. Everything else in C0, and DEL, means the bytes are not
 * a text document - or carry terminal escapes, which have no business in a post.
 *
 * Written as code points rather than a character class so the source file itself
 * stays free of the bytes it is rejecting.
 */
function findForbiddenControl(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= FIRST_PRINTABLE && code !== DELETE) continue;
    if (code === TAB || code === LINE_FEED || code === FORM_FEED || code === CARRIAGE_RETURN) {
      continue;
    }
    return i;
  }
  return -1;
}

function nameControl(code: number): string {
  if (code === 0) return 'a NUL byte';
  if (code === ESCAPE) return 'an escape character (0x1b)';
  return `a control character (0x${code.toString(16).padStart(2, '0')})`;
}

/**
 * Fatal UTF-8 decoding alone is not enough, and that is the part that is easy to
 * get wrong: UTF-16 *without* a BOM decodes cleanly as UTF-8, because NUL is a
 * valid code point. It yields a string of alternating NULs that matches no
 * pattern, which is the silent pass all over again. The second check is
 * mandatory, not belt-and-braces.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new UserError('is not UTF-8 text - it may be UTF-16 or a binary file (save it as UTF-8)');
  }

  const at = findForbiddenControl(text);
  if (at !== -1) {
    const code = text.charCodeAt(at);
    const line = text.slice(0, at).split('\n').length;
    const hint = code === 0 ? ' - this usually means UTF-16' : '';
    throw new UserError(
      `is not readable as text: ${nameControl(code)} on line ${line}${hint} (save it as UTF-8)`,
    );
  }
  return text;
}
