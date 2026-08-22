import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UserError } from '../src/errors';
import { loadConfig } from '../src/config';
import { listDir, makeDir, probe, readTextFile, writeTextFile } from '../src/sys/files';
import { makeTmp, removeTmp } from './support/tmp';

let dir = '';
beforeEach(() => {
  dir = makeTmp('ev-files-');
});
afterEach(() => removeTmp(dir));

/** Some environments refuse symlink creation outright; the branch is still real. */
const canSymlink = ((): boolean => {
  const probeDir = makeTmp('ev-symlink-');
  try {
    symlinkSync(join(probeDir, 'nothing'), join(probeDir, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    removeTmp(probeDir);
  }
})();

/**
 * `existsSync` answers false both for "there is nothing here" and for "I was not
 * allowed to look". Collapsing those is what produced advice to run `evidence
 * init` over a config that exists - which would overwrite it.
 */
describe('probe', () => {
  it('answers present for a file and for a directory', () => {
    writeFileSync(join(dir, 'a.txt'), 'x');
    mkdirSync(join(dir, 'sub'));
    expect(probe(join(dir, 'a.txt'))).toBe('present');
    expect(probe(join(dir, 'sub'))).toBe('present');
  });

  it('answers absent only when nothing is there', () => {
    expect(probe(join(dir, 'nothing.txt'))).toBe('absent');
  });

  it.skipIf(!canSymlink)('answers unreadable for a link that points at nothing', () => {
    symlinkSync(join(dir, 'target.json'), join(dir, 'link.json'));
    expect(probe(join(dir, 'link.json'))).toBe('unreadable');
  });
});

describe('loadConfig never advises init over something that is already there', () => {
  it('advises init when the config is genuinely absent', () => {
    expect(() => loadConfig(dir)).toThrow(/Run: evidence init/);
  });

  // A path occupied by something unreadable is not an empty one. The old check
  // reported it as missing and offered to write over it.
  it.skipIf(!canSymlink)('refuses, and warns off init, when the config cannot be read', () => {
    symlinkSync(join(dir, 'gone.json'), join(dir, 'evidence.config.json'));
    expect(() => loadConfig(dir)).toThrow(/cannot be read/);
    expect(() => loadConfig(dir)).toThrow(/do not run evidence init/);
  });

  it(`reports a directory where the config should be, without offering to overwrite it`, () => {
    mkdirSync(join(dir, 'evidence.config.json'));
    expect(() => loadConfig(dir)).toThrow(/is a directory, not a file/);
    expect(() => loadConfig(dir)).not.toThrow(/Run: evidence init/);
  });
});

/**
 * An unguarded fs call reported its errno under the `evidence: ` prefix, which
 * the CLI reserves for a fault in this tool - so the tool accused itself of a
 * bug the user's directory layout had caused.
 */
describe('filesystem failures are user errors, not tool faults', () => {
  it('reports a failed listing as a UserError naming the path', () => {
    writeFileSync(join(dir, 'notadir'), 'x');
    expect(() => listDir(join(dir, 'notadir'))).toThrow(UserError);
    expect(() => listDir(join(dir, 'notadir'))).toThrow(/could not list/);
  });

  it('reports a failed write as a UserError naming the path', () => {
    mkdirSync(join(dir, 'occupied'));
    expect(() => writeTextFile(join(dir, 'occupied'), 'x')).toThrow(UserError);
    expect(() => writeTextFile(join(dir, 'occupied'), 'x')).toThrow(/could not write/);
  });

  it('reports a failed directory creation as a UserError naming the path', () => {
    writeFileSync(join(dir, 'file'), 'x');
    expect(() => makeDir(join(dir, 'file', 'under'))).toThrow(UserError);
    expect(() => makeDir(join(dir, 'file', 'under'))).toThrow(/could not create/);
  });

  it('still distinguishes a missing file from a directory', () => {
    mkdirSync(join(dir, 'sub'));
    expect(() => readTextFile(join(dir, 'nope'))).toThrow(/file not found/);
    expect(() => readTextFile(join(dir, 'sub'))).toThrow(/is a directory, not a file/);
  });
});
