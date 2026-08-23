/**
 * The only place this tool writes to a stream.
 *
 * Everything printed by a gate is at least partly authored by whoever is being
 * gated: image refs come from the post, key names from the config, messages
 * from a manifest. Printed verbatim, a ref carrying terminal escapes erases the
 * gate's own FAIL lines from the log above it - the exit code survives, but the
 * record of why does not. Routing every write through one function is what makes
 * "escaped and capped" a property of the tool rather than of each call site.
 */
const MAX_LINE_CHARS = 500;
const MAX_LINES = 100;
const MAX_WARNINGS = 5;
const FIRST_PRINTABLE = 32;
const DELETE = 127;
const C1_START = 128;
const C1_END = 159;
const NO_BREAK_SPACE = 0x00a0;
const EN_QUAD = 0x2000;
const HAIR_SPACE = 0x200a;
const NARROW_NO_BREAK_SPACE = 0x202f;
const MEDIUM_MATHEMATICAL_SPACE = 0x205f;
const IDEOGRAPHIC_SPACE = 0x3000;
const ARABIC_LETTER_MARK = 0x061c;
const ZERO_WIDTH_START = 0x200b;
const ZERO_WIDTH_END = 0x200f;
const BIDI_EMBEDDING_START = 0x202a;
const BIDI_EMBEDDING_END = 0x202e;
const WORD_JOINER = 0x2060;
const BIDI_ISOLATE_START = 0x2066;
const BIDI_ISOLATE_END = 0x2069;
const ZERO_WIDTH_NO_BREAK_SPACE = 0xfeff;
const ONE_BYTE = 0xff;

/**
 * A space that is not the space key. `evidence/my shot.png` and the same name
 * holding U+00A0 are different files, and they printed identically - so a FAIL
 * naming the second one read as a FAIL naming the first, and the author kept
 * looking at a file the gate was not talking about. The no-break space is the
 * one anyone meets, because that is what a word processor and several chat
 * clients substitute; the rest of the separators are here so the same gap does
 * not have to be found twice.
 */
const looksLikeSpace = (code: number): boolean =>
  code === NO_BREAK_SPACE ||
  (code >= EN_QUAD && code <= HAIR_SPACE) ||
  code === NARROW_NO_BREAK_SPACE ||
  code === MEDIUM_MATHEMATICAL_SPACE ||
  code === IDEOGRAPHIC_SPACE;

/**
 * A character is dangerous here when a reader cannot see it but a terminal acts
 * on it. Control codes were the first kind found; the direction and zero-width
 * controls are the same defect in a form that survives an escape filter. U+202E
 * in a ref reverses the rest of the line it lands on, so the filename the reader
 * sees is not the filename the gate checked - on the FAIL line saying so.
 *
 * The code points above are written as numbers rather than as characters, so
 * this file stays free of the bytes it exists to neutralise.
 */
function invisible(code: number): boolean {
  return (
    code < FIRST_PRINTABLE ||
    code === DELETE ||
    (code >= C1_START && code <= C1_END) ||
    looksLikeSpace(code) ||
    code === ARABIC_LETTER_MARK ||
    (code >= ZERO_WIDTH_START && code <= ZERO_WIDTH_END) ||
    (code >= BIDI_EMBEDDING_START && code <= BIDI_EMBEDDING_END) ||
    code === WORD_JOINER ||
    (code >= BIDI_ISOLATE_START && code <= BIDI_ISOLATE_END) ||
    code === ZERO_WIDTH_NO_BREAK_SPACE
  );
}

const spell = (code: number): string =>
  code <= ONE_BYTE
    ? `\\x${code.toString(16).padStart(2, '0')}`
    : `\\u${code.toString(16).padStart(4, '0')}`;

/**
 * Escaped, not stripped: two refs that differ only by an invisible character
 * must not print identically, or the output stops being evidence of anything.
 */
function escapeControls(line: string): string {
  let out = '';
  for (const ch of line) {
    const code = ch.codePointAt(0) ?? 0;
    out += invisible(code) ? spell(code) : ch;
  }
  return out;
}

function capChars(line: string): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  return `${line.slice(0, MAX_LINE_CHARS)}... (${line.length - MAX_LINE_CHARS} more characters)`;
}

/** For embedding an untrusted value inside a line this tool composes. */
export const safeValue = (value: string): string => capChars(escapeControls(value));

/** Puts a multi-line explanation under the finding it belongs to. */
export const indent = (text: string): string =>
  text
    .split('\n')
    .map((line) => `         ${line}`)
    .join('\n');

/**
 * Line count is capped as well as line length. A config with several hundred
 * rejected entries used to bury every other finding under its own report, which
 * is the same failure as the escape injection by a duller route.
 */
export function scrub(text: string): string {
  const lines = text.split('\n').map((line) => capChars(escapeControls(line)));
  if (lines.length <= MAX_LINES) return lines.join('\n');
  const kept = lines.slice(0, MAX_LINES);
  return [...kept, `... and ${lines.length - MAX_LINES} more lines`].join('\n');
}

export function out(text: string): void {
  console.log(scrub(text));
}

export function err(text: string): void {
  console.error(scrub(text));
}

/**
 * A dependency that reaches for `process.emitWarning` writes straight to stderr,
 * past the escaping and the line cap above, and lands in the middle of a
 * verdict: one YAML tag this tool never asked about put a Node banner and a
 * caret excerpt between a post's name and its findings. Node prints its own copy
 * from a listener it installs itself, so containing this means replacing that
 * listener rather than adding one.
 */
export function containWarnings(): void {
  process.removeAllListeners('warning');
  let seen = 0;
  process.on('warning', (warning: Error) => {
    seen++;
    // The line cap keeps one warning from burying a verdict; nothing kept a
    // hundred of them from doing it together. Frontmatter with many collection
    // keys emits one per key, and each arrives as its own call, so the cap has
    // to count calls too. The last line printed says the rest were dropped -
    // being quiet about it would be the failure this whole file exists to stop.
    if (seen > MAX_WARNINGS) return;
    if (seen === MAX_WARNINGS) {
      err('warning: further warnings from this run are not shown');
      return;
    }
    const [first = ''] = warning.message.split('\n');
    err(`warning: ${first}`);
  });
}
