import { spawn } from 'node:child_process';
import type { CaptureResult } from '../types';

/**
 * Runs a command and captures what it actually printed.
 *
 * FORCE_COLOR=1 is why the output has colour at all: stdout here is a pipe, not
 * a TTY, so tools like jest strip ANSI by default. Verified on Windows - jest
 * emits full escapes through a pipe with this set, so no pty is needed.
 *
 * A non-zero exit does not reject. A failing command is still evidence, and the
 * exit code is part of what gets published in the footer.
 */
export function runCapture(command: string, cwd: string): Promise<CaptureResult> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(command, {
      cwd,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '1' },
    });

    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));

    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ stdout: out, exitCode: code ?? 0, durationMs: Date.now() - started }),
    );
  });
}
