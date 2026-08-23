import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const SKIP = new Set(['node_modules', 'dist', 'coverage', '.git']);
const TEXT = /\.(ts|json|md)$/;

const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const LAST_CONTROL = 0x1f;

function textFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : textFiles(path);
    return TEXT.test(entry.name) ? [path] : [];
  });
}

const files = textFiles(process.cwd());

type Ending = 'lf' | 'crlf' | 'mixed' | 'none';

function endingOf(file: string): Ending {
  const text = readFileSync(file, 'latin1');
  const feeds = text.split('\n').length - 1;
  const pairs = text.split('\r\n').length - 1;
  if (feeds === 0) return 'none';
  if (pairs === 0) return 'lf';
  return pairs === feeds ? 'crlf' : 'mixed';
}

/**
 * The tool refuses a post carrying control bytes, and escapes the ones it has
 * to print. Its own files are held to the same rule: a raw NUL and a raw escape
 * character have each been found in this repository once already, in a test
 * fixture and in a message, and neither was visible in any diff.
 */
describe('this repository holds no bytes a reader cannot see', () => {
  it('has files to check, so a pass here is not an empty walk', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  // A carriage return is allowed only as the first half of a line ending. On
  // its own it is a control byte like any other, and it moves the cursor to the
  // start of the line - which is how a line of output overwrites the one above.
  it('contains no raw control bytes outside tab, newline and a line ending', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const bytes = readFileSync(file);
      for (const [at, byte] of bytes.entries()) {
        if (byte > LAST_CONTROL || byte === TAB || byte === LINE_FEED) continue;
        if (byte === CARRIAGE_RETURN && bytes[at + 1] === LINE_FEED) continue;
        offenders.push(`${file} holds 0x${byte.toString(16)} at byte ${at}`);
        break;
      }
    }
    expect(offenders).toEqual([]);
  });

  it('has no file that mixes its own line endings', () => {
    expect(files.filter((file) => endingOf(file) === 'mixed')).toEqual([]);
  });

  /**
   * Which ending belongs to git and to the machine that checked the tree out,
   * so it is not asserted here. That the files disagree with *each other* is
   * nobody's setting: it means part of the tree was rewritten by a second tool,
   * and from then on every diff carries lines nobody changed - which is how a
   * real change gets read past. Three source files and a test had drifted that
   * way, against a repository that was otherwise uniform.
   */
  it('uses one line ending across every file', () => {
    const groups = new Map<Ending, string[]>();
    for (const file of files) {
      const ending = endingOf(file);
      if (ending === 'none') continue;
      groups.set(ending, [...(groups.get(ending) ?? []), file]);
    }
    const bySize = [...groups.values()].sort((a, b) => b.length - a.length);
    expect(bySize.slice(1).flat()).toEqual([]);
  });
});

/**
 * The test above asserts the tree agrees with itself, and on Windows with
 * core.autocrlf that agreement lasts until the next checkout. This tool counts
 * lines and measures columns; its own repository should not be ambiguous about
 * what a line ending is, so the answer is written down rather than inherited
 * from whoever cloned it.
 */
describe('the line endings this repository depends on are pinned', () => {
  it('pins text files to LF in .gitattributes', () => {
    const rules = readFileSync(join(process.cwd(), '.gitattributes'), 'utf8');
    expect(rules).toMatch(/^\* +text=auto +eol=lf$/m);
  });
});
