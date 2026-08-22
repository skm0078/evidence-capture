import { simpleGit } from 'simple-git';
import micromatch from 'micromatch';
import { UserError, describeThrown } from './errors';
import type { Manifest } from './types';

export interface StalenessResult {
  stale: boolean;
  changedFiles: string[];
}

/**
 * On a failure git echoes the argument it choked on before explaining itself,
 * so an unborn HEAD leads with the word "HEAD" and says nothing. The line that
 * carries the reason is the one git marked fatal.
 */
function gitReason(message: string): string {
  const lines = message
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.find((l) => l.startsWith('fatal:')) ?? lines[0] ?? '';
}

/**
 * No repository, and a repository with no commits yet, have the same
 * consequence: nothing to name the capture after. Evidence that cannot say
 * which commit it came from is not checkable, so this stops rather than
 * recording a placeholder. git's own line is kept because it is the only thing
 * that tells the two causes apart.
 */
export async function currentSha(repoDir: string): Promise<string> {
  try {
    return (await simpleGit(repoDir).revparse(['HEAD'])).trim();
  } catch (e) {
    throw new UserError(`No git commit to record this capture against.
${gitReason(describeThrown(e))}`);
  }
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
