import { simpleGit } from 'simple-git';
import micromatch from 'micromatch';
import type { Manifest } from './types';

export interface StalenessResult {
  stale: boolean;
  changedFiles: string[];
}

export async function currentSha(repoDir: string): Promise<string> {
  return (await simpleGit(repoDir).revparse(['HEAD'])).trim();
}

/**
 * Stale means "the code moved and the evidence did not", which is the failure
 * this check exists for - not fabrication, which the manifest already covers.
 *
 * Only paths matching dependsOn count. Without that narrowing, any commit
 * anywhere would invalidate every capture, the check would be permanently red,
 * and it would be switched off within a week.
 *
 * An unrecognised sha is stale rather than an error: a rebased or squashed
 * history should prompt a re-capture, not a crash.
 */
export async function checkStaleness(repoDir: string, m: Manifest): Promise<StalenessResult> {
  const git = simpleGit(repoDir);

  let diff: string;
  try {
    diff = await git.raw(['diff', '--name-only', `${m.gitSha}..HEAD`]);
  } catch {
    return { stale: true, changedFiles: [] };
  }

  const changed = diff
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  if (m.dependsOn.length === 0) {
    return { stale: changed.length > 0, changedFiles: changed };
  }

  const matched = micromatch(changed, m.dependsOn);
  return { stale: matched.length > 0, changedFiles: matched };
}
