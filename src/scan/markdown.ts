import { matchBracket, normalizeLabel, readInlineDestination } from './destination';
import { lineAt, type ImageRef } from './ref';

const DEFINITION = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(.*)$/gm;

function definitionDestination(rest: string): string {
  const trimmed = rest.trim();
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    return close === -1 ? '' : trimmed.slice(1, close);
  }
  return trimmed.split(/\s/)[0] ?? '';
}

/** `[label]: url "title"` lines, which reference-style images point at. */
export function readDefinitions(text: string): Map<string, string> {
  const defs = new Map<string, string>();
  for (const m of text.matchAll(DEFINITION)) {
    const label = m[1];
    const dest = definitionDestination(m[2] ?? '');
    // First definition wins, as every renderer does it.
    if (label !== undefined && dest !== '' && !defs.has(normalizeLabel(label))) {
      defs.set(normalizeLabel(label), dest);
    }
  }
  return defs;
}

function isEscaped(text: string, at: number): boolean {
  let slashes = 0;
  for (let i = at - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

/** The next `![` a renderer would act on, or -1. */
export function nextImageStart(text: string, from: number): number {
  let i = from;
  for (;;) {
    const bang = text.indexOf('![', i);
    if (bang === -1) return -1;
    if (!isEscaped(text, bang)) return bang;
    i = bang + 2;
  }
}

export interface MarkdownImage {
  ref: ImageRef;
  /** Index just past everything the image consumed. */
  end: number;
}

/**
 * `![a](Screen Shot 2026.png)` is not a link any renderer accepts, but it is
 * what a drag-and-drop on Windows or macOS produces, and the author plainly
 * meant to embed something. The old pattern answered it by inventing the
 * destination `Screen` - a FAIL naming an image the post does not contain, that
 * no declaration could ever satisfy. Reporting the text as written, with the
 * two forms that do work, is the answer the author can act on.
 */
function unreadableDestination(text: string, close: number, line: number): MarkdownImage | null {
  const stop = text.indexOf('\n', close);
  const rparen = text.indexOf(')', close + 2);
  if (rparen === -1 || (stop !== -1 && rparen > stop)) return null;

  const raw = text.slice(close + 2, rparen).trim();
  if (raw === '') return null;
  return {
    ref: {
      ref: raw,
      line,
      problem:
        'image destination could not be read - a path containing spaces has to be written as (<path with spaces.png>) or with %20',
    },
    end: rparen + 1,
  };
}

function inlineImage(text: string, close: number, line: number): MarkdownImage | null {
  const dest = readInlineDestination(text, close + 1);
  if (dest === null) return unreadableDestination(text, close, line);
  if (dest.dest === '') {
    const problem = 'image has an empty destination, so there is nothing to check';
    return { ref: { ref: '(empty)', line, problem }, end: dest.end };
  }
  return { ref: { ref: dest.dest, line }, end: dest.end };
}

/**
 * A full or collapsed reference whose label has no definition renders as literal
 * text, so nothing is published - but the author plainly meant to embed
 * something, and a gate that quietly agrees the post has no image there is the
 * behaviour this whole exercise is about. It is reported.
 *
 * The shortcut form `![words]` is the exception: with no definition it is
 * indistinguishable from ordinary prose, and flagging prose would make the gate
 * red on posts that embed nothing at all.
 */
function referenceImage(
  text: string,
  label: string,
  close: number,
  line: number,
  defs: Map<string, string>,
): MarkdownImage | null {
  const close2 = matchBracket(text, close + 1);
  if (close2 === -1) return null;

  const inner = text.slice(close + 2, close2);
  const used = inner === '' ? label : inner;
  const dest = defs.get(normalizeLabel(used));
  if (dest !== undefined) return { ref: { ref: dest, line }, end: close2 + 1 };
  return {
    ref: {
      ref: `[${used}]`,
      line,
      problem: 'reference-style image whose label has no [label]: definition in this post',
    },
    end: close2 + 1,
  };
}

function shortcutImage(
  label: string,
  line: number,
  defs: Map<string, string>,
  close: number,
): MarkdownImage | null {
  const dest = defs.get(normalizeLabel(label));
  if (dest === undefined) return null;
  return { ref: { ref: dest, line }, end: close + 1 };
}

/**
 * Reads whichever markdown image form starts at `bang`: inline, full reference,
 * collapsed reference or shortcut. The two regexes this replaces saw only the
 * inline form, and saw it through a character class that stopped at the first
 * space.
 */
export function readImageAt(
  text: string,
  bang: number,
  defs: Map<string, string>,
): MarkdownImage | null {
  const close = matchBracket(text, bang + 1);
  if (close === -1) return null;
  const label = text.slice(bang + 2, close);
  const line = lineAt(text, bang);
  const next = text[close + 1];

  if (next === '(') return inlineImage(text, close, line);
  if (next === '[') return referenceImage(text, label, close, line, defs);
  return shortcutImage(label, line, defs, close);
}
