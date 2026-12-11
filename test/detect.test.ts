import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { validateContract } from "../src/contract.ts";
import { buildRules, detect } from "../src/detect.ts";
import { contractYaml } from "../src/init.ts";
import { PRESETS } from "../src/presets.ts";

function fixture(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "agentbounds-"));
  for (const f of files) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), "");
  }
  return root;
}

test("detect finds code folders, manifests, infra and secrets, and skips node_modules", () => {
  const root = fixture([
    "src/index.ts",
    "tests/a.test.ts",
    "public/logo.svg",
    "package.json",
    "package-lock.json",
    "infra/main.tf",
    ".env",
    "config/credentials.prod.json",
    "certs/server.pem",
    "node_modules/x/.env",
  ]);
  const d = detect(root);
  assert.deepEqual(d.sourceDirs, ["src"]);
  assert.deepEqual(d.testDirs, ["tests"]);
  assert.deepEqual(d.manifests, ["package.json", "package-lock.json"]);
  assert.deepEqual(d.infraDirs, ["infra"]);
  assert.equal(d.terraform, true);
  assert.deepEqual(d.secrets, [".env", "certs/server.pem", "config/credentials.prod.json"]);
  assert.ok(d.publishCommands.includes("npm publish*"));
});

test("standard preset: detected folders only, new secrets and infra denied", () => {
  const root = fixture(["src/a.ts", "tests/a.test.ts", "public/x.svg", "package.json", "infra/x.tf", ".env", "config/credentials.json"]);
  const { mustNot } = buildRules(PRESETS.standard, detect(root), root);
  assert.deepEqual(mustNot.allow_write, ["src/**", "tests/**"]);
  assert.ok(mustNot.deny_paths.includes("config/credentials.json"));
  assert.ok(!mustNot.deny_paths.includes(".env") || mustNot.deny_paths.filter((p) => p === ".env").length === 1);
  assert.ok(mustNot.deny_paths.includes("infra/**"));
  assert.ok(mustNot.deny_paths.includes("**/*.tf"));
  assert.ok(mustNot.deny_commands.includes("npm publish*"));
  assert.equal(mustNot.network, true);
});

test("web-app preset adds public folder and manifests; strict turns network off", () => {
  const root = fixture(["src/a.ts", "public/x.svg", "package.json"]);
  const web = buildRules(PRESETS["web-app"], detect(root), root).mustNot;
  assert.deepEqual(web.allow_write, ["src/**", "public/**", "package.json"]);
  const strict = buildRules(PRESETS.strict, detect(root), root).mustNot;
  assert.deepEqual(strict.allow_write, ["src/**"]);
  assert.equal(strict.network, false);
  assert.ok(strict.deny_commands.includes("npm install *"));
});

test("falls back to generic folders when nothing is detected or detection is off", () => {
  const empty = fixture(["README.md"]);
  assert.deepEqual(buildRules(PRESETS.standard, detect(empty), empty).mustNot.allow_write, ["src/**", "test/**", "tests/**"]);
  assert.deepEqual(buildRules(PRESETS.standard).mustNot.allow_write, ["src/**", "test/**", "tests/**"]);
});

test("generated contract is valid and keeps the notes as comments", () => {
  const root = fixture(["src/a.ts", ".env", "deploy/x.yaml"]);
  const rules = buildRules(PRESETS.strict, detect(root), root);
  const yaml = contractYaml([{ id: "REQ-1", text: "Do: the thing # with a hash" }], rules);
  const contract = validateContract(parse(yaml));
  assert.equal(contract.must[0].text, "Do: the thing # with a hash");
  assert.deepEqual(contract.must_not, rules.mustNot);
  assert.match(yaml, /# {3}- preset: strict/);
  assert.match(yaml, /infrastructure found: deploy/);
});
