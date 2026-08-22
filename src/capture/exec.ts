import { spawn } from 'node:child_process';
import { UserError } from '../errors';
import type { CaptureResult } from '../types';

/**
 * The accumulator is bounded because what it holds is published: it goes into
 * `rawOutput` in the manifest, which is committed. It also used to be built by
 * `out += chunk` inside a stream handler, so past roughly half a gigabyte the
 * RangeError was thrown on a later tick, outside the promise, where nothing
 * could catch it. A cap makes that unreachable rather than merely unlikely.
 */
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * A command that never exits is worse in CI than any parse hole: it holds a
 * runner until the job times out, with no output explaining why, and that is
 * what gets a gate disabled.
 */
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

class BoundedOutput {
  private readonly chunks: Buffer[] = [];
  private bytes = 0;
  private truncated = false;

  add(chunk: Buffer): void {
    if (this.bytes >= MAX_OUTPUT_BYTES) {
      this.truncated = true;
      return;
    }
    const room = MAX_OUTPUT_BYTES - this.bytes;
    const kept = chunk.length <= room ? chunk : chunk.subarray(0, room);
    if (kept.length < chunk.length) this.truncated = true;
    this.chunks.push(kept);
    this.bytes += kept.length;
  }

  // Decoded once, over the joined bytes, so a multi-byte character split across
  // two chunks cannot be mangled at the seam.
  text(): string {
    const joined = Buffer.concat(this.chunks).toString('utf8');
    const mb = Math.round(MAX_OUTPUT_BYTES / (1024 * 1024));
    return this.truncated ? `${joined}\n[output truncated at ${mb} MB by evidence capture]` : joined;
  }
}

/**
 * `shell: true` means the child is the shell, not the command. Killing the
 * shell on Windows leaves the real process running and holding the pipes open,
 * so the timeout would fire and then wait forever anyway. The whole tree has to
 * go, and only the platform knows how.
 */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {
      // Nothing further to try; the timeout has already been reported.
    });
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

/**
 * Runs a command and captures what it actually printed.
 *
 * FORCE_COLOR=1 is why the output has colour at all: stdout here is a pipe, not
 * a TTY, so tools like jest strip ANSI by default. Verified on Windows - jest
 * emits full escapes through a pipe with this set, so no pty is needed.
 *
 * A non-zero exit does not reject. A failing command is still evidence, and the
 * exit code is part of what gets published in the footer. A command that never
 * finishes is a different thing, and does reject.
 */
export function runCapture(
  command: string,
  cwd: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<CaptureResult> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(command, {
      cwd,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '1' },
    });

    const collected = new BoundedOutput();
    child.stdout.on('data', (d: Buffer) => collected.add(d));
    child.stderr.on('data', (d: Buffer) => collected.add(d));

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killTree(child.pid);
      const seconds = (timeoutMs / 1000).toFixed(0);
      reject(new UserError(`Capture timed out after ${seconds}s and was killed: ${command}`));
    }, timeoutMs);
    timer.unref();

    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout: collected.text(), exitCode: code ?? 0, durationMs: Date.now() - started });
    });
  });
}
