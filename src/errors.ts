import { readFileSync } from 'node:fs';
import type { z } from 'zod';

/**
 * Marks a failure the user caused and can fix: a missing file, malformed JSON,
 * a value a schema rejects. The CLI prints the message and nothing else, so a
 * UserError message has to read as finished output rather than as a diagnostic.
 *
 * Rejecting bad input was never the problem. Rejecting it with a stack trace is,
 * because the gate fails at the moment someone is trying to publish.
 */
export class UserError extends Error {}

export function describeThrown(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Re-labels a fragment from the file readers with the file it came from. */
export function inFile(name: string, e: unknown): unknown {
  return e instanceof UserError ? new UserError(`${name} ${e.message}`) : e;
}

function errorCode(e: unknown): string {
  return e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : '';
}

/**
 * Messages from the readers are fragments, not sentences. The caller knows what
 * to call the file, and whether its name is already on screen from a line above.
 */
export function readTextFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    const code = errorCode(e);
    if (code === 'ENOENT') throw new UserError('file not found');
    // existsSync answers true for a directory, so a guard above cannot catch
    // this one - `lint docs/` reaches the read and fails here.
    if (code === 'EISDIR') throw new UserError('is a directory, not a file');
    throw new UserError(`could not be read - ${describeThrown(e)}`);
  }
}

export function readJsonFile(path: string): unknown {
  const raw = readTextFile(path);
  try {
    return JSON.parse(raw);
  } catch (e) {
    // Node names the offending token and its offset, which is the whole of what
    // a JSON syntax error has to offer. An empty file reads as end-of-input.
    throw new UserError(`is not valid JSON - ${describeThrown(e)}`);
  }
}

/** `captures[0].mode`, or `images["diagram.png"]` when a key is not an identifier. */
export function issuePath(path: readonly (string | number)[]): string {
  return path
    .map((segment, i) => {
      if (typeof segment === 'number') return `[${segment}]`;
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(segment)) return i === 0 ? segment : `.${segment}`;
      return `[${JSON.stringify(segment)}]`;
    })
    .join('');
}

/**
 * What was received and what was allowed. Zod's own message has both but buries
 * them, and the raw issue object has them in a shape nobody reads at 2am. Codes
 * not listed here already carry a message worth printing as written - the
 * duplicate-name check is the case that matters, since its wording was chosen
 * by hand and was previously never seen.
 */
const allowed = (expected: string): string => expected.replace(/'/g, '"').split(' | ').join(' or ');

export function describeIssue(issue: z.ZodIssue): string {
  switch (issue.code) {
    case 'invalid_enum_value':
      return `got ${JSON.stringify(issue.received)}, expected ${issue.options
        .map((o) => JSON.stringify(o))
        .join(' or ')}`;
    case 'invalid_literal':
      return `got ${JSON.stringify(issue.received)}, expected ${JSON.stringify(issue.expected)}`;
    case 'invalid_type':
      // For a value inside an enum-typed record, zod puts the whole union in
      // `expected` in its own notation. Restated here so that one output cannot
      // spell the same set of allowed values two different ways.
      return issue.received === 'undefined'
        ? `missing - expected ${allowed(issue.expected)}`
        : `got ${issue.received}, expected ${allowed(issue.expected)}`;
    case 'unrecognized_keys':
      return `unknown key ${issue.keys
        .map((k) => JSON.stringify(k))
        .join(', ')} - only the keys this tool defines are accepted`;
    default:
      return issue.message;
  }
}

export function describeIssues(source: string, issues: readonly z.ZodIssue[]): string {
  const lines = issues.map((issue) => {
    const at = issuePath(issue.path);
    return at === '' ? `  ${describeIssue(issue)}` : `  ${at}  ${describeIssue(issue)}`;
  });
  return [`${source} is not valid:`, ...lines].join('\n');
}
