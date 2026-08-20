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
