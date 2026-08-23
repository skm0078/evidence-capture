import { describe, it, expect } from 'vitest';
import { safeValue, scrub } from '../src/report/emit';

const ESC = String.fromCharCode(27);
const BACKSLASH = String.fromCharCode(92);
const RTL_OVERRIDE = String.fromCharCode(0x202e);
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const RIGHT_TO_LEFT_MARK = String.fromCharCode(0x200f);
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const NO_BREAK_SPACE = String.fromCharCode(0x00a0);
const CR = String.fromCharCode(13);
const NUL = String.fromCharCode(0);

/**
 * Everything this tool prints is at least partly written by whoever is being
 * gated. A ref carrying terminal escapes used to reach stdout verbatim, which
 * erases the gate's own FAIL lines from the log above it: the exit code
 * survives, the record of why does not.
 */
describe('escaping', () => {
  it('escapes an escape character instead of emitting it', () => {
    const crafted = `x${ESC}[2K${ESC}[1G${ESC}[1Ainnocent.png`;
    const printed = safeValue(crafted);
    expect(printed).not.toContain(ESC);
    expect(printed).toContain('\\x1b');
    expect(printed).toContain('innocent.png');
  });

  it('escapes a bare carriage return, which alone rewrites the current line', () => {
    expect(safeValue(`before${CR}after`)).toBe('before\\x0dafter');
  });

  it('escapes rather than strips, so two refs cannot print identically', () => {
    expect(safeValue(`a${NUL}b`)).not.toBe(safeValue('ab'));
  });

  it('escapes C1 controls, which some terminals also read as escapes', () => {
    expect(safeValue(String.fromCharCode(155))).toBe('\\x9b');
  });

  /**
   * The same defect as an escape sequence, in a form that survives a filter
   * written only for control codes: a direction override reorders the rest of
   * the FAIL line it lands on, so the ref the reader sees is not the ref the
   * gate checked.
   */
  it('escapes a right-to-left override, which reorders the line it lands on', () => {
    const printed = safeValue(`evidence/${RTL_OVERRIDE}gnp.txet`);
    expect(printed).not.toContain(RTL_OVERRIDE);
    expect(printed).toContain(`${BACKSLASH}u202e`);
  });

  it('escapes zero-width characters, which two different refs can hide behind', () => {
    expect(safeValue(`a${ZERO_WIDTH_SPACE}b`)).toBe(`a${BACKSLASH}u200bb`);
    expect(safeValue(RIGHT_TO_LEFT_MARK)).toBe(`${BACKSLASH}u200f`);
    expect(safeValue(BYTE_ORDER_MARK)).toBe(`${BACKSLASH}ufeff`);
  });

  it('keeps a zero-width ref distinguishable from the plain one', () => {
    expect(safeValue(`real${ZERO_WIDTH_SPACE}.png`)).not.toBe(safeValue('real.png'));
  });

  /**
   * The gap the bidi and zero-width work left open. `my shot.png` and the same
   * name holding a no-break space are two different files, and they printed as
   * one - so a FAIL naming the second read as a FAIL naming the first, and the
   * author kept looking at a file the gate was not talking about. This is the
   * substitution a word processor makes without being asked.
   */
  it('escapes a no-break space, which prints as an ordinary one', () => {
    expect(safeValue(`my${NO_BREAK_SPACE}shot.png`)).toBe(`my${BACKSLASH}xa0shot.png`);
    expect(safeValue(`my${NO_BREAK_SPACE}shot.png`)).not.toBe(safeValue('my shot.png'));
  });

  it('escapes the other separators that a reader cannot tell from a space', () => {
    expect(safeValue(String.fromCharCode(0x2007))).toBe(`${BACKSLASH}u2007`);
    expect(safeValue(String.fromCharCode(0x202f))).toBe(`${BACKSLASH}u202f`);
    expect(safeValue(String.fromCharCode(0x3000))).toBe(`${BACKSLASH}u3000`);
  });

  it('leaves ordinary text, including non-ASCII, untouched', () => {
    expect(safeValue('evidence/café — 1.png')).toBe('evidence/café — 1.png');
  });

  it('keeps line structure while scrubbing each line', () => {
    expect(scrub(`one${ESC}[2K\ntwo`)).toBe('one\\x1b[2K\ntwo');
  });
});

/**
 * Volume is the duller version of the same problem: a report long enough to
 * scroll every other finding out of a CI log has hidden it just as effectively.
 */
describe('capping', () => {
  it('caps a single very long line and says how much it dropped', () => {
    const printed = safeValue('a'.repeat(1200));
    expect(printed.length).toBeLessThan(700);
    expect(printed).toMatch(/\(700 more characters\)$/);
  });

  it('caps the number of lines and says how many were left out', () => {
    const printed = scrub(Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n'));
    expect(printed.split('\n')).toHaveLength(101);
    expect(printed).toMatch(/\.\.\. and 400 more lines$/);
  });

  it('leaves output that fits exactly as it was', () => {
    expect(scrub('short\nreport')).toBe('short\nreport');
  });
});
