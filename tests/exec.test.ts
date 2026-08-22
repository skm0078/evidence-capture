import { describe, it, expect } from 'vitest';
import { runCapture } from '../src/capture/exec';

describe('runCapture', () => {
  it('captures stdout and a zero exit code', async () => {
    const r = await runCapture('node -e "console.log(\'hello\')"', process.cwd());
    expect(r.stdout).toContain('hello');
    expect(r.exitCode).toBe(0);
  });

  // A failing command is still evidence - of failure. Capturing it must not throw.
  it('captures a non-zero exit code without throwing', async () => {
    const r = await runCapture('node -e "process.exit(3)"', process.cwd());
    expect(r.exitCode).toBe(3);
  });

  it('merges stderr into the captured output', async () => {
    const r = await runCapture('node -e "console.error(\'to-stderr\')"', process.cwd());
    expect(r.stdout).toContain('to-stderr');
  });

  it('sets FORCE_COLOR so tools emit ANSI without a TTY', async () => {
    const r = await runCapture('node -e "console.log(process.env.FORCE_COLOR)"', process.cwd());
    expect(r.stdout.trim()).toBe('1');
  });

  it('records a duration', async () => {
    const r = await runCapture('node -e "0"', process.cwd());
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });
});

/**
 * A capture that never returns is worse in CI than any parse hole: it holds a
 * runner until the job times out, prints nothing, and gets the gate disabled.
 */
describe('runCapture bounds what it will wait for and what it will keep', () => {
  it('kills a command that never exits, and says so', async () => {
    const forever = 'node -e "setInterval(() => {}, 1000)"';
    await expect(runCapture(forever, process.cwd(), 500)).rejects.toThrow(/timed out/);
  });

  it('leaves a command that finishes in time alone', async () => {
    const r = await runCapture('node -e "console.log(\'quick\')"', process.cwd(), 30_000);
    expect(r.stdout).toContain('quick');
  });

  // The accumulator ends up in rawOutput, which is committed. It also used to
  // grow without limit inside a stream handler, where the RangeError it would
  // eventually throw was on a later tick and could not be caught.
  it('caps enormous output and marks where it stopped', async () => {
    const flood =
      'node -e "const s=\'x\'.repeat(1024*1024); for (let i=0;i<12;i++) process.stdout.write(s)"';
    const r = await runCapture(flood, process.cwd(), 60_000);
    expect(r.stdout.length).toBeLessThan(9 * 1024 * 1024);
    expect(r.stdout).toMatch(/\[output truncated at 8 MB by evidence capture\]$/);
  });

  // Decoded once over the joined bytes, so a character split across two chunk
  // boundaries cannot be mangled at the seam.
  it('keeps multi-byte characters intact across chunk boundaries', async () => {
    const many = 'node -e "process.stdout.write(\'é\'.repeat(200000))"';
    const r = await runCapture(many, process.cwd(), 60_000);
    expect(r.stdout).not.toContain('�');
    expect(r.stdout.length).toBe(200_000);
  });
});
