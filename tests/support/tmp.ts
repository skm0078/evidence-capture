import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const makeTmp = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));

/**
 * `force: true` only suppresses ENOENT; it does not retry. On Windows a child
 * process that has just exited - git, or the CLI itself - can still hold a
 * handle on the directory, and the removal fails with EBUSY inside teardown.
 * That is one of the two causes behind a suite that was green on one run and
 * red on the next, and a flaky publish gate is a gate nobody believes.
 */
export const removeTmp = (dir: string): void => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};
