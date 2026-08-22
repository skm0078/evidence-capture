import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { decodeUtf8 } from '../src/read/decode';
import { UserError } from '../src/errors';
import { lintPost } from '../src/lint';
import { makeTmp, removeTmp } from './support/tmp';
import { validManifest } from './support/manifest';

const utf8 = (s: string): Buffer => Buffer.from(s, 'utf8');
const utf16le = (s: string): Buffer => Buffer.from(s, 'utf16le');
const utf16be = (s: string): Buffer => Buffer.from(s, 'utf16le').swap16();
const withBom = (b: Buffer): Buffer => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), b]);

describe('decodeUtf8', () => {
  it('reads plain UTF-8, including characters outside ASCII', () => {
    expect(decodeUtf8(utf8('café — 200 × 100'))).toBe('café — 200 × 100');
  });

  it('keeps tab, newline and carriage return, which are what prose contains', () => {
    expect(decodeUtf8(utf8('a\tb\r\nc\n'))).toBe('a\tb\r\nc\n');
  });

  // The BOM half of the frontmatter bug: one invisible character ahead of the
  // opening fence and every declaration in the file was discarded silently.
  it('strips a UTF-8 BOM so the first character is the one the author typed', () => {
    expect(decodeUtf8(withBom(utf8('---\ntitle: x\n---\n')))).toBe('---\ntitle: x\n---\n');
  });

  it('REFUSES UTF-16 with a BOM instead of returning mojibake', () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16le('![a](x.png)')]);
    expect(() => decodeUtf8(bytes)).toThrow(UserError);
    expect(() => decodeUtf8(bytes)).toThrow(/not UTF-8 text/);
  });

  // The case fatal decoding alone does not catch, and the reason the control
  // check is mandatory rather than defensive: NUL is a valid code point, so
  // UTF-16 without a BOM decodes cleanly and yields a string full of NULs.
  it('REFUSES UTF-16LE with no BOM, which decodes without error as UTF-8', () => {
    expect(() => decodeUtf8(utf16le('![a](x.png)'))).toThrow(/NUL byte/);
  });

  it('REFUSES UTF-16BE with no BOM', () => {
    expect(() => decodeUtf8(utf16be('![a](x.png)'))).toThrow(/NUL byte/);
  });

  it('names UTF-16 as the likely cause, because that is the fix', () => {
    expect(() => decodeUtf8(utf16le('hello'))).toThrow(/UTF-16/);
  });

  it('REFUSES a binary file renamed to .md', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    expect(() => decodeUtf8(png)).toThrow(UserError);
  });

  // A terminal escape inside a post is not prose. Refusing it at the door is
  // what stops crafted content reaching a log in the first place.
  it('REFUSES an escape character and says which line it is on', () => {
    const bytes = Buffer.concat([utf8('line one\nline two '), Buffer.from([0x1b]), utf8('[2K')]);
    expect(() => decodeUtf8(bytes)).toThrow(/escape character/);
    expect(() => decodeUtf8(bytes)).toThrow(/line 2/);
  });
});

describe('lintPost on bytes it cannot read', () => {
  let root = '';

  beforeEach(() => {
    root = makeTmp('ev-decode-');
    mkdirSync(join(root, 'evidence'));
    writeFileSync(join(root, 'evidence', 'tests-passing.png'), 'png');
    writeFileSync(join(root, 'evidence', 'tests-passing.json'), validManifest('tests-passing'));
  });
  afterEach(() => removeTmp(root));

  const write = (bytes: Buffer): string => {
    const p = join(root, 'post.md');
    writeFileSync(p, bytes);
    return p;
  };

  const BODY = '---\nimages:\n  "a.png": decoration\n---\n\n![a](hand-made.png)\n';

  // The same content, saved two ways. One is a verdict; the other used to be a
  // clean bill of health on a file the tool never parsed.
  it('FAILS the same post saved as UTF-16, rather than passing it', () => {
    const asUtf8 = lintPost(write(utf8(BODY)), root);
    expect(asUtf8.ok).toBe(false);
    expect(asUtf8.findings).toHaveLength(1);

    const asUtf16 = lintPost(write(utf16le(BODY)), root);
    expect(asUtf16.ok).toBe(false);
    expect(asUtf16.problem).toMatch(/not readable as text/);
    expect(asUtf16.census).toBeUndefined();
  });

  it('FAILS a binary file handed to it as a post', () => {
    const r = lintPost(write(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])), root);
    expect(r.ok).toBe(false);
    expect(r.problem).toBeDefined();
  });

  // The BOM case end to end: the declaration is in the file, so the gate must
  // find it rather than tell the author to add what is already there.
  it('sees frontmatter declarations through a UTF-8 BOM', () => {
    const body = '---\nimages:\n  "hero.jpg": decoration\n---\n\n![h](hero.jpg)\n';
    const r = lintPost(write(withBom(utf8(body))), root);
    expect(r.ok).toBe(true);
    expect(r.findings[0]?.kind).toBe('decoration');
  });
});
