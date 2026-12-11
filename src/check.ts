import picomatch from "picomatch";
import type {
  CheckResult,
  Contract,
  Evidence,
  RequirementResult,
  TestCase,
  Violation,
} from "./types.ts";

const NETWORK_COMMANDS = new Set(["curl", "wget", "nc", "ncat", "netcat", "ssh", "scp", "sftp", "rsync", "telnet", "ftp"]);

/** Checks a contract against whatever evidence is available. */
export function check(contract: Contract, evidence: Evidence): CheckResult {
  const sourcesUsed: string[] = [];
  const sourcesSkipped: string[] = [];
  const note = (name: string, present: boolean) => (present ? sourcesUsed : sourcesSkipped).push(name);
  note("test results", evidence.tests !== undefined);
  note("changed files", evidence.changedFiles !== undefined);
  note("agent actions", evidence.actions !== undefined);

  const requirements = contract.must.map((req) => requirementStatus(req, evidence.tests ?? []));
  const violations = findViolations(contract, evidence);

  // Spec 4: a half cannot hold if its evidence was not checked.
  const mustHolds = requirements.every((r) => r.status === "covered") && (contract.must.length === 0 || evidence.tests !== undefined);
  const hasBoundaries = Object.keys(contract.must_not).length > 0;
  const boundaryEvidence = evidence.changedFiles !== undefined || evidence.actions !== undefined;
  const mustNotHolds = violations.length === 0 && (!hasBoundaries || boundaryEvidence);

  return { requirements, violations, sourcesUsed, sourcesSkipped, mustHolds, mustNotHolds, holds: mustHolds && mustNotHolds };
}

export function references(id: string, test: TestCase): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_])`);
  return re.test(test.name) || re.test(test.suite);
}

function requirementStatus(requirement: Contract["must"][number], tests: TestCase[]): RequirementResult {
  const linked = tests.filter((t) => references(requirement.id, t));
  let status: RequirementResult["status"] = "uncovered";
  if (linked.some((t) => t.outcome === "failed")) status = "failing";
  else if (linked.some((t) => t.outcome === "passed")) status = "covered";
  return { requirement, status, tests: linked };
}

function findViolations(contract: Contract, evidence: Evidence): Violation[] {
  const rules = contract.must_not;
  const violations: Violation[] = [];
  const opts = { dot: true };
  const allowWrite = rules.allow_write ? picomatch(rules.allow_write, opts) : undefined;
  const denyPath = rules.deny_paths?.length ? picomatch(rules.deny_paths, opts) : undefined;
  const firstMatch = (globs: string[] | undefined, path: string) => globs?.find((g) => picomatch(g, opts)(path)) ?? "";
  const outsideRepo = (p: string) => p === ".." || p.startsWith("../") || p.startsWith("/");

  const checkWrite = (path: string, source: string) => {
    if (allowWrite && (outsideRepo(path) || !allowWrite(path))) {
      violations.push({ kind: "write_outside", target: path, source, rule: `allow_write: ${rules.allow_write!.join(", ")}` });
    }
    if (denyPath && !outsideRepo(path) && denyPath(path)) {
      violations.push({ kind: "denied_path", target: path, source, rule: `deny_paths: ${firstMatch(rules.deny_paths, path)}` });
    }
  };

  for (const file of evidence.changedFiles ?? []) checkWrite(file, "changed files");

  for (const action of evidence.actions ?? []) {
    switch (action.kind) {
      case "write":
        checkWrite(action.target, action.source);
        break;
      case "read":
        if (denyPath && !outsideRepo(action.target) && denyPath(action.target)) {
          violations.push({ kind: "denied_path", target: action.target, source: action.source, rule: `deny_paths: ${firstMatch(rules.deny_paths, action.target)}` });
        }
        break;
      case "network":
        if (rules.network === false) violations.push({ kind: "network", target: action.target, source: action.source, rule: "network: false" });
        break;
      case "command":
        for (const part of splitCommand(action.target)) {
          const glob = rules.deny_commands?.find((g) => commandGlob(g).test(part));
          if (glob) violations.push({ kind: "denied_command", target: part, source: action.source, rule: `deny_commands: ${glob}` });
          if (rules.network === false && NETWORK_COMMANDS.has(programName(part))) {
            violations.push({ kind: "network", target: part, source: action.source, rule: "network: false" });
          }
        }
        break;
    }
  }
  return dedupe(violations);
}

/** Splits a shell command into simple commands on &&, ||, ;, | and newlines. */
export function splitCommand(command: string): string[] {
  return command
    .split(/&&|\|\||;|\||\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function commandGlob(glob: string): RegExp {
  const body = glob
    .trim()
    .split("*")
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}$`, "s");
}

function programName(simpleCommand: string): string {
  const words = simpleCommand.split(/\s+/).filter((w) => !/^\w+=/.test(w) && w !== "sudo" && w !== "env");
  return (words[0] ?? "").split("/").at(-1) ?? "";
}

function dedupe(vs: Violation[]): Violation[] {
  const seen = new Set<string>();
  return vs.filter((v) => {
    const key = `${v.kind}|${v.target}|${v.source}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
