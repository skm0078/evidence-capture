import { describe, it, expect } from 'vitest';
import { existsSync, rmSync, readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildHtml, renderPng } from '../src/render';
import type { Manifest } from '../src/types';

const meta: Manifest = {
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
  rawOutput: '',
};

describe('buildHtml', () => {
  it('converts ANSI colour into markup', () => {
    const html = buildHtml('\u001b[32mPASS\u001b[39m ok', meta);
    // ansi-to-html emits short hex (#0A0) and nests spans for the reset, so
    // this asserts the colour was applied - not one exact markup shape.
    expect(html).toMatch(/<span style="color:#[0-9A-Fa-f]{3,6}">PASS/);
  });

  it('escapes HTML in captured output so it renders as text, never as markup', () => {
    const html = buildHtml('<script>alert(1)</script>', meta);
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('puts the footer in its own node, separate from the terminal content', () => {
    const html = buildHtml('output', meta);
    const termIdx = html.indexOf('class="term"');
    const footIdx = html.indexOf('class="foot"');
    expect(termIdx).toBeGreaterThan(-1);
    expect(footIdx).toBeGreaterThan(termIdx);
  });

  it('renders every provenance field into the footer', () => {
    const html = buildHtml('output', meta);
    for (const fragment of ['npm test', 'exit 0', '6e24f60', 'win32/x64', '2026-08-21T09:14:22Z']) {
      expect(html).toContain(fragment);
    }
  });

  it('marks unverified captures rather than implying they were checked', () => {
    const html = buildHtml('output', { ...meta, verifiedInCI: false });
    expect(html).toContain('captured-locally');
    expect(html).not.toContain('verified-in-ci');
  });
});

describe('renderPng', () => {
  it('writes a real PNG', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-'));
    const out = join(dir, 'x.png');
    await renderPng('\u001b[32mPASS\u001b[39m tests/a.test.ts', meta, out);
    expect(existsSync(out)).toBe(true);
    const bytes = readFileSync(out);
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
