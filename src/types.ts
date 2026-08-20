export type CaptureMode = 'exec';
export type Tier = 'cheap' | 'expensive';

export interface Capture {
  name: string;
  mode: CaptureMode;
  command: string;
  /** Globs whose change makes this evidence stale. Drives `verify`. */
  dependsOn: string[];
  requiresDocker: boolean;
  tier: Tier;
}

export interface EvidenceConfig {
  outputDir: string;
  captures: Capture[];
}

export interface CaptureResult {
  stdout: string;
  exitCode: number;
  durationMs: number;
}

export interface Manifest {
  name: string;
  command: string;
  exitCode: number;
  durationMs: number;
  capturedAt: string;
  gitSha: string;
  platform: string;
  dependsOn: string[];
  tier: Tier;
  verifiedInCI: boolean;
  toolVersion: string;
  rawOutput: string;
}
