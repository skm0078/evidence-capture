#!/usr/bin/env node
import { join } from 'node:path';
import { loadConfig } from './config';
import { UserError, describeThrown } from './errors';
import { initConfig } from './init';
import { runCapture } from './capture/exec';
import { renderPng } from './render';
import { writeManifest, readManifest } from './manifest';
import { checkStaleness, currentSha } from './staleness';
import { lintPost, type ImageFinding } from './lint';
import { containWarnings, err, indent, out, safeValue } from './report/emit';
import { printPost, printRemedies, summarize } from './report/lint';
import { listDir, makeDir, probe, writeTextFile } from './sys/files';
import type { Manifest } from './types';

const TOOL_VERSION = '0.1.0';
const cwd = process.cwd();

/**
 * Three codes, on the axis of who fixes it.
 *
 * With one non-zero code, a CI job cannot tell "this post contains an image
 * nobody captured" from "the gate did not run on this machine" without scraping
 * stderr - and those need opposite responses. The second one, left
 * indistinguishable, is what eventually gets a gate marked continue-on-error,
 * after which it is green on real violations too.
 */
const CLEAN = 0;
const VIOLATION = 1;
const NO_VERDICT = 2;

function cmdInit(): number {
  const path = join(cwd, 'evidence.config.json');
  // The config is hand-edited after init, so overwriting one is destroying
  // work. init only ever creates.
  if (probe(path) !== 'absent') {
    err('evidence.config.json is already here. Edit it, or delete it first to start over.');
    return NO_VERDICT;
  }

  const cfg = initConfig(cwd);
  if (cfg.captures.length === 0) {
    err('No project type detected. Write evidence.config.json by hand.');
    return NO_VERDICT;
  }
  writeTextFile(path, `${JSON.stringify(cfg, null, 2)}\n`);
  out(`Wrote evidence.config.json with ${cfg.captures.length} captures:`);
  for (const c of cfg.captures) out(`  ${safeValue(c.name)}  ${safeValue(c.command)}`);
  return CLEAN;
}

async function cmdCapture(): Promise<number> {
  const cfg = loadConfig(cwd);
  const outDir = join(cwd, cfg.outputDir);
  makeDir(outDir);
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
    out(`  ${safeValue(c.name)}  exit ${r.exitCode}  ${(r.durationMs / 1000).toFixed(1)}s`);
  }
  return CLEAN;
}

/** A doctored manifest is a finding about the evidence, not a reason to stop. */
function verifyOne(name: string, mPath: string): Promise<boolean> {
  let manifest: Manifest;
  try {
    manifest = readManifest(mPath);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    err(`  ${safeValue(name)}  UNUSABLE manifest\n${indent(e.message)}`);
    return Promise.resolve(false);
  }
  return checkStaleness(cwd, manifest).then((res) => {
    if (!res.stale) {
      out(`  ${safeValue(name)}  fresh`);
      return true;
    }
    const what = res.changedFiles.join(', ') || 'unknown sha';
    err(`  ${safeValue(name)}  STALE - changed since capture: ${safeValue(what)}`);
    return false;
  });
}

async function cmdVerify(ciOnly: boolean): Promise<number> {
  const cfg = loadConfig(cwd);
  const outDir = join(cwd, cfg.outputDir);
  if (probe(outDir) === 'absent' || listDir(outDir).length === 0) {
    err(`No evidence in ${cfg.outputDir}/. Run: evidence capture`);
    return VIOLATION;
  }

  let failed = 0;
  for (const c of cfg.captures) {
    if (ciOnly && c.requiresDocker) {
      out(`  ${safeValue(c.name)}  skipped (requiresDocker)`);
      continue;
    }
    const mPath = join(outDir, `${c.name}.json`);
    if (probe(mPath) !== 'present') {
      err(`  ${safeValue(c.name)}  MISSING manifest`);
      failed++;
      continue;
    }
    if (!(await verifyOne(c.name, mPath))) failed++;
  }

  if (failed > 0) err(`\n${failed} stale, missing or unusable. Re-run: evidence capture`);
  return failed > 0 ? VIOLATION : CLEAN;
}

function cmdLint(paths: string[]): number {
  if (paths.length === 0) {
    err('usage: evidence lint <post.md> [more.md ...]');
    return NO_VERDICT;
  }
  const cfg = loadConfig(cwd);
  const failing: ImageFinding[] = [];
  let unreadable = 0;

  // Reported as each post is examined, not collected first: whatever went wrong
  // on the last post must not cost the reader the verdicts already reached.
  // One stream for the whole report.
  //
  // Findings went to stdout and the remedies that answer them to stderr, so
  // redirecting either half left the other half talking about nothing: a FAIL
  // with no advice, or advice naming a file the reader cannot see. The verdict
  // is what this command produces, and a produced result belongs on stdout;
  // stderr is left for the things that are not a report - usage, an unreadable
  // config, a contained library warning.
  for (const p of paths) {
    const r = lintPost(p, cwd, cfg.outputDir);
    // A CI log full of Node stack traces buries the finding that matters, and
    // an unreadable post must not take the verdict on the others down with it.
    if (r.problem !== undefined) {
      out(`  FAIL ${safeValue(r.post)}\n${indent(r.problem)}`);
      unreadable++;
      continue;
    }
    printPost(r);
    failing.push(...r.findings.filter((f) => !f.ok));
  }

  if (failing.length > 0) {
    out(`\n${summarize(failing)}`);
    printRemedies(failing);
  }
  // Counted apart from the images: telling an author to declare an image in a
  // post that could not be opened is advice about a file that may not exist.
  if (unreadable > 0) out(`\n${unreadable} post(s) could not be linted.`);

  return failing.length + unreadable > 0 ? VIOLATION : CLEAN;
}

async function main(): Promise<number> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'init') return cmdInit();
  if (cmd === 'capture') return cmdCapture();
  if (cmd === 'verify') return cmdVerify(rest.includes('--ci-only'));
  if (cmd === 'lint') return cmdLint(rest);
  err('usage: evidence <init|capture|verify [--ci-only]|lint <post.md...>>');
  return NO_VERDICT;
}

/**
 * Every command returns a code; nothing below this point may reach Node's own
 * unhandled-rejection handler, which prints the error object and a stack and
 * exits before the tool's own exit codes are ever consulted.
 *
 * A stack trace is never printed. Bad input is answered by the message the
 * thrower wrote, and a fault in this tool is at least readable as one line.
 *
 * Anything that escapes a command means that command reached no verdict, which
 * is the one thing exit 2 is for.
 */
function reportFailure(e: unknown): number {
  err(e instanceof UserError ? e.message : `evidence: ${describeThrown(e)}`);
  return NO_VERDICT;
}

containWarnings();

void main()
  .catch(reportFailure)
  .then((code) => {
    // process.exit discards whatever is still queued for a pipe, and CI reads
    // this tool through a pipe. Setting the code lets the writes drain first.
    process.exitCode = code;
  });
