import type { Manifest } from '../../src/types';

/**
 * A real manifest, because `lint` now opens and validates one rather than
 * counting the file. `{}` used to be enough to satisfy the gate, which is the
 * whole reason these fixtures had to become honest.
 */
export const manifestFor = (name: string): Manifest => ({
  name,
  command: 'npm test',
  exitCode: 0,
  durationMs: 1234,
  capturedAt: '2026-08-21T09:14:22Z',
  gitSha: '6e24f60',
  platform: 'win32/x64',
  dependsOn: [],
  tier: 'cheap',
  verifiedInCI: false,
  toolVersion: '0.1.0',
  rawOutput: 'PASS',
});

export const validManifest = (name: string): string => JSON.stringify(manifestFor(name));
