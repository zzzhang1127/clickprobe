export type ResultStatus =
  | "working"
  | "partial"
  | "dead"
  | "broken"
  | "blocked"
  | "skipped";

export type ActivationMode = "pointer" | "keyboard";

export interface AuditOptions {
  url: string;
  outputDir: string;
  maxElements: number;
  actionTimeoutMs: number;
  settleMs: number;
  headless: boolean;
  includeSelector?: string;
  excludeSelector?: string;
  storageState?: string;
  waitForSelector?: string;
  includeDestructive: boolean;
  allowExternal: boolean;
}

export interface Candidate {
  index: number;
  selector: string;
  label: string;
  tag: string;
  kind: string;
  href?: string;
  submitsForm: boolean;
}

export interface Evidence {
  type: string;
  message: string;
}

export interface ActivationCheck {
  mode: ActivationMode;
  status: ResultStatus;
  evidence: Evidence[];
  errors: string[];
  durationMs: number;
  beforeScreenshot?: string;
  afterScreenshot?: string;
}

export interface InteractionResult {
  candidate: Candidate;
  status: ResultStatus;
  notes: Evidence[];
  checks: ActivationCheck[];
}

export interface AuditReport {
  tool: "ClickProbe";
  version: string;
  url: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  options: Omit<AuditOptions, "outputDir">;
  summary: Record<ResultStatus, number> & { total: number };
  results: InteractionResult[];
}
