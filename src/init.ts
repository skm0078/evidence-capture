import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Capture, EvidenceConfig } from './types';

const cap = (
  name: string,
  command: string,
  dependsOn: string[],
  requiresDocker = false,
): Capture => ({ name, mode: 'exec', command, dependsOn, requiresDocker, tier: 'cheap' });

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

  if (existsSync(pkgPath)) {
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const scripts = parsed.scripts ?? {};
    if (scripts.test) {
      out.push(cap('tests-passing', 'npm test', ['src/**', 'tests/**', 'package.json']));
    }
    if (scripts.typecheck) {
      out.push(cap('typecheck-passing', 'npm run typecheck', ['src/**', 'tsconfig.json']));
    }
  } else if (existsSync(join(dir, 'pyproject.toml')) || existsSync(join(dir, 'pytest.ini'))) {
    out.push(cap('tests-passing', 'pytest', ['**/*.py', 'pyproject.toml']));
  }

  if (existsSync(join(dir, 'docker-compose.yml')) || existsSync(join(dir, 'docker-compose.yaml'))) {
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
