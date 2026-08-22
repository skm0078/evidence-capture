/** A half-open range of offsets into the post. */
export type Span = readonly [number, number];

export interface ImageRef {
  /** The destination exactly as the post writes it, so a FAIL names something findable. */
  ref: string;
  line: number;
  /**
   * Set when the embed exists but its destination cannot be checked here - an
   * unresolved reference label, or a source computed at build time. A gate that
   * cannot check something must say so; skipping it is the silent pass.
   */
  problem?: string;
}

export function lineAt(text: string, offset: number): number {
  let line = 1;
  const stop = Math.min(offset, text.length);
  for (let i = 0; i < stop; i++) if (text[i] === '\n') line++;
  return line;
}

export const inSpan = (spans: readonly Span[], at: number): boolean =>
  spans.some(([from, to]) => at >= from && at < to);
