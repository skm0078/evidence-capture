export interface Destination {
  dest: string;
  /** Index just past the closing parenthesis. */
  end: number;
}

const WHITESPACE = /\s/;

const unescape = (s: string): string => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

function skipSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && WHITESPACE.test(text[i] ?? '')) i++;
  return i;
}

/** `<...>` is the CommonMark form for a destination containing spaces. */
function readAngle(text: string, from: number): { dest: string; next: number } | null {
  let i = from + 1;
  let out = '';
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (ch === '\\' && i + 1 < text.length) {
      out += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') return null;
    if (ch === '>') return { dest: out, next: i + 1 };
    out += ch;
    i++;
  }
  return null;
}

/**
 * A bare destination ends at whitespace or at the parenthesis that closes the
 * link - but parentheses inside it are legal when balanced, so `img(1).png`
 * reads as one destination. The old `[^)\s]+` could not express either rule,
 * which is why `Screen Shot 2026.png` arrived as `Screen`.
 */
function readBare(text: string, from: number): { dest: string; next: number } {
  let i = from;
  let depth = 0;
  let out = '';
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (ch === '\\' && i + 1 < text.length) {
      out += ch + text[i + 1];
      i += 2;
      continue;
    }
    if (WHITESPACE.test(ch)) break;
    if (ch === '(') depth++;
    if (ch === ')') {
      if (depth === 0) break;
      depth--;
    }
    out += ch;
    i++;
  }
  return { dest: out, next: i };
}

function skipTitle(text: string, from: number): number | null {
  const open = text[from] ?? '';
  if (open !== '"' && open !== "'" && open !== '(') return from;
  const close = open === '(' ? ')' : open;
  let i = from + 1;
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === close) return i + 1;
    i++;
  }
  return null;
}

/**
 * Reads `(dest)`, `(<dest>)`, `(dest "title")` and the balanced-parenthesis
 * case, starting at the opening parenthesis. Returns null when the text is not
 * actually an inline link, so the caller can treat it as prose rather than
 * inventing a truncated destination for it.
 */
export function readInlineDestination(text: string, openParen: number): Destination | null {
  if (text[openParen] !== '(') return null;
  let i = skipSpace(text, openParen + 1);

  let dest: string;
  if (text[i] === '<') {
    const angle = readAngle(text, i);
    if (angle === null) return null;
    dest = angle.dest;
    i = angle.next;
  } else {
    const bare = readBare(text, i);
    dest = unescape(bare.dest);
    i = bare.next;
  }

  const afterTitle = skipTitle(text, skipSpace(text, i));
  if (afterTitle === null) return null;
  i = skipSpace(text, afterTitle);

  if (text[i] !== ')') return null;
  return { dest: dest.trim(), end: i + 1 };
}

/** Labels are case-folded and whitespace-collapsed, per CommonMark. */
export const normalizeLabel = (label: string): string =>
  label.trim().replace(/\s+/g, ' ').toLowerCase();

export function matchBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i] ?? '';
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
