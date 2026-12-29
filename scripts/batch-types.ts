import type { AuditRow } from './reviews';

export type Face = Pick<
  AuditRow,
  'key' | 'hash' | 'pilot' | 'type' | 'issues' | 'origin' | 'simulated' | 'batch' | 'press'
> & {
  invalid?: string[];
  optical?: string;
  suppressed?: boolean;
  decision?: { state: string; hash: string };
};

export interface LiveAudit {
  renderer: string;
  rows: Face[];
  files: Record<string, string>;
}

interface RenderProof {
  evidence: string;
  errors: unknown[];
}
type Geometry = { face: string; geometry: string };

export interface BatchEvidence {
  decoded?: {
    summary: { renderer: string; affected: number; invalid: number; files: number };
    images?: Record<string, { error?: string }>;
  };
  review?: RenderProof & { pilot: string[]; stats: { faces: number; bad: unknown[] } };
  optics?: RenderProof & { passed: boolean; angles: unknown[]; pairs: unknown[] };
  comparisons?: RenderProof & {
    complete: boolean;
    issues: unknown[];
    comparisons: { key: string; peer: string; changed: number }[];
  };
  allFaces?: RenderProof & {
    complete: boolean;
    faces: number;
    checks: { key: string; batch: string }[];
  };
  staging?: {
    scope: string;
    stagedHash: string;
    expected: number;
    counts: { verifiedFaces: number };
    details: (Geometry & { sha: string; press: string; maskStatus?: string; issue?: string })[];
    errors: unknown[];
  };
  stagedHash?: string | null;
  index?: { faces: Record<string, Geometry> };
}
