import { z } from 'zod';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Manifest } from './types';

const manifestSchema = z
  .object({
    name: z.string().min(1),
    command: z.string().min(1),
    exitCode: z.number().int(),
    durationMs: z.number().nonnegative(),
    capturedAt: z.string().min(1),
    gitSha: z.string().min(1),
    platform: z.string().min(1),
    dependsOn: z.array(z.string()),
    tier: z.enum(['cheap', 'expensive']),
    verifiedInCI: z.boolean(),
    toolVersion: z.string().min(1),
    rawOutput: z.string(),
  })
  .strict();

export function writeManifest(path: string, m: Manifest): void {
  writeFileSync(path, `${JSON.stringify(m, null, 2)}\n`, 'utf8');
}

// Validated on read, not just on write. A manifest is the checkable half of the
// evidence, so a malformed or hand-edited one must fail loudly rather than be
// trusted because it happens to parse as JSON.
export function readManifest(path: string): Manifest {
  return manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
