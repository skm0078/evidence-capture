import { execSync } from 'node:child_process';

/**
 * Built once for the whole run rather than once per spawn-driven suite. Doing it
 * inside a `beforeAll` charged the compile to whichever test happened to be
 * first and made two suites pay for the same output - which is a slow suite, and
 * a slow suite is where flakiness hides.
 */
export default function setup(): void {
  execSync('npm run build', { cwd: process.cwd(), stdio: 'ignore' });
}
