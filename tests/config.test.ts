import { describe, it, expect } from 'vitest';
import { defineEvidence } from '../src/config';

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
