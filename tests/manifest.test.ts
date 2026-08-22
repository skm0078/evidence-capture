import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { writeManifest, readManifest } from '../src/manifest';
import type { Manifest } from '../src/types';

const m: Manifest = {
  name: 'tests-passing',
  command: 'npm test',
  exitCode: 0,
  durationMs: 13674,
  capturedAt: '2026-08-21T09:14:22Z',
  gitSha: '6e24f60',
  platform: 'win32/x64',
  dependsOn: ['src/**'],
  tier: 'cheap',
  verifiedInCI: true,
  toolVersion: '0.1.0',
  rawOutput: 'PASS tests/a.test.ts',
};

describe('manifest', () => {
  it('round-trips without losing fields', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-'));
    const p = join(dir, 'x.json');
    writeManifest(p, m);
    expect(readManifest(p)).toEqual(m);
    rmSync(dir, { recursive: true, force: true });
  });

  // The raw output is the evidence a human reads. A manifest without it is a
  // claim about a screenshot rather than a record of a run.
  it('preserves raw output verbatim, escapes included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-'));
    const p = join(dir, 'x.json');
    const withAnsi = `${String.fromCharCode(27)}[32mPASS${String.fromCharCode(27)}[39m`;
    writeManifest(p, { ...m, rawOutput: withAnsi });
    expect(readManifest(p).rawOutput).toBe(withAnsi);
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects a manifest missing gitSha rather than reading it as valid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-'));
    const p = join(dir, 'bad.json');
    const { gitSha, ...withoutSha } = m;
    writeFileSync(p, JSON.stringify(withoutSha));
    expect(() => readManifest(p)).toThrow();
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects an extra field, so a doctored manifest fails loudly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-'));
    const p = join(dir, 'extra.json');
    writeFileSync(p, JSON.stringify({ ...m, fabricated: true }));
    expect(() => readManifest(p)).toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('readManifest rejection messages', () => {
  // A tool whose subject is provenance should not report suspected tampering
  // as a crash. Loudly has to mean legibly.
  const why = (contents: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-man-'));
    const p = join(dir, 'tests-passing.json');
    writeFileSync(p, contents);
    try {
      readManifest(p);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    throw new Error('expected this manifest to be rejected');
  };

  // The realistic case after an interrupted capture.
  it('reports a truncated manifest as malformed JSON, naming the position', () => {
    expect(why('{ "name": "x", }')).toMatch(/is not valid JSON - Expected double-quoted property/);
  });

  it('names every field a manifest is missing', () => {
    const text = why(JSON.stringify({ name: 'tests-passing', command: 'npm test' }));
    expect(text).toMatch(/gitSha {2}missing - expected string/);
    expect(text).toMatch(/rawOutput {2}missing - expected string/);
  });

  // The doctored-manifest case. The extra key is the finding, so it has to be
  // the thing the reader sees.
  it('names the fabricated key rather than dumping the issue list', () => {
    expect(why(JSON.stringify({ ...m, fabricated: true }))).toMatch(
      /unknown key "fabricated" - only the keys this tool defines are accepted/,
    );
  });

  it('names the manifest it is talking about', () => {
    expect(why('{ "name": "x", }')).toContain('tests-passing.json');
  });

  it('reports a manifest that is not there rather than failing on the read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-man-'));
    expect(() => readManifest(join(dir, 'gone.json'))).toThrow(/gone\.json file not found/);
    rmSync(dir, { recursive: true, force: true });
  });
});
