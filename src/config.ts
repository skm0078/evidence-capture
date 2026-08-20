import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  return configSchema.parse(config);
}

export function loadConfig(dir: string): EvidenceConfig {
  const raw = readFileSync(join(dir, 'evidence.config.json'), 'utf8');
  return defineEvidence(JSON.parse(raw));
}
