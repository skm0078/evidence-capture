import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import {
  UserError,
  describeIssue,
  describeIssues,
  describeThrown,
  inFile,
  issuePath,
} from '../src/errors';
import { readJsonFile, readTextFile } from '../src/sys/files';

// Real zod issues rather than hand-written literals. An issue object invented
// here would agree with the formatter by construction and prove nothing about
// the shapes zod actually emits.
const issuesFrom = (schema: z.ZodTypeAny, value: unknown): z.ZodIssue[] => {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error('expected this schema to reject this value');
  return parsed.error.issues;
};

const kind = z.enum(['explanation', 'decoration']);
const capture = z
  .object({ name: z.string().min(1), mode: z.literal('exec'), tier: kind.optional() })
  .strict();
const config = z.object({ captures: z.array(capture).min(1) }).strict();

const only = (schema: z.ZodTypeAny, value: unknown): string => {
  const [issue] = issuesFrom(schema, value);
  if (!issue) throw new Error('expected at least one issue');
  return describeIssue(issue);
};

describe('issuePath', () => {
  it('renders array indices and nested keys the way a config file reads', () => {
    expect(issuePath(['captures', 0, 'mode'])).toBe('captures[0].mode');
  });

  // Image refs contain dots and slashes, so dotted notation would produce a
  // path that does not exist in the file the author has open.
  it('brackets a key that is not an identifier', () => {
    expect(issuePath(['images', 'diagram.png'])).toBe('images["diagram.png"]');
  });

  it('renders an empty path as empty, so the caller can omit it', () => {
    expect(issuePath([])).toBe('');
  });
});

describe('describeIssue', () => {
  // Every branch below exists because the catalogue of real crashes produced
  // that zod issue code. They are not hypothetical shapes.
  it('names what was received and what was allowed for a bad enum value', () => {
    const d = only(z.record(z.string(), kind), { 'diagram.png': 'chart' });
    expect(d).toBe('got "chart", expected "explanation" or "decoration"');
  });

  it('names what was received and what was allowed for a bad literal', () => {
    const d = only(config, { captures: [{ name: 'a', mode: 'html' }] });
    expect(d).toBe('got "html", expected "exec"');
  });

  it('reports a missing required field as missing rather than as undefined', () => {
    const d = only(config, { captures: [{ mode: 'exec' }] });
    expect(d).toBe('missing - expected string');
  });

  it('names the unknown key, which is the whole point of the strict schema', () => {
    const d = only(config, { captures: [{ name: 'a', mode: 'exec', content: '<b>fake</b>' }] });
    expect(d).toMatch(/unknown key "content"/);
  });

  // Zod spells an enum union one way in `expected` and the options array
  // another. One run of the tool must not show both spellings.
  it('spells the allowed set the same way whichever code zod reports', () => {
    const badValue = only(z.record(z.string(), kind), { 'a.png': 'chart' });
    const badType = only(z.record(z.string(), kind), { 'a.png': 3 });
    expect(badValue).toContain('"explanation" or "decoration"');
    expect(badType).toContain('"explanation" or "decoration"');
  });

  // A message written by hand in a superRefine is better than anything a
  // formatter could derive, and it was previously never seen by anyone.
  it('passes through a hand-written message unaltered', () => {
    const dup = z.array(z.string()).superRefine((_v, ctx) => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'duplicate capture name: t' });
    });
    expect(only(dup, [])).toBe('duplicate capture name: t');
  });
});

describe('describeIssues', () => {
  it('names the file and indents each issue under it', () => {
    const text = describeIssues(
      'evidence.config.json',
      issuesFrom(config, { captures: [{ name: 'a', mode: 'html' }] }),
    );
    expect(text).toBe(`evidence.config.json is not valid:
  captures[0].mode  got "html", expected "exec"`);
  });

  it('reports every issue, not just the first', () => {
    const text = describeIssues('post.md', issuesFrom(z.record(z.string(), kind), { a: 1, b: true }));
    expect(text).toMatch(/a {2}got number/);
    expect(text).toMatch(/b {2}got boolean/);
  });
});

describe('file readers', () => {
  const scratch = (): string => mkdtempSync(join(tmpdir(), 'ev-err-'));

  it('reports a missing file as a fragment a caller can compose', () => {
    const dir = scratch();
    expect(() => readTextFile(join(dir, 'nope.md'))).toThrow(UserError);
    expect(() => readTextFile(join(dir, 'nope.md'))).toThrow(/file not found/);
    rmSync(dir, { recursive: true, force: true });
  });

  // existsSync answers true for a directory, so no guard above the read can
  // catch this. `evidence lint docs/` is the way it happens.
  it('reports a directory as a directory rather than letting EISDIR escape', () => {
    const dir = scratch();
    mkdirSync(join(dir, 'posts'));
    expect(() => readTextFile(join(dir, 'posts'))).toThrow(/is a directory, not a file/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the token and offset from a JSON syntax error', () => {
    const dir = scratch();
    const p = join(dir, 'bad.json');
    writeFileSync(p, '{ "outputDir": "evidence", "captures": [ }');
    expect(() => readJsonFile(p)).toThrow(/is not valid JSON/);
    expect(() => readJsonFile(p)).toThrow(/Unexpected token/);
    rmSync(dir, { recursive: true, force: true });
  });

  // An empty config file previously produced three near-blank lines before the
  // real message, which reads as the tool itself being broken.
  it('reports an empty file as end of input rather than as nothing at all', () => {
    const dir = scratch();
    const p = join(dir, 'empty.json');
    writeFileSync(p, '');
    expect(() => readJsonFile(p)).toThrow(/Unexpected end of JSON input/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('inFile', () => {
  it('prefixes a reader fragment with the file it came from', () => {
    const labelled = inFile('evidence.config.json', new UserError('is not valid JSON - x'));
    expect(labelled).toBeInstanceOf(UserError);
    expect(describeThrown(labelled)).toBe('evidence.config.json is not valid JSON - x');
  });

  // A fault in this tool is not the user's to read as advice, so it must not be
  // dressed up as one by acquiring a filename.
  it('passes anything that is not a UserError straight through', () => {
    const bug = new TypeError('x is not a function');
    expect(inFile('evidence.config.json', bug)).toBe(bug);
  });
});
