#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { check } from "./check.ts";
import { ContractError, loadContract } from "./contract.ts";
import { latestClaudeCodeSession, readClaudeCodeSession } from "./evidence/claudeCode.ts";
import { gitChangedFiles } from "./evidence/git.ts";
import { readJUnit } from "./evidence/junit.ts";
import { buildRules, detect } from "./detect.ts";
import { importClaudeSettings, importGitignore, mergeImports } from "./importRules.ts";
import { contractYaml, extractRequirements } from "./init.ts";
import { DEFAULT_PRESET, PRESETS } from "./presets.ts";
import { toConsole, toMarkdown } from "./report.ts";
import type { Evidence } from "./types.ts";

const HELP = `agentbounds: check an AI agent's work against an Agent Contract.

Usage:
  agentbounds init  [options]
  agentbounds check [options]

init options:
  --spec <file>         Markdown spec to pull requirement ids (REQ-1, ...) from
  --preset <name>       Starting rules: standard (default), web-app, strict
  --list-presets        Show the presets and exit
  --no-detect           Don't scan the repo for code folders, secrets and infrastructure
  --no-import           Don't import deny rules from .claude/settings*.json and .gitignore
  --root <dir>          Repository root to scan (default: current folder)
  --out <file>          Where to write the contract (default: agent.contract.yaml)
  --force               Overwrite an existing contract

check options:
  --contract <file>     Contract file (default: agent.contract.yaml)
  --junit <file>        JUnit XML test report; repeatable
  --session <file>      Claude Code session log (.jsonl), or "latest" for this folder's newest
  --base <ref>          Git ref to diff against for changed files (default: HEAD)
  --no-git              Don't read changed files from git
  --root <dir>          Repository root (default: current folder)
  --status-file <file>  Where to write the status (default: STATUS.md)
  --no-status           Don't write a status file
  --json                Print the result as JSON

Exit codes: 0 contract holds, 1 contract broken, 2 usage or input error.
`;

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (!command || command === "-h" || command === "--help") {
    process.stdout.write(HELP);
    return command ? 0 : 2;
  }
  if (command === "--version" || command === "-v") {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
    return 0;
  }
  if (command === "init") return runInit(rest);
  if (command === "check") return runCheck(rest);
  console.error(`Unknown command "${command}".\n`);
  process.stderr.write(HELP);
  return 2;
}

function runInit(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      spec: { type: "string" },
      out: { type: "string", default: "agent.contract.yaml" },
      force: { type: "boolean", default: false },
      preset: { type: "string", default: DEFAULT_PRESET },
      "no-detect": { type: "boolean", default: false },
      "no-import": { type: "boolean", default: false },
      "list-presets": { type: "boolean", default: false },
      root: { type: "string", default: "." },
    },
  });
  if (values["list-presets"]) {
    for (const p of Object.values(PRESETS)) console.log(`${p.name.padEnd(9)} ${p.description}`);
    return 0;
  }
  const preset = PRESETS[values.preset!];
  if (!preset) {
    console.error(`Unknown preset "${values.preset}". Choose one of: ${Object.keys(PRESETS).join(", ")}`);
    return 2;
  }
  const out = values.out!;
  if (existsSync(out) && !values.force) {
    console.error(`${out} already exists. Use --force to overwrite it.`);
    return 2;
  }
  const root = resolve(values.root!);
  const imported = values["no-import"] ? undefined : mergeImports(importClaudeSettings(root), importGitignore(root));
  const rules = buildRules(preset, values["no-detect"] ? undefined : detect(root), root, imported);
  const requirements = values.spec ? extractRequirements(readFileSync(values.spec, "utf8")) : [];
  writeFileSync(out, contractYaml(requirements, rules));
  const from = values.spec ? ` from ${values.spec}` : "";
  const reqs = requirements.length ? `${requirements.length} requirement${requirements.length === 1 ? "" : "s"}` : "a placeholder requirement";
  console.log(`Wrote ${out} with ${reqs}${from}.`);
  for (const n of rules.notes) console.log(`  - ${n}`);
  console.log(`Review the must_not rules in ${out}; they are a starting point, not a guarantee.`);
  console.log(`Next: tag tests with requirement ids (e.g. "REQ-1: ..."), then run: agentbounds check --junit <report.xml>`);
  return 0;
}

function runCheck(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      contract: { type: "string", default: "agent.contract.yaml" },
      junit: { type: "string", multiple: true },
      session: { type: "string" },
      base: { type: "string", default: "HEAD" },
      "no-git": { type: "boolean", default: false },
      root: { type: "string", default: "." },
      "status-file": { type: "string", default: "STATUS.md" },
      "no-status": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const root = resolve(values.root!);
  const contract = loadContract(values.contract!);

  const evidence: Evidence = {};
  if (values.junit?.length) evidence.tests = values.junit.flatMap((f) => readJUnit(f));

  if (values.session) {
    const path = values.session === "latest" ? latestClaudeCodeSession(root) : values.session;
    if (!path) throw new ContractError(`No Claude Code session log found for ${root}.`);
    evidence.actions = readClaudeCodeSession(path, root);
  }

  if (!values["no-git"]) {
    const changed = gitChangedFiles(root, values.base);
    if (changed) evidence.changedFiles = changed;
  }

  const result = check(contract, evidence);

  if (!values["no-status"]) writeFileSync(values["status-file"]!, toMarkdown(result, values.contract!));
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(toConsole(result));
    if (!values["no-status"]) console.log(`Status written to ${values["status-file"]}`);
  }
  return result.holds ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 2;
}
