import { join } from 'node:path';
import { z } from 'zod';
import { inFile } from './errors';
import { probe, readJsonFile } from './sys/files';
import type { Capture, EvidenceConfig } from './types';

// Detection is best-effort, so a package.json this tool cannot read scripts from
// yields no captures rather than an error. That already has a report of its own
// - "no project type detected" - and refusing to run over a field init never
// needed would be worse. A malformed file is still a hard error: that is the
// difference between a field being absent and the file being unreadable.
const packageSchema = z
  .object({ scripts: z.record(z.string(), z.string()).catch({}) })
  .catch({ scripts: {} });

const cap = (
  name: string,
  command: string,
  dependsOn: string[],
  requiresDocker = false,
): Capture => ({ name, mode: 'exec', command, dependsOn, requiresDocker, tier: 'cheap' });

/** Detection asks a three-state probe: an unreadable file is not an absent one. */
const present = (path: string): boolean => probe(path) !== 'absent';

/**
 * Detection exists because setup cost, not feature depth, is the constraint at
 * 1-2 projects a week. Fifty projects times a hand-written config is hours of
 * pure friction, and friction is what produced the fabricated screenshots.
 *
 * Only emits captures for things that actually exist. Emitting `npm run
 * typecheck` for a project without that script would generate evidence of a
 * failure the project does not have.
 */
export function detectCaptures(dir: string): Capture[] {
  const out: Capture[] = [];
  const pkgPath = join(dir, 'package.json');

  if (present(pkgPath)) {
    let pkg: unknown;
    try {
      pkg = readJsonFile(pkgPath);
    } catch (e) {
      throw inFile('package.json', e);
    }
    const { scripts } = packageSchema.parse(pkg);
    if (scripts.test) {
      out.push(cap('tests-passing', 'npm test', ['src/**', 'tests/**', 'package.json']));
    }
    if (scripts.typecheck) {
      out.push(cap('typecheck-passing', 'npm run typecheck', ['src/**', 'tsconfig.json']));
    }
  } else if (present(join(dir, 'pyproject.toml')) || present(join(dir, 'pytest.ini'))) {
    out.push(cap('tests-passing', 'pytest', ['**/*.py', 'pyproject.toml']));
  }

  if (present(join(dir, 'docker-compose.yml')) || present(join(dir, 'docker-compose.yaml'))) {
    out.push(
      cap(
        'docker-compose-up',
        'docker compose up -d --build && docker compose ps',
        ['docker-compose.yml', 'Dockerfile'],
        true,
      ),
    );
  }

  return out;
}

export function initConfig(dir: string): EvidenceConfig {
  return { outputDir: 'evidence', captures: detectCaptures(dir) };
}
