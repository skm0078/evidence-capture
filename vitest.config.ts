import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/support/build.ts'],
    /**
     * Several suites spawn real processes - the CLI, and git - because what they
     * assert is the exit code and the stream a line went to, which is not
     * observable from inside the module. Under the 5s default those tests were
     * measured at 1.8-4.6s of genuine work, so a slow machine turned a correct
     * tool into a red build. The budget is raised rather than the coverage cut:
     * a flaky gate erodes exactly the trust the gate exists to create.
     */
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
