#!/usr/bin/env node
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config';
import { initConfig } from './init';
import { runCapture } from './capture/exec';
import { renderPng } from './render';
import { writeManifest, readManifest } from './manifest';
import { checkStaleness, currentSha } from './staleness';
import { lintPost } from './lint';
import type { Manifest } from './types';

const TOOL_VERSION = '0.1.0';
const cwd = process.cwd();

function cmdInit(): number {
  const cfg = initConfig(cwd);
  if (cfg.captures.length === 0) {
    console.error('No project type detected. Write evidence.config.json by hand.');
    return 1;
  }
  writeFileSync(join(cwd, 'evidence.config.json'), `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  console.log(`Wrote evidence.config.json with ${cfg.captures.length} captures:`);
  for (const c of cfg.captures) console.log(`  ${c.name}  ${c.command}`);
  return 0;
}

async function cmdCapture(): Promise<number> {
  const cfg = loadConfig(cwd);
  const outDir = join(cwd, cfg.outputDir);
  mkdirSync(outDir, { recursive: true });
  const sha = await currentSha(cwd);

  for (const c of cfg.captures) {
    const r = await runCapture(c.command, cwd);
    const meta: Manifest = {
      name: c.name,
      command: c.command,
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      capturedAt: new Date().toISOString(),
      gitSha: sha.slice(0, 7),
      platform: `${process.platform}/${process.arch}`,
      dependsOn: c.dependsOn,
      tier: c.tier,
      // Only a CI run can honestly claim this. A local capture that set it true
      // would be a smaller version of the problem this tool exists to fix.
      verifiedInCI: false,
      toolVersion: TOOL_VERSION,
      rawOutput: r.stdout,
    };
    await renderPng(r.stdout, meta, join(outDir, `${c.name}.png`));
    writeManifest(join(outDir, `${c.name}.json`), meta);
    console.log(`  ${c.name}  exit ${r.exitCode}  ${(r.durationMs / 1000).toFixed(1)}s`);
  }
  return 0;
}

async function cmdVerify(ciOnly: boolean): Promise<number> {
  const cfg = loadConfig(cwd);
  const outDir = join(cwd, cfg.outputDir);
  if (!existsSync(outDir) || readdirSync(outDir).length === 0) {
    console.error(`No evidence in ${cfg.outputDir}/. Run: evidence capture`);
    return 1;
  }

  let failed = 0;
  for (const c of cfg.captures) {
    if (ciOnly && c.requiresDocker) {
      console.log(`  ${c.name}  skipped (requiresDocker)`);
      continue;
    }
    const mPath = join(outDir, `${c.name}.json`);
    if (!existsSync(mPath)) {
      console.error(`  ${c.name}  MISSING manifest`);
      failed++;
      continue;
    }
    const res = await checkStaleness(cwd, readManifest(mPath));
    if (res.stale) {
      const what = res.changedFiles.join(', ') || 'unknown sha';
      console.error(`  ${c.name}  STALE - changed since capture: ${what}`);
      failed++;
    } else {
      console.log(`  ${c.name}  fresh`);
    }
  }

  if (failed > 0) console.error(`\n${failed} stale or missing. Re-run: evidence capture`);
  return failed > 0 ? 1 : 0;
}

function cmdLint(paths: string[]): number {
  if (paths.length === 0) {
    console.error('usage: evidence lint <post.md> [more.md ...]');
    return 1;
  }
  const cfg = loadConfig(cwd);
  let failed = 0;

  for (const p of paths) {
    if (!existsSync(p)) {
      // A CI log full of Node stack traces buries the finding that matters.
      console.error(`  FAIL ${p}
         file not found`);
      failed++;
      continue;
    }
    const r = lintPost(p, cwd, cfg.outputDir);
    console.log(r.post);
    for (const f of r.findings) {
      const mark = f.ok ? '  ok  ' : '  FAIL';
      console.log(`${mark} ${f.ref}
         ${f.reason}`);
      if (!f.ok) failed++;
    }
  }

  if (failed > 0) {
    console.error(`
${failed} image(s) neither captured nor declared.`);
    console.error('Capture it, or declare it in frontmatter:');
    console.error('  images:');
    console.error('    "diagram.png": explanation   # a diagram, not a real run');
    console.error('    "hero.jpg": decoration       # claims nothing');
  }
  return failed > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  let code: number;
  if (cmd === 'init') code = cmdInit();
  else if (cmd === 'capture') code = await cmdCapture();
  else if (cmd === 'verify') code = await cmdVerify(rest.includes('--ci-only'));
  else if (cmd === 'lint') code = cmdLint(rest);
  else {
    console.error('usage: evidence <init|capture|verify [--ci-only]|lint <post.md...>>');
    code = 1;
  }
  process.exit(code);
}

void main();
