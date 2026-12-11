import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSecretName } from "./detect.ts";

export interface ImportedRules {
  deny_paths: string[];
  deny_commands: string[];
  /** true when an imported source forbids web access outright. */
  networkOff: boolean;
  notes: string[];
}

export function emptyImport(): ImportedRules {
  return { deny_paths: [], deny_commands: [], networkOff: false, notes: [] };
}

/**
 * Secret-looking entries in .gitignore (.env*, *.pem, secrets/, ...) become deny_paths,
 * so a secret is protected even before the file exists in a checkout.
 */
export function importGitignore(root: string): ImportedRules {
  const out = emptyImport();
  const path = join(root, ".gitignore");
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const dir = line.endsWith("/");
    const body = line.replace(/^\//, "").replace(/\/$/, "");
    const name = body.split("/").at(-1) ?? "";
    // Judge the pattern by its last part with wildcards removed: ".env*" -> ".env", "*.pem" -> ".pem".
    const probe = name.replace(/\*/g, "");
    if (!probe || !isSecretName(probe, dir)) continue;
    const anchored = line.startsWith("/") || body.includes("/");
    let glob = anchored ? body : `**/${body}`;
    if (dir) glob += "/**";
    out.deny_paths.push(glob);
  }
  if (out.deny_paths.length) out.notes.push(`from .gitignore: ${out.deny_paths.length} secret pattern${out.deny_paths.length === 1 ? "" : "s"}`);
  return out;
}

/**
 * Deny rules from Claude Code's project settings (.claude/settings.json and
 * .claude/settings.local.json) become agentbounds rules, so nobody writes them twice.
 * Syntax: https://code.claude.com/docs/en/permissions
 * Only deny rules are imported: allow and ask rules mean "don't prompt" or "prompt",
 * not "the agent may only do this".
 */
export function importClaudeSettings(root: string): ImportedRules {
  const out = emptyImport();
  for (const file of [".claude/settings.json", ".claude/settings.local.json"]) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    let deny: unknown;
    try {
      deny = JSON.parse(readFileSync(path, "utf8"))?.permissions?.deny;
    } catch {
      out.notes.push(`could not parse ${file}, skipped`);
      continue;
    }
    if (!Array.isArray(deny)) continue;
    const r = convertClaudeDenyRules(deny.filter((x): x is string => typeof x === "string"), root);
    out.deny_paths.push(...r.deny_paths);
    out.deny_commands.push(...r.deny_commands);
    out.networkOff ||= r.networkOff;
    const total = deny.length;
    const used = total - r.skipped;
    out.notes.push(`from ${file}: imported ${used} of ${total} deny rule${total === 1 ? "" : "s"}${r.networkOff ? ", web access off" : ""}`);
    out.notes.push(...r.notes.map((x) => `${file}: ${x}`));
  }
  return out;
}

export function convertClaudeDenyRules(rules: string[], root: string): ImportedRules & { skipped: number } {
  const out = emptyImport();
  const skipped: string[] = [];
  let webFetchOff = false;
  let webSearchOff = false;
  let editOnly = false;

  for (const rule of rules) {
    const m = /^([A-Za-z_][\w-]*)(?:\((.*)\))?$/s.exec(rule.trim());
    if (!m) {
      skipped.push(rule);
      continue;
    }
    const [, tool, spec] = m;
    if (tool === "Bash") {
      out.deny_commands.push(...bashToGlobs(spec));
    } else if (tool === "Read" || tool === "Edit") {
      if (spec === undefined || spec === "*" || spec === "**") {
        skipped.push(rule);
        continue;
      }
      const glob = claudePathToGlob(spec, root);
      if (glob === undefined) skipped.push(rule);
      else {
        out.deny_paths.push(glob);
        if (tool === "Edit") editOnly = true;
      }
    } else if (tool === "WebFetch") {
      if (spec === undefined || spec === "domain:*") webFetchOff = true;
      else skipped.push(rule);
    } else if (tool === "WebSearch" && spec === undefined) {
      webSearchOff = true;
    } else {
      skipped.push(rule);
    }
  }

  if (webFetchOff && webSearchOff) out.networkOff = true;
  else if (webFetchOff || webSearchOff) {
    out.notes.push(`${webFetchOff ? "WebFetch" : "WebSearch"} is denied but not the other, so network was left on; set network: false yourself if you want it off`);
  }
  if (editOnly) out.notes.push("Edit denials became deny_paths, which also block reading those paths");
  if (skipped.length) {
    out.notes.push(`not expressible in v0.1, left out: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? `, +${skipped.length - 5} more` : ""}`);
  }
  out.deny_paths = [...new Set(out.deny_paths)];
  out.deny_commands = [...new Set(out.deny_commands)];
  return { ...out, skipped: skipped.length };
}

/** Bash(...) specifier to agentbounds command globs. */
function bashToGlobs(spec: string | undefined): string[] {
  if (spec === undefined || spec.trim() === "*") return ["*"];
  const s = spec.trim();
  // "x:*" and "x *" both match "x" alone and "x <anything>".
  const prefix = /^(.*?)(?::\*| \*)$/s.exec(s);
  if (prefix && prefix[1]) return [prefix[1], `${prefix[1]} *`];
  return [s];
}

/**
 * Claude Code path specifier (gitignore style) to a repo-relative glob.
 * "/x" is relative to the project root; "x" and "./x" match at any depth;
 * "//abs" and "~/x" point outside the repo unless the absolute path is inside it.
 */
function claudePathToGlob(spec: string, root: string): string | undefined {
  const s = spec.trim();
  if (s.startsWith("//")) {
    const abs = s.slice(1);
    const r = root.replace(/\/$/, "");
    return abs.startsWith(`${r}/`) ? abs.slice(r.length + 1) : undefined;
  }
  if (s.startsWith("~")) return undefined;
  if (s.startsWith("/")) return s.slice(1) || undefined;
  const rel = s.replace(/^\.\//, "");
  if (!rel) return undefined;
  return rel.startsWith("**") ? rel : `**/${rel}`;
}

export function mergeImports(...parts: ImportedRules[]): ImportedRules {
  const out = emptyImport();
  for (const p of parts) {
    out.deny_paths.push(...p.deny_paths);
    out.deny_commands.push(...p.deny_commands);
    out.networkOff ||= p.networkOff;
    out.notes.push(...p.notes);
  }
  out.deny_paths = [...new Set(out.deny_paths)];
  out.deny_commands = [...new Set(out.deny_commands)];
  return out;
}
