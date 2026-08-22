import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { UserError, describeThrown } from '../errors';
import { decodeUtf8 } from '../read/decode';

/**
 * `existsSync` collapses "there is nothing here" and "I was not allowed to
 * look" into the same `false`. That is how an unreadable config came to be
 * reported as a missing one, with the remedy `evidence init` - advice to
 * overwrite the file sitting right there. The two answers are kept apart.
 */
export type Presence = 'present' | 'absent' | 'unreadable';

function errorCode(e: unknown): string {
  return e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : '';
}

const failure = (action: string, path: string, e: unknown): UserError =>
  new UserError(`could not ${action} ${path} - ${describeThrown(e)}`);

export function probe(path: string): Presence {
  try {
    const link = lstatSync(path, { throwIfNoEntry: false });
    if (link === undefined) return 'absent';
    // A dangling symlink is not an absent file: something occupies the path, and
    // writing over it writes through to wherever it points.
    if (link.isSymbolicLink() && statSync(path, { throwIfNoEntry: false }) === undefined) {
      return 'unreadable';
    }
    return 'present';
  } catch {
    return 'unreadable';
  }
}

/**
 * Messages from the readers are fragments, not sentences. The caller knows what
 * to call the file, and whether its name is already on screen from a line above.
 */
function readBytes(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (e) {
    const code = errorCode(e);
    if (code === 'ENOENT') throw new UserError('file not found');
    // A presence check answers true for a directory, so a guard above cannot
    // catch this one - `lint docs/` reaches the read and fails here.
    if (code === 'EISDIR') throw new UserError('is a directory, not a file');
    throw new UserError(`could not be read - ${describeThrown(e)}`);
  }
}

/** Bytes, then a decode that is allowed to refuse. See read/decode.ts. */
export function readTextFile(path: string): string {
  return decodeUtf8(readBytes(path));
}

export function readJsonFile(path: string): unknown {
  const raw = readTextFile(path);
  try {
    return JSON.parse(raw);
  } catch (e) {
    // Node names the offending token and its offset, which is the whole of what
    // a JSON syntax error has to offer. An empty file reads as end-of-input.
    throw new UserError(`is not valid JSON - ${describeThrown(e)}`);
  }
}

export function writeTextFile(path: string, contents: string): void {
  try {
    writeFileSync(path, contents, 'utf8');
  } catch (e) {
    throw failure('write', path, e);
  }
}

export function makeDir(path: string): void {
  try {
    mkdirSync(path, { recursive: true });
  } catch (e) {
    throw failure('create', path, e);
  }
}

export function listDir(path: string): string[] {
  try {
    return readdirSync(path);
  } catch (e) {
    throw failure('list', path, e);
  }
}
