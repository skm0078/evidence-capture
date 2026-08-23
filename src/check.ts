/**
 * The verdict on one image ref: manifest, declaration, or neither.
 *
 * Split out of lint.ts, which now holds only what a post-level verdict needs -
 * the census, and the refusal path. The two answer different questions, and the
 * one that decides whether a single embed passes is the one that has to be read
 * closely.
 */
import { join, posix } from 'node:path';
import { UserError } from './errors';
import { readManifest } from './manifest';
import type { ImageKind } from './read/declarations';
import { fetchedPath, manifestFor, resolveToEvidence } from './resolve';
import { isDataUri } from './scan/data-uri';
import type { ImageRef } from './scan/ref';
import { probe } from './sys/files';

/**
 * A failure carries what would fix it. Telling an author to declare an image in
 * frontmatter is wrong advice for one that lives under the evidence directory:
 * the only remedy there is to capture it or move it, and a gate that gives an
 * unfollowable instruction is a gate that gets switched off.
 */
export type Remedy = 'none' | 'declare' | 'capture' | 'fix' | 'inline';

export interface ImageFinding {
  ref: string;
  line: number;
  kind: ImageKind | 'undeclared';
  ok: boolean;
  reason: string;
  remedy: Remedy;
}

/**
 * The manifest is opened and validated, not merely counted.
 *
 * A presence check alone meant `touch evidence/anything.json` passed the gate,
 * with no captured run and no image on disk behind it - which falsifies the one
 * claim this tool makes. A failure here is a finding rather than a throw, so a
 * single unreadable manifest cannot take down the verdict on the rest of the
 * post.
 */
function checkEvidence(ref: ImageRef, repoRoot: string, evidencePath: string): ImageFinding {
  const base = {
    ref: ref.ref,
    line: ref.line,
    kind: 'undeclared' as const,
    ok: false,
    remedy: 'capture' as const,
  };
  const manifestPath = manifestFor(evidencePath);
  const presence = probe(join(repoRoot, manifestPath));

  if (presence === 'absent') {
    return { ...base, reason: `looks like evidence but has no manifest at ${manifestPath}` };
  }
  if (presence === 'unreadable') {
    return { ...base, reason: `its manifest at ${manifestPath} exists but cannot be read` };
  }

  try {
    readManifest(join(repoRoot, manifestPath));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { ...base, reason: `its manifest at ${manifestPath} is not a valid manifest` };
  }

  if (probe(join(repoRoot, evidencePath)) !== 'present') {
    return { ...base, reason: `its manifest at ${manifestPath} exists but ${evidencePath} does not` };
  }
  return {
    ref: ref.ref,
    line: ref.line,
    kind: 'evidence',
    ok: true,
    reason: 'manifest present',
    remedy: 'none',
  };
}

/**
 * A declaration is matched against the path a reader fetches, so `hero.jpg`
 * still covers `hero.jpg?v=2` and `caf%C3%A9.png` is covered by the accented
 * name an author would type. The ref as written is tried first, because for a
 * ref this tool could not read there is no path to strip, and the printed
 * spelling is the only one an author can be told to copy.
 */
function declarationOf(ref: string, declared: Map<string, ImageKind>): ImageKind | undefined {
  const path = fetchedPath(ref);
  return declared.get(ref) ?? declared.get(path) ?? declared.get(posix.basename(path));
}

const declaredFinding = (ref: ImageRef, kind: ImageKind): ImageFinding => ({
  ref: ref.ref,
  line: ref.line,
  kind,
  ok: true,
  reason: `declared ${kind}`,
  remedy: 'none',
});

export function checkRef(
  ref: ImageRef,
  repoRoot: string,
  evidenceDir: string,
  declared: Map<string, ImageKind>,
): ImageFinding {
  const kind = declarationOf(ref.ref, declared);

  // An embed this tool could not resolve is reported, never skipped: a source
  // computed at build time or a reference label with no definition is precisely
  // a case where the gate must say it cannot check, rather than stay quiet.
  //
  // Saying so is not the same as leaving no way out. This branch used to return
  // before the declaration was ever looked up, so a ref carrying a problem had
  // no passing state at all: an MDX `<Image src={hero} />` - the only form
  // next/image optimises - could not be made to pass by any frontmatter the
  // author wrote. A gate with an unreachable green is a gate that gets removed.
  if (ref.problem !== undefined) {
    if (kind !== undefined) return declaredFinding(ref, kind);
    return {
      ref: ref.ref,
      line: ref.line,
      kind: 'undeclared',
      ok: false,
      reason: ref.problem,
      remedy: 'fix',
    };
  }

  // An inline image needs a declaration and can never need a manifest.
  //
  // The bytes are in the post, so there is no file to capture and no path to
  // resolve - which is why this is answered before the evidence directory is
  // consulted at all. Exempting it instead was the tempting reading, and it is
  // the wrong one: a fabricated screenshot pasted in as base64 would then be the
  // one embed the gate had nothing to say about, which is the whole failure this
  // tool exists to stop, reachable by anyone who knows the trick.
  if (isDataUri(ref.ref)) {
    if (kind !== undefined) return declaredFinding(ref, kind);
    return {
      ref: ref.ref,
      line: ref.line,
      kind: 'undeclared',
      ok: false,
      reason: 'inline image data, which no manifest can back - declare what it claims',
      remedy: 'inline',
    };
  }

  // The evidence directory is checked before any declaration: an image that
  // lives there claims a captured run, and that claim is answered by a manifest
  // or not at all.
  const evidencePath = resolveToEvidence(ref.ref, evidenceDir);
  if (evidencePath !== null) return checkEvidence(ref, repoRoot, evidencePath);

  if (kind !== undefined) return declaredFinding(ref, kind);
  return {
    ref: ref.ref,
    line: ref.line,
    kind: 'undeclared',
    ok: false,
    reason: 'no manifest and not declared as explanation or decoration',
    remedy: 'declare',
  };
}
