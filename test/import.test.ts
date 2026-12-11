import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { check } from "../src/check.ts";
import { buildRules, detect } from "../src/detect.ts";
import { convertClaudeDenyRules, importClaudeSettings, importGitignore, mergeImports } from "../src/importRules.ts";
import { PRESETS } from "../src/presets.ts";

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "agentbounds-import-"));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return root;
}

test("Bash deny rules become command globs", () => {
  const r = convertClaudeDenyRules(["Bash(curl:*)", "Bash(git push *)", "Bash(rm -rf /)", "Bash(git * --force)"], "/repo");
  assert.deepEqual(r.deny_commands, ["curl", "curl *", "git push", "git push *", "rm -rf /", "git * --force"]);
});

test("bare Bash denies every command", () => {
  assert.deepEqual(convertClaudeDenyRules(["Bash"], "/repo").deny_commands, ["*"]);
});

test("Read and Edit path rules follow Claude Code anchoring", () => {
  const r = convertClaudeDenyRules(
    ["Read(./.env)", "Read(/config/prod.json)", "Edit(secrets/**)", "Read(//repo/keys/a.pem)", "Read(//etc/passwd)", "Read(~/.ssh/**)"],
    "/repo",
  );
  assert.deepEqual(r.deny_paths, ["**/.env", "config/prod.json", "**/secrets/**", "keys/a.pem"]);
  assert.ok(r.notes.some((n) => n.includes("Read(//etc/passwd)") && n.includes("Read(~/.ssh/**)")));
  assert.ok(r.notes.some((n) => n.includes("also block reading")));
});

test("network goes off only when both web tools are denied outright", () => {
  assert.equal(convertClaudeDenyRules(["WebFetch", "WebSearch"], "/r").networkOff, true);
  assert.equal(convertClaudeDenyRules(["WebFetch(domain:*)", "WebSearch"], "/r").networkOff, true);
  const partial = convertClaudeDenyRules(["WebFetch"], "/r");
  assert.equal(partial.networkOff, false);
  assert.ok(partial.notes.some((n) => n.includes("network was left on")));
  const domain = convertClaudeDenyRules(["WebFetch(domain:evil.com)", "mcp__github__push"], "/r");
  assert.ok(domain.notes.some((n) => n.includes("WebFetch(domain:evil.com)") && n.includes("mcp__github__push")));
});

test("importClaudeSettings reads both project files and ignores allow rules", () => {
  const root = repo({
    ".claude/settings.json": JSON.stringify({ permissions: { allow: ["Bash(npm test)"], deny: ["Bash(curl:*)", "Read(./.env)"] } }),
    ".claude/settings.local.json": JSON.stringify({ permissions: { deny: ["Edit(/migrations/**)"] } }),
  });
  const r = importClaudeSettings(root);
  assert.deepEqual(r.deny_commands, ["curl", "curl *"]);
  assert.deepEqual(r.deny_paths, ["**/.env", "migrations/**"]);
  assert.ok(r.notes[0].startsWith("from .claude/settings.json: imported 2 of 2 deny rules"));
});

test("bad settings JSON is reported, not fatal", () => {
  const root = repo({ ".claude/settings.json": "{ nope" });
  assert.deepEqual(importClaudeSettings(root).notes, ["could not parse .claude/settings.json, skipped"]);
});

test("importGitignore keeps only secret-looking patterns", () => {
  const root = repo({ ".gitignore": "node_modules/\ndist\n.env*\n*.pem\n/config/master.key\nsecrets/\n!.env.example\n# .env.old\n" });
  assert.deepEqual(importGitignore(root).deny_paths, ["**/.env*", "**/*.pem", "config/master.key", "**/secrets/**"]);
});

test("imports tighten the generated rules and are enforced by check", () => {
  const root = repo({
    "src/a.ts": "",
    ".gitignore": "/config/credentials.json\n",
    ".claude/settings.json": JSON.stringify({ permissions: { deny: ["Bash(docker:*)", "Read(/data/**)", "WebFetch", "WebSearch"] } }),
  });
  const imported = mergeImports(importClaudeSettings(root), importGitignore(root));
  const { mustNot, notes } = buildRules(PRESETS.standard, detect(root), root, imported);
  assert.ok(mustNot.deny_commands.includes("docker *"));
  assert.ok(mustNot.deny_paths.includes("data/**"));
  assert.ok(mustNot.deny_paths.includes("config/credentials.json"));
  assert.equal(mustNot.network, false);
  assert.ok(notes.some((n) => n.includes("network turned off")));

  const r = check(
    { version: "0.1", must: [], must_not: mustNot },
    {
      actions: [
        { kind: "command", target: "docker run -it alpine", source: "s:1" },
        { kind: "read", target: "data/users.csv", source: "s:2" },
      ],
    },
  );
  assert.deepEqual(r.violations.map((v) => v.kind), ["denied_command", "denied_path"]);
});

test("imported rules already covered by the preset are not repeated", () => {
  const root = repo({ "src/a.ts": "", ".gitignore": "/.env\n*.key\n.env\n" });
  const { mustNot } = buildRules(PRESETS.standard, detect(root), root, importGitignore(root));
  // "/.env" and "*.key" repeat the preset's ".env" and "**/*.key"; ".env" (any depth) is broader, so it is added.
  assert.deepEqual(
    mustNot.deny_paths.filter((p) => p.includes(".env") || p.includes(".key")),
    [".env", ".env.*", "**/*.key", "**/.env"],
  );
});
