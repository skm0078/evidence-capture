import { z } from 'zod';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { UserError, describeIssues, inFile, readJsonFile } from './errors';
import type { EvidenceConfig } from './types';

// .strict() is the whole security model. An unknown key - `content`, `html`,
// anything an author could use to supply their own output - is a hard error
// rather than a silently ignored field.
const captureSchema = z
  .object({
    name: z.string().min(1),
    mode: z.literal('exec'),
    command: z.string().min(1),
    dependsOn: z.array(z.string()).default([]),
    requiresDocker: z.boolean().default(false),
    tier: z.enum(['cheap', 'expensive']).default('cheap'),
  })
  .strict();

const configSchema = z
  .object({
    outputDir: z.string().min(1).default('evidence'),
    captures: z.array(captureSchema).min(1),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    for (const c of cfg.captures) {
      if (seen.has(c.name)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate capture name: ${c.name}` });
      }
      seen.add(c.name);
    }
  });

export function defineEvidence(config: unknown): EvidenceConfig {
  const parsed = configSchema.safeParse(config);
  if (!parsed.success) {
    throw new UserError(describeIssues('evidence.config.json', parsed.error.issues));
  }
  return parsed.data;
}

export function loadConfig(dir: string): EvidenceConfig {
  const path = join(dir, 'evidence.config.json');
  // Kept apart from a malformed config on purpose: the remedy is different, and
  // this is what every command hits when it runs before init.
  if (!existsSync(path)) {
    throw new UserError(`No evidence.config.json in ${dir}. Run: evidence init`);
  }

  let raw: unknown;
  try {
    raw = readJsonFile(path);
  } catch (e) {
    throw inFile('evidence.config.json', e);
  }
  return defineEvidence(raw);
}
