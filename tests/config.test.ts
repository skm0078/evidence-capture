import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defineEvidence, loadConfig } from '../src/config';

const valid = {
  outputDir: 'evidence',
  captures: [{ name: 'tests-passing', mode: 'exec', command: 'npm test', dependsOn: ['src/**'] }],
};

describe('defineEvidence', () => {
  it('accepts a minimal valid config and applies defaults', () => {
    const c = defineEvidence(valid);
    expect(c.captures[0]?.name).toBe('tests-passing');
    expect(c.captures[0]?.requiresDocker).toBe(false);
    expect(c.captures[0]?.tier).toBe('cheap');
  });

  // This is the security model, not a style preference. A config that can carry
  // content is a config that can carry a fabrication.
  it('REJECTS a content field', () => {
    const evil = { ...valid, captures: [{ ...valid.captures[0], content: '<html>fake</html>' }] };
    expect(() => defineEvidence(evil)).toThrow(/unrecognized_keys|content/i);
  });

  it('REJECTS an html field', () => {
    const evil = { ...valid, captures: [{ ...valid.captures[0], html: '<b>fake</b>' }] };
    expect(() => defineEvidence(evil)).toThrow(/unrecognized_keys|html/i);
  });

  it('rejects an unknown mode', () => {
    const bad = { ...valid, captures: [{ ...valid.captures[0], mode: 'setContent' }] };
    expect(() => defineEvidence(bad)).toThrow();
  });

  it('rejects an empty command', () => {
    const bad = { ...valid, captures: [{ ...valid.captures[0], command: '' }] };
    expect(() => defineEvidence(bad)).toThrow();
  });

  it('rejects duplicate capture names', () => {
    const bad = { ...valid, captures: [valid.captures[0], valid.captures[0]] };
    expect(() => defineEvidence(bad)).toThrow(/duplicate/i);
  });
});

describe('defineEvidence rejection messages', () => {
  // Rejection was never the problem. These are the messages a reader gets
  // instead of a dumped issues array, so they have to name the key and both
  // sides of the mismatch.
  const why = (bad: unknown): string => {
    try {
      defineEvidence(bad);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    throw new Error('expected this config to be rejected');
  };

  it('names the file, the key, what was received and what was allowed', () => {
    const bad = { ...valid, captures: [{ ...valid.captures[0], mode: 'html' }] };
    expect(why(bad)).toBe(`evidence.config.json is not valid:
  captures[0].mode  got "html", expected "exec"`);
  });

  it('names the unknown key rather than reporting a code', () => {
    const evil = { ...valid, captures: [{ ...valid.captures[0], content: '<html>fake</html>' }] };
    expect(why(evil)).toMatch(/captures\[0\] {2}unknown key "content"/);
  });

  it('names a missing required field as missing', () => {
    const bad = { ...valid, captures: [{ mode: 'exec', command: 'npm test' }] };
    expect(why(bad)).toMatch(/captures\[0\].name {2}missing - expected string/);
  });

  it('names the bad tier and the tiers that exist', () => {
    const bad = { ...valid, captures: [{ ...valid.captures[0], tier: 'free' }] };
    expect(why(bad)).toMatch(/captures\[0\].tier {2}got "free", expected "cheap" or "expensive"/);
  });

  // The wording here was written by hand in a superRefine and was previously
  // buried in an issues dump nobody read.
  it('surfaces the duplicate-name message as written', () => {
    const bad = { ...valid, captures: [valid.captures[0], valid.captures[0]] };
    expect(why(bad)).toContain('duplicate capture name: tests-passing');
  });

  it('reports a top-level array without a key path to hang it on', () => {
    expect(why([])).toMatch(/got array, expected object/);
  });

  it('reports a top-level null', () => {
    expect(why(null)).toMatch(/got null, expected object/);
  });

  it('reports an empty captures list', () => {
    expect(why({ ...valid, captures: [] })).toMatch(/captures {2}Array must contain at least 1/);
  });
});

describe('loadConfig', () => {
  // Every command except init reads this file, so a crash here took three of
  // the four commands down in the same way.
  const inDir = (contents: string | null): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ev-cfg-'));
    if (contents !== null) writeFileSync(join(dir, 'evidence.config.json'), contents);
    return dir;
  };

  const why = (dir: string): string => {
    try {
      loadConfig(dir);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    throw new Error('expected this config to be rejected');
  };

  it('reads a valid config from disk', () => {
    const dir = inDir(JSON.stringify(valid));
    expect(loadConfig(dir).captures[0]?.name).toBe('tests-passing');
    rmSync(dir, { recursive: true, force: true });
  });

  // The most common failure of all: running any command before init.
  it('says which directory has no config, and what to run', () => {
    const dir = inDir(null);
    expect(why(dir)).toMatch(/No evidence.config.json in .+\. Run: evidence init/);
  });

  it('reports malformed JSON with the offending token', () => {
    expect(why(inDir('{ "outputDir": "evidence", "captures": [ }'))).toMatch(
      /evidence.config.json is not valid JSON - Unexpected token/,
    );
  });

  it('reports an empty config file as end of input', () => {
    expect(why(inDir(''))).toBe(
      'evidence.config.json is not valid JSON - Unexpected end of JSON input',
    );
  });

  it('reports a schema violation from disk the same way as in memory', () => {
    const bad = { ...valid, captures: [{ ...valid.captures[0], mode: 'html' }] };
    expect(why(inDir(JSON.stringify(bad)))).toBe(`evidence.config.json is not valid:
  captures[0].mode  got "html", expected "exec"`);
  });

  // The file is named once, by the loader. A second label from the reader would
  // read as evidence.config.json evidence.config.json.
  it('names the file exactly once', () => {
    const occurrences = why(inDir('')).match(/evidence\.config\.json/g);
    expect(occurrences).toHaveLength(1);
  });
});
