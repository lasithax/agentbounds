import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import picomatch from "picomatch";
import type { ImportedRules } from "./importRules.ts";
import type { Preset } from "./presets.ts";
import type { MustNot } from "./types.ts";

const SOURCE_DIRS = ["src", "lib", "app", "pages", "components", "server", "client", "api", "cmd", "internal", "pkg", "packages", "apps"];
const TEST_DIRS = ["test", "tests", "__tests__", "e2e", "cypress", "playwright"];
const INFRA_DIRS = ["infra", "infrastructure", "terraform", "deploy", "deployment", "k8s", "kubernetes", "helm", "charts", "ansible"];

const MANIFESTS: Record<string, string[]> = {
  "package.json": ["npm publish*", "pnpm publish*", "yarn publish*"],
  "package-lock.json": [],
  "pnpm-lock.yaml": [],
  "yarn.lock": [],
  "pyproject.toml": ["twine upload*", "poetry publish*", "uv publish*"],
  "requirements.txt": [],
  "poetry.lock": [],
  "uv.lock": [],
  "go.mod": [],
  "go.sum": [],
  "Cargo.toml": ["cargo publish*"],
  "Cargo.lock": [],
  "pom.xml": ["mvn deploy*"],
  "build.gradle": ["gradle publish*", "./gradlew publish*"],
  "build.gradle.kts": ["gradle publish*", "./gradlew publish*"],
  Gemfile: ["gem push*"],
  "Gemfile.lock": [],
  "composer.json": [],
  "composer.lock": [],
};

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".venv", "venv", "vendor", "target", "__pycache__", "coverage", ".turbo", ".cache"]);
const SECRET_FILE = [
  /^\.env(\..+)?$/,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
  /^credentials.*\.json$/i,
  /^service-?account.*\.json$/i,
  /^\.(npmrc|pypirc|netrc)$/,
];
const SECRET_DIR = /^\.?secrets?$/i;

/** Whether a file (or folder) name looks like it holds secrets. */
export function isSecretName(name: string, isDir = false): boolean {
  if (SECRET_DIR.test(name)) return true;
  return !isDir && SECRET_FILE.some((re) => re.test(name));
}

export interface Detection {
  sourceDirs: string[];
  testDirs: string[];
  manifests: string[];
  infraDirs: string[];
  terraform: boolean;
  secrets: string[];
  publishCommands: string[];
}

/** Looks at a repository to find its code, tests, manifests, infrastructure and secret files. */
export function detect(root: string, maxDepth = 4): Detection {
  const isDir = (p: string) => existsSync(join(root, p)) && statSync(join(root, p)).isDirectory();
  const isFile = (p: string) => existsSync(join(root, p)) && statSync(join(root, p)).isFile();

  const manifests = Object.keys(MANIFESTS).filter(isFile);
  const secrets: string[] = [];
  let terraform = false;

  const walk = (rel: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        if (SECRET_DIR.test(e.name)) secrets.push(`${path}/**`);
        else if (depth < maxDepth) walk(path, depth + 1);
      } else if (e.isFile()) {
        if (SECRET_FILE.some((re) => re.test(e.name))) secrets.push(path);
        if (e.name.endsWith(".tf")) terraform = true;
      }
    }
  };
  walk("", 1);

  return {
    sourceDirs: SOURCE_DIRS.filter(isDir),
    testDirs: TEST_DIRS.filter(isDir),
    manifests,
    infraDirs: INFRA_DIRS.filter(isDir),
    terraform,
    secrets: secrets.sort(),
    publishCommands: [...new Set(manifests.flatMap((m) => MANIFESTS[m]))],
  };
}

export interface Rules {
  mustNot: Required<MustNot>;
  /** Short human notes on where each rule came from, written as comments into the contract. */
  notes: string[];
}

const FALLBACK_WRITE = ["src/**", "test/**", "tests/**"];

/**
 * Builds the must_not rules from a preset, plus what was detected in the repo and
 * rules imported from existing config (both optional). Imports only ever tighten the rules.
 */
export function buildRules(preset: Preset, found?: Detection, root?: string, imported?: ImportedRules): Rules {
  const base = baseRules(preset, found, root);
  if (!imported) return base;
  const { mustNot, notes } = base;
  const coveredBy = (globs: string[], p: string) => picomatch(globs, { dot: true })(p.replace(/\/\*\*$/, "/x"));
  const newPaths = imported.deny_paths.filter((p) => !mustNot.deny_paths.includes(p) && !coveredBy(mustNot.deny_paths, p));
  const newCommands = imported.deny_commands.filter((c) => !mustNot.deny_commands.includes(c));
  notes.push(...imported.notes);
  if (imported.networkOff && mustNot.network) notes.push("network turned off because imported rules deny web access");
  return {
    mustNot: {
      allow_write: mustNot.allow_write,
      deny_paths: [...mustNot.deny_paths, ...newPaths],
      deny_commands: [...mustNot.deny_commands, ...newCommands],
      network: mustNot.network && !imported.networkOff,
    },
    notes,
  };
}

function baseRules(preset: Preset, found?: Detection, root?: string): Rules {
  const notes: string[] = [`preset: ${preset.name} (${preset.description})`];
  if (!found) {
    notes.push("repo scan skipped: allow_write uses generic folders, adjust to your layout");
    return {
      mustNot: { allow_write: [...FALLBACK_WRITE], deny_paths: [...preset.deny_paths], deny_commands: [...preset.deny_commands], network: preset.network },
      notes,
    };
  }

  const extra = root ? preset.extraWriteDirs.filter((d) => existsSync(join(root, d))) : [];
  const dirs = [...found.sourceDirs, ...found.testDirs, ...extra];
  let allow = dirs.map((d) => `${d}/**`);
  if (dirs.length) notes.push(`detected code and test folders: ${dirs.join(", ")}`);
  else {
    allow = [...FALLBACK_WRITE];
    notes.push("no usual code folders found: allow_write uses generic folders, adjust to your layout");
  }
  if (preset.allowManifests && found.manifests.length) {
    allow.push(...found.manifests);
    notes.push(`dependency files allowed by preset: ${found.manifests.join(", ")}`);
  }

  const deny = [...preset.deny_paths];
  const covered = (p: string) => picomatch(deny, { dot: true })(p.replace(/\/\*\*$/, "/x"));
  const newSecrets = found.secrets.filter((s) => !covered(s));
  deny.push(...newSecrets);
  if (found.secrets.length) notes.push(`secret files found: ${found.secrets.length} (${newSecrets.length} not already covered, added)`);
  for (const d of found.infraDirs) deny.push(`${d}/**`);
  if (found.terraform && !deny.includes("**/*.tf")) deny.push("**/*.tf");
  if (found.infraDirs.length || found.terraform) {
    notes.push(`infrastructure found: ${[...found.infraDirs, ...(found.terraform ? ["*.tf files"] : [])].join(", ")} (denied)`);
  }

  const commands = [...preset.deny_commands];
  for (const c of found.publishCommands) if (!commands.includes(c)) commands.push(c);
  if (found.publishCommands.length) notes.push(`publish commands denied for: ${found.manifests.filter((m) => MANIFESTS[m].length).join(", ")}`);

  return { mustNot: { allow_write: allow, deny_paths: dedupe(deny), deny_commands: commands, network: preset.network }, notes };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}
