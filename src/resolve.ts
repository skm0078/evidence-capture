import { posix } from 'node:path';

/**
 * A query string and a fragment address a response, not a file, and a browser
 * strips both before it fetches anything. Left attached they decided verdicts
 * in both directions: `evidence/x.png?raw=1` - the ordinary GitHub raw form -
 * failed because no such filename exists, while
 * `fabricated.png#/evidence/real.png` passed, because the marker search found
 * the evidence directory inside the part no reader ever sees.
 *
 * The fragment comes off first: a `?` after a `#` belongs to the fragment.
 */
export function stripLocation(ref: string): string {
  const [beforeFragment = ''] = ref.split('#');
  const [path = ''] = beforeFragment.split('?');
  return path;
}

/**
 * A published image may be referenced by a raw.githubusercontent URL rather
 * than a path, which is how the fabricated screenshots were embedded. Both
 * forms have to resolve to the same file, or the gate is trivially bypassed by
 * switching to the URL form.
 *
 * The configured directory is normalised first: written as `./evidence` or
 * `evidence/` it used to match nothing, so every real captured image fell
 * through to the declaration branch and the tool told the author to relabel
 * verified evidence as decoration - the gate coaching its own bypass.
 *
 * The answer is spelled with forward slashes on every platform. It is printed
 * as often as it is opened, and a manifest path that came back as
 * `evidence\tests-passing.json` was the one line of Windows output in a report
 * that spells every other path the way the post does.
 */
export function resolveToEvidence(ref: string, evidenceDir: string): string | null {
  const dir = evidenceDir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (dir === '') return null;

  const path = stripLocation(ref).replace(/\\/g, '/');
  const marker = `/${dir}/`;
  const at = path.indexOf(marker);
  if (at !== -1) return `${dir}/${posix.basename(path.slice(at + marker.length))}`;
  if (path.startsWith(`${dir}/`) || path.startsWith(`./${dir}/`)) {
    return `${dir}/${posix.basename(path)}`;
  }
  return servedAsRootedSuffix(path, dir);
}

/**
 * A static site serves files out of a publishing root that the URL does not
 * contain: captures land in `public/evidence`, and the reader fetches
 * `/evidence/shot.png`. Neither branch above sees those as the same file, so a
 * correct post failed as "neither captured nor declared" for an image the tool
 * had captured itself - and both remedies it printed were wrong, because the
 * image was already captured and calling a real run `decoration` is a lie.
 *
 * Matching is anchored on the whole directory rather than searched for, unlike
 * the full-directory branch above, which has to keep scanning because a
 * raw.githubusercontent URL carries the repo and branch in front of it. A
 * search on a short suffix would make `/vendor/evidence/x.png` resolve to a
 * manifest describing a different file entirely.
 */
function servedAsRootedSuffix(path: string, dir: string): string | null {
  const segments = dir.split('/');
  const refDir = posix.dirname(path.replace(/^\.?\//, ''));
  if (refDir === '.' || refDir === '') return null;

  // Only proper suffixes: the full directory is the branch above.
  for (let from = 1; from < segments.length; from += 1) {
    if (refDir === segments.slice(from).join('/')) {
      return `${dir}/${posix.basename(path)}`;
    }
  }
  return null;
}

export const manifestFor = (evidencePath: string): string =>
  evidencePath.replace(/\.[^.]+$/, '.json');
