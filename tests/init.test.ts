import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detectCaptures } from '../src/init';
import { defineEvidence } from '../src/config';

const scratch = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ev-init-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
};

describe('detectCaptures', () => {
  it('finds npm test and typecheck from package.json scripts', () => {
    const dir = scratch({
      'package.json': JSON.stringify({ scripts: { test: 'jest', typecheck: 'tsc --noEmit' } }),
    });
    const names = detectCaptures(dir).map((c) => c.name);
    expect(names).toContain('tests-passing');
    expect(names).toContain('typecheck-passing');
    rmSync(dir, { recursive: true, force: true });
  });

  // Emitting a capture for a script that does not exist would produce evidence
  // of a failure the project does not actually have.
  it('does not invent a capture for a script that does not exist', () => {
    const dir = scratch({ 'package.json': JSON.stringify({ scripts: { test: 'jest' } }) });
    expect(detectCaptures(dir).map((c) => c.name)).not.toContain('typecheck-passing');
    rmSync(dir, { recursive: true, force: true });
  });

  it('marks docker-compose captures as requiring docker', () => {
    const dir = scratch({
      'package.json': JSON.stringify({ scripts: { test: 'jest' } }),
      'docker-compose.yml': 'services:\n  app:\n    image: x\n',
    });
    const compose = detectCaptures(dir).find((c) => c.name === 'docker-compose-up');
    expect(compose?.requiresDocker).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('detects pytest from pyproject.toml', () => {
    const dir = scratch({ 'pyproject.toml': '[project]\nname="x"\n' });
    expect(detectCaptures(dir).map((c) => c.name)).toContain('tests-passing');
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns nothing for a directory it does not recognise', () => {
    const dir = scratch({ 'notes.txt': 'hi' });
    expect(detectCaptures(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  // A generated config that the schema then rejects would strand the operator
  // at exactly the moment the tool is meant to remove friction.
  it('generates a config the schema accepts', () => {
    const dir = scratch({
      'package.json': JSON.stringify({ scripts: { test: 'jest', typecheck: 'tsc' } }),
      'docker-compose.yml': 'services: {}\n',
    });
    const captures = detectCaptures(dir);
    expect(() => defineEvidence({ outputDir: 'evidence', captures })).not.toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('detectCaptures on a package.json it cannot read', () => {
  // init is the one command the config loader cannot break, but it reads a data
  // file of its own, and that read used to crash the same way.
  it('reports malformed JSON with the position, not a stack trace', () => {
    const dir = scratch({ 'package.json': '{ "name": "x", "scripts": { ' });
    expect(() => detectCaptures(dir)).toThrow(/package.json is not valid JSON/);
    rmSync(dir, { recursive: true, force: true });
  });

  // Detection is best-effort: a scripts field it cannot read means no captures
  // to suggest, which init already has a report for. Refusing to run over a
  // field it never needed would be worse than saying nothing was found.
  it('detects nothing when scripts is not a mapping, rather than failing', () => {
    const dir = scratch({ 'package.json': '{ "name": "x", "scripts": "nope" }' });
    expect(detectCaptures(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('detects nothing when package.json is not an object at all', () => {
    const dir = scratch({ 'package.json': 'null' });
    expect(detectCaptures(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});
