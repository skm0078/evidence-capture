import { posix } from 'node:path';

/** Runs of escapes are decoded together, because one character may be several. */
const PERCENT_ESCAPES = /(?:%[0-9A-Fa-f]{2})+/g;

/**
 * Percent escapes are how a URL spells a character a path may not carry
 * literally, and decoding them is the reader's half of the round trip. A
 * malformed escape is left exactly as written rather than throwing: this runs on
 * whatever an author typed, and refusing the whole post over one stray `%` would
 * be the gate failing a correct post.
 */
function decodeEscapes(path: string): string {
  return path.replace(PERCENT_ESCAPES, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/**
 * The path a reader's browser actually fetches: no query, no fragment, and
 * percent escapes resolved back to the characters they stand for.
 *
 * A query string and a fragment address a response, not a file, and a browser
 * strips both before it fetches anything. Left attached they decided verdicts
 * in both directions: `evidence/x.png?raw=1` - the ordinary GitHub raw form -
 * failed because no such filename exists, while
 * `fabricated.png#/evidence/real.png` passed, because the marker search found
 * the evidence directory inside the part no reader ever sees.
 *
 * The fragment comes off first: a `?` after a `#` belongs to the fragment. The
 * escapes come off last, for the same reason in miniature: `%23` is a hash in
 * the filename, and decoding before the split would have turned it into the
 * fragment marker and thrown the rest of the name away.
 *
 * Encoded spellings are not exotic. `evidence/caf%C3%A9.png` and
 * `evidence/load%20test.png` are what an editor writes on paste or drag-drop,
 * and what a CommonMark renderer emits for the same destination written plainly.
 * Sought under the encoded name, the manifest was never found - and no
 * declaration could rescue it either, because a path under the evidence
 * directory is answered by a manifest or not at all.
 */
export function fetchedPath(ref: string): string {
  const [beforeFragment = ''] = ref.split('#');
  const [path = ''] = beforeFragment.split('?');
  return decodeEscapes(path);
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

  const path = fetchedPath(ref).replace(/\\/g, '/');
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
