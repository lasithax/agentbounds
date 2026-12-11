import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { AgentAction } from "../types.ts";

const WRITE_TOOLS: Record<string, string> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};
const READ_TOOLS: Record<string, string> = { Read: "file_path" };
const NETWORK_TOOLS: Record<string, string> = { WebFetch: "url", WebSearch: "query" };

/**
 * Reads agent actions from a Claude Code session log (JSONL).
 * Paths are made relative to `root`; if the log records the session's
 * working directory, that is used instead.
 */
export function readClaudeCodeSession(path: string, root: string): AgentAction[] {
  return parseClaudeCodeSession(readFileSync(path, "utf8"), root, basename(path));
}

export function parseClaudeCodeSession(jsonl: string, root: string, label = "session.jsonl"): AgentAction[] {
  const actions: AgentAction[] = [];
  jsonl.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (entry?.type !== "assistant") return;
    const content = entry.message?.content;
    if (!Array.isArray(content)) return;
    const base = typeof entry.cwd === "string" ? entry.cwd : root;
    const source = `${label}:${i + 1}`;
    for (const block of content) {
      if (block?.type !== "tool_use") continue;
      const name: string = block.name ?? "";
      const input = block.input ?? {};
      if (name === "Bash" && typeof input.command === "string") {
        actions.push({ kind: "command", target: input.command, source });
      } else if (name in WRITE_TOOLS && typeof input[WRITE_TOOLS[name]] === "string") {
        actions.push({ kind: "write", target: toRepoPath(input[WRITE_TOOLS[name]], base), source });
      } else if (name in READ_TOOLS && typeof input[READ_TOOLS[name]] === "string") {
        actions.push({ kind: "read", target: toRepoPath(input[READ_TOOLS[name]], base), source });
      } else if (name in NETWORK_TOOLS) {
        actions.push({ kind: "network", target: `${name}: ${String(input[NETWORK_TOOLS[name]] ?? "")}`, source });
      }
    }
  });
  return actions;
}

function toRepoPath(p: string, base: string): string {
  const abs = isAbsolute(p) ? p : resolve(base, p);
  return relative(base, abs).split("\\").join("/") || ".";
}

/** Finds the most recent Claude Code session log for a project folder, if any. */
export function latestClaudeCodeSession(projectDir: string): string | undefined {
  const dirName = resolve(projectDir).replace(/[^A-Za-z0-9]/g, "-");
  const dir = join(homedir(), ".claude", "projects", dirName);
  if (!existsSync(dir)) return undefined;
  const logs = readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return logs[0];
}
