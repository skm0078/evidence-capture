import { inSpan, lineAt, type ImageRef, type Span } from './ref';

interface Tag {
  name: string;
  attrs: Map<string, string>;
  /** Attributes whose value was an MDX `{expression}` rather than a literal. */
  computed: Set<string>;
  end: number;
}

/**
 * The HTML whitespace set, not `\s`.
 *
 * `\s` also matches U+00A0, which a real parser does not treat as whitespace at
 * all: written between two attributes it becomes the first character of the
 * next attribute's *name*. Splitting on `\s` here read a second `src` as its own
 * attribute while the browser read a misspelled one and kept the first src, so
 * the gate certified a manifest for an image nobody sees.
 */
const HTML_SPACE = /[ \t\n\f\r]/;
const NAME_START = /[A-Za-z]/;
const NAME_CHAR = /[A-Za-z0-9-]/;
const ATTR_STOP = /[ \t\n\f\r=/>]/;
const VALUE_STOP = /[ \t\n\f\r>]/;

/** Returns -1 past a blank line, which no tag may contain. */
function skipSpace(text: string, from: number): number {
  let i = from;
  let breaks = 0;
  while (i < text.length && HTML_SPACE.test(text[i] ?? '')) {
    if (text[i] === '\n' && ++breaks > 1) return -1;
    i++;
  }
  return i;
}

/**
 * First occurrence wins, matching the HTML parsing spec's handling of a repeated
 * attribute. A Map keyed by name kept the last one, so `src="a.png"
 * src="evidence/real.png"` reported the manifest-backed second value while every
 * browser renders the first.
 */
function remember(tag: Tag, name: string, value: string, computed = false): void {
  if (tag.attrs.has(name)) return;
  tag.attrs.set(name, value);
  if (computed) tag.computed.add(name);
}

function readBraces(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function readValue(text: string, from: number, tag: Tag, name: string): number {
  const quote = text[from] ?? '';
  if (quote === '"' || quote === "'") {
    const close = text.indexOf(quote, from + 1);
    if (close === -1) return -1;
    remember(tag, name, text.slice(from + 1, close));
    return close + 1;
  }
  if (quote === '{') {
    const close = readBraces(text, from);
    if (close === -1) return -1;
    remember(tag, name, text.slice(from, close), true);
    return close;
  }
  let i = from;
  while (i < text.length && !VALUE_STOP.test(text[i] ?? '')) i++;
  remember(tag, name, text.slice(from, i));
  return i;
}

/**
 * Attributes are walked rather than matched, because a quoted value may contain
 * `>` and an unquoted one may not be quoted at all - both shapes appear in the
 * HTML people paste into posts.
 */
function readTag(text: string, at: number): Tag | null {
  if (!NAME_START.test(text[at + 1] ?? '')) return null;
  let i = at + 1;
  while (i < text.length && NAME_CHAR.test(text[i] ?? '')) i++;
  const tag: Tag = {
    name: text.slice(at + 1, i).toLowerCase(),
    attrs: new Map(),
    computed: new Set(),
    end: i,
  };

  while (i < text.length) {
    i = skipSpace(text, i);
    if (i === -1) return null;
    if (text[i] === '>') return { ...tag, end: i + 1 };
    if (text[i] === '/' && text[i + 1] === '>') return { ...tag, end: i + 2 };

    const start = i;
    while (i < text.length && !ATTR_STOP.test(text[i] ?? '')) i++;
    if (i === start) return null;
    const name = text.slice(start, i).toLowerCase();

    i = skipSpace(text, i);
    if (i === -1) return null;
    if (text[i] !== '=') {
      remember(tag, name, '');
      continue;
    }
    const value = skipSpace(text, i + 1);
    if (value === -1) return null;
    i = readValue(text, value, tag, name);
    if (i === -1) return null;
  }
  return null;
}

/**
 * Where each tag begins and ends, so that what a tag carries is never read as
 * markdown before the tag itself is read.
 *
 * The case that forced this is the ordinary way to avoid repeating a directory
 * across a series: `<Image src={`${base}/tests-passing.png`} />`. Those two
 * backticks are an MDX template literal, not a code span - but the code-span
 * pass ran first, paired them, and blanked the path between them, so the ref
 * arrived as a brace, a run of spaces and a brace. The remedy printed for it
 * asked the author to declare exactly that, and the only key that worked was a
 * run of spaces whose length varied with the path it had replaced.
 */
export function tagRanges(text: string): Span[] {
  const ranges: Span[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('<', i);
    if (at === -1) break;
    const tag = readTag(text, at);
    if (tag === null) {
      i = at + 1;
      continue;
    }
    ranges.push([at, tag.end]);
    i = tag.end;
  }
  return ranges;
}

/** `<source>` also appears in video and audio, where it is not an image. */
export function pictureRanges(text: string): Span[] {
  const ranges: Span[] = [];
  const opens = /<picture\b/gi;
  for (const m of text.matchAll(opens)) {
    const from = m.index;
    const close = text.toLowerCase().indexOf('</picture', from);
    ranges.push([from, close === -1 ? text.length : close]);
  }
  return ranges;
}

/**
 * `image` is not a misspelling to ignore: the HTML tree builder rewrites a start
 * tag by that name to `img`, so `<image src=...>` renders in every browser. MDX's
 * `<Image>` from next/image lowercases to the same name and is parsed the same
 * way, and both used to be invisible here.
 */
const IMAGE_TAGS = new Set(['img', 'image']);

const CANDIDATE_ATTRS = ['src', 'data-src'] as const;

function refsFromTag(tag: Tag, line: number): ImageRef[] {
  const out: ImageRef[] = [];
  const add = (ref: string, problem?: string): void => {
    const found: ImageRef = { ref, line };
    out.push(problem === undefined ? found : { ...found, problem });
  };

  for (const attr of CANDIDATE_ATTRS) {
    const value = tag.attrs.get(attr);
    if (value === undefined) continue;
    if (tag.computed.has(attr)) {
      add(value, `${attr} is computed at build time, so this tool cannot check what it resolves to`);
    } else if (value.trim() === '') {
      add('(empty)', `${attr} is empty, so there is nothing to check`);
    } else {
      add(value.trim());
    }
  }

  const srcset = tag.attrs.get('srcset');
  if (srcset !== undefined && tag.computed.has('srcset')) {
    add(srcset, 'srcset is computed at build time, so this tool cannot check what it resolves to');
  } else if (srcset !== undefined) {
    for (const candidate of srcset.split(',')) {
      const url = candidate.trim().split(/\s+/)[0] ?? '';
      if (url !== '') add(url);
    }
  }

  // Silence here would be the original bug in a new place: a tag that embeds an
  // image the tool could not read is not a post without images.
  //
  // A tag with no attributes at all is the exception, and it is prose. "The
  // <Image> component wants a width" is how anyone refers to next/image in a
  // sentence, and an `<img>` carrying nothing embeds nothing - an empty element
  // displays no image, so there is no claim here to gate. It used to FAIL, with
  // a remedy telling the author to give their sentence a literal src.
  if (out.length === 0 && tag.attrs.size > 0) {
    add(`<${tag.name}>`, 'image tag with no src, data-src or srcset this tool can read');
  }
  return out;
}

export interface HtmlTag {
  /** Empty for a tag that embeds nothing; the caller still skips past it. */
  refs: ImageRef[];
  end: number;
}

/**
 * `<img>` is the standard embed form on dev.to, Hashnode and MDX, and it was
 * completely invisible to the markdown-only patterns this replaces. A markdown
 * parser would not have helped: CommonMark passes raw HTML through untouched,
 * so the attributes still have to be read here.
 */
export function readTagAt(text: string, at: number, pictures: readonly Span[]): HtmlTag | null {
  const tag = readTag(text, at);
  if (tag === null) return null;
  const embeds = IMAGE_TAGS.has(tag.name) || (tag.name === 'source' && inSpan(pictures, at));
  return { refs: embeds ? refsFromTag(tag, lineAt(text, at)) : [], end: tag.end };
}
