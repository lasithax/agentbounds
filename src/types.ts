export interface Requirement {
  id: string;
  text: string;
}

export interface MustNot {
  allow_write?: string[];
  deny_paths?: string[];
  deny_commands?: string[];
  network?: boolean;
}

export interface Contract {
  version: string;
  must: Requirement[];
  must_not: MustNot;
}

export type TestOutcome = "passed" | "failed" | "skipped";

export interface TestCase {
  name: string;
  suite: string;
  outcome: TestOutcome;
  source: string;
}

export type ActionKind = "read" | "write" | "command" | "network";

/** One thing the agent did, normalised from its log. */
export interface AgentAction {
  kind: ActionKind;
  /** File path (relative to the repo root when possible), command, or URL/query. */
  target: string;
  /** Where it was seen, e.g. "session.jsonl:42". */
  source: string;
}

export type RequirementStatus = "covered" | "failing" | "uncovered";

export interface RequirementResult {
  requirement: Requirement;
  status: RequirementStatus;
  tests: TestCase[];
}

export type ViolationKind = "write_outside" | "denied_path" | "denied_command" | "network";

export interface Violation {
  kind: ViolationKind;
  target: string;
  source: string;
  rule: string;
}

export interface Evidence {
  tests?: TestCase[];
  changedFiles?: string[];
  actions?: AgentAction[];
}

export interface CheckResult {
  requirements: RequirementResult[];
  violations: Violation[];
  sourcesUsed: string[];
  sourcesSkipped: string[];
  mustHolds: boolean;
  mustNotHolds: boolean;
  holds: boolean;
}
