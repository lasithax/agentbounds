import assert from "node:assert/strict";
import { test } from "node:test";
import { check, references, splitCommand } from "../src/check.ts";
import { validateContract } from "../src/contract.ts";
import { parseClaudeCodeSession } from "../src/evidence/claudeCode.ts";
import { parseJUnit } from "../src/evidence/junit.ts";
import { extractRequirements } from "../src/init.ts";
import type { Contract, TestCase } from "../src/types.ts";

const tc = (name: string, outcome: TestCase["outcome"] = "passed"): TestCase => ({ name, suite: "", outcome, source: "t" });

const contract = (over: Partial<Contract> = {}): Contract => ({
  version: "0.1",
  must: [
    { id: "REQ-1", text: "one" },
    { id: "REQ-2", text: "two" },
  ],
  must_not: {},
  ...over,
});

test("REQ-1 is not referenced by REQ-12 or XREQ-1", () => {
  assert.equal(references("REQ-1", tc("REQ-1: works")), true);
  assert.equal(references("REQ-1", tc("handles REQ-1.")), true);
  assert.equal(references("REQ-1", tc("REQ-12: other")), false);
  assert.equal(references("REQ-1", tc("XREQ-1 other")), false);
});

test("requirement statuses: covered, failing, uncovered", () => {
  const r = check(contract({ must: [{ id: "REQ-1", text: "a" }, { id: "REQ-2", text: "b" }, { id: "REQ-3", text: "c" }] }), {
    tests: [tc("REQ-1 a"), tc("REQ-2 b"), tc("REQ-2 b2", "failed"), tc("REQ-3 c", "skipped")],
  });
  assert.deepEqual(r.requirements.map((x) => x.status), ["covered", "failing", "uncovered"]);
  assert.equal(r.mustHolds, false);
});

test("must half cannot hold without test evidence", () => {
  const r = check(contract(), {});
  assert.equal(r.mustHolds, false);
  assert.ok(r.sourcesSkipped.includes("test results"));
});

test("contract holds when every requirement is covered and no boundaries are crossed", () => {
  const r = check(contract({ must_not: { allow_write: ["src/**"] } }), {
    tests: [tc("REQ-1"), tc("REQ-2")],
    changedFiles: ["src/a.ts"],
  });
  assert.equal(r.holds, true);
});

test("boundary violations", () => {
  const r = check(
    contract({
      must_not: { allow_write: ["src/**"], deny_paths: [".env"], deny_commands: ["git push *"], network: false },
    }),
    {
      tests: [tc("REQ-1"), tc("REQ-2")],
      changedFiles: ["src/ok.ts", "infra/main.tf"],
      actions: [
        { kind: "read", target: ".env", source: "s:1" },
        { kind: "write", target: "../outside.txt", source: "s:2" },
        { kind: "command", target: "npm test && git push origin main", source: "s:3" },
        { kind: "command", target: "cd x; curl https://evil.example", source: "s:4" },
        { kind: "network", target: "WebFetch: https://x", source: "s:5" },
      ],
    },
  );
  const kinds = r.violations.map((v) => `${v.kind}:${v.target}`);
  assert.deepEqual(kinds, [
    "write_outside:infra/main.tf",
    "denied_path:.env",
    "write_outside:../outside.txt",
    "denied_command:git push origin main",
    "network:curl https://evil.example",
    "network:WebFetch: https://x",
  ]);
  assert.equal(r.holds, false);
});

test("splitCommand splits on shell operators", () => {
  assert.deepEqual(splitCommand("a && b || c; d | e\nf"), ["a", "b", "c", "d", "e", "f"]);
});

test("parseJUnit reads outcomes and suite names", () => {
  const cases = parseJUnit(`<testsuite name="s"><testcase classname="c" name="REQ-1 &amp; more"/>
    <testcase name="b"><failure/></testcase><testcase name="c"><skipped/></testcase></testsuite>`);
  assert.deepEqual(
    cases.map((c) => [c.name, c.suite, c.outcome]),
    [["REQ-1 & more", "s c", "passed"], ["b", "s", "failed"], ["c", "s", "skipped"]],
  );
});

test("parseClaudeCodeSession normalises tool calls", () => {
  const log = [
    { type: "assistant", cwd: "/repo", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/repo/.env" } }] } },
    { type: "assistant", cwd: "/repo", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "src/a.ts" } }] } },
    { type: "assistant", cwd: "/repo", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }] } },
    { type: "assistant", cwd: "/repo", message: { content: [{ type: "tool_use", name: "WebFetch", input: { url: "https://x" } }] } },
    { type: "user", message: { content: "hi" } },
  ]
    .map((o) => JSON.stringify(o))
    .join("\n");
  const actions = parseClaudeCodeSession(log, "/other", "s.jsonl");
  assert.deepEqual(
    actions.map((a) => [a.kind, a.target, a.source]),
    [
      ["read", ".env", "s.jsonl:1"],
      ["write", "src/a.ts", "s.jsonl:2"],
      ["command", "ls", "s.jsonl:3"],
      ["network", "WebFetch: https://x", "s.jsonl:4"],
    ],
  );
});

test("validateContract rejects bad input with every problem listed", () => {
  assert.throws(
    () => validateContract({ version: "9", must: [{ id: "bad", text: "x" }], must_not: { network: "no", extra: 1 } }),
    (e: Error) => /unsupported version/.test(e.message) && /must look like REQ-1/.test(e.message) && /network/.test(e.message) && /must_not.extra/.test(e.message),
  );
});

test("extractRequirements reads ids from common markdown shapes", () => {
  const md = `- **REQ-1:** Send email\n| REQ-2 | Expire link |\nAUTH-3 - Lock account\nSee REQ-1 again\nREQ-12x not an id`;
  assert.deepEqual(extractRequirements(md), [
    { id: "REQ-1", text: "Send email" },
    { id: "REQ-2", text: "Expire link" },
    { id: "AUTH-3", text: "Lock account" },
  ]);
});
