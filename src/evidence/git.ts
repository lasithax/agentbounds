import { execFileSync } from "node:child_process";

/**
 * Files changed relative to `base` (committed, staged and unstaged), plus
 * untracked files. Returns undefined when `root` is not a git repository.
 */
export function gitChangedFiles(root: string, base = "HEAD"): string[] | undefined {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("rev-parse", "--is-inside-work-tree");
  } catch {
    return undefined;
  }
  const files = new Set<string>();
  const add = (out: string) => out.split("\n").filter(Boolean).forEach((f) => files.add(f));
  try {
    add(git("diff", "--name-only", base));
  } catch {
    // No commits yet or unknown base: fall back to everything tracked.
    add(git("ls-files"));
  }
  add(git("ls-files", "--others", "--exclude-standard"));
  return [...files].sort();
}
