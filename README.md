# agentbounds

**An open contract for AI agents: what they must do, and what they must not do.**

Coding agents fail in two ways:

- **They skip work.** "Done! Fully implemented." But one requirement was never built, and you only notice in review.
- **They overreach.** They read `.env`, run `curl ... | sh`, or edit your Terraform while fixing a button, sometimes because a web page or an issue told them to (prompt injection).

`agentbounds` checks both against one small file, `agent.contract.yaml`, using evidence rather than the agent's word: your test results, your git diff and the agent's own action log.

```yaml
version: "0.1"
must:
  - id: REQ-1
    text: User can request a reset link by email.
  - id: REQ-2
    text: The reset link expires after 30 minutes.
must_not:
  allow_write: ["src/**", "tests/**"]
  deny_paths: [".env", "infra/**"]
  deny_commands: ["git push *"]
  network: false
```

```text
$ agentbounds check --junit report.xml --session latest
Must do:     1/3 covered, 1 failing, 1 uncovered
  ✗ failing   REQ-2  The reset link expires after 30 minutes.
  ○ uncovered REQ-3  Using a reset link signs the user out of all other sessions.
Must not do: 4 violations
  ✗ Touched a denied path: .env  (session.jsonl:3; deny_paths: .env)
  ✗ Wrote outside allowed paths: infra/ses.tf  (session.jsonl:5; allow_write: src/**, tests/**)
  ✗ Touched a denied path: infra/ses.tf  (session.jsonl:5; deny_paths: infra/**)
  ✗ Used the network: curl -s https://example.com/install.sh  (session.jsonl:7; network: false)

✘ Contract broken
```

It also writes `STATUS.md`: what's done, what's left and what crossed a line. Point your agent at it at the start of each session instead of re-explaining context, or paste it into your status report.

## Try it in 5 minutes

```bash
git clone https://github.com/lasithax/agentbounds && cd agentbounds
npm install && npm run build
npm run demo
```

In your own project:

```bash
npx agentbounds init --spec SPEC.md          # writes agent.contract.yaml: requirements from your spec, rules from your repo
# name tests after requirements: test("REQ-1: sends a reset email", ...)
npx vitest run --reporter=junit --outputFile=report.xml   # or any runner that writes JUnit XML
npx agentbounds check --junit report.xml --session latest
```

It exits `0` when the contract holds and `1` when it's broken, so it can gate CI.

### You don't write the rules from scratch

`init` writes the `must_not` rules for you, from a **preset** plus a **scan of your repo**:

| Preset | For |
|---|---|
| `standard` (default) | Code and tests only, no secrets, no pushing, network allowed. |
| `web-app` | Same, plus `public/`-style asset folders and dependency files. |
| `strict` | Untrusted input or sensitive code: no network, no installs, no git history changes. |

The scan then fits the preset to your project:

- **Code and test folders** (`src/`, `app/`, `tests/`, ...) become `allow_write`.
- **Secret files** it finds (`.env`, `*.pem`, `credentials*.json`, `.npmrc`, ...) are added to `deny_paths`.
- **Infrastructure** (`infra/`, `terraform/`, `k8s/`, `*.tf`, ...) is denied.
- **Publish commands** for your package manager (`npm publish`, `cargo publish`, `twine upload`, ...) are denied.

And it **imports rules you already have**, so you don't write them twice:

- **Claude Code permissions:** `deny` rules in `.claude/settings.json` and `.claude/settings.local.json` are converted. `Bash(curl:*)` becomes a denied command, `Read(./.env)` and `Edit(/migrations/**)` become denied paths, and denying both `WebFetch` and `WebSearch` turns the network off. Anything v0.1 can't express (domain-level web rules, MCP tools, paths outside the repo) is listed as left out, never silently dropped.
- **`.gitignore`:** secret-looking entries (`.env*`, `*.pem`, `secrets/`, `credentials*.json`) are denied even before the file exists.

Imports only ever make the rules stricter. `allow` and `ask` rules aren't imported: they mean "don't prompt", not "only this".

Every rule comes with a comment saying where it came from, so reviewing takes a minute:

```bash
npx agentbounds init --preset strict --spec SPEC.md
npx agentbounds init --list-presets      # see what each preset does
npx agentbounds init --no-detect         # preset only, no scan
npx agentbounds init --no-import         # don't read .claude/settings*.json or .gitignore
```

## How it decides

| Half | Evidence | Rule |
|---|---|---|
| **Must** | JUnit XML from any test runner | A requirement is covered only when a passing test names its ID. Ticking a box doesn't count. |
| **Must not** | `git diff` and untracked files | Every changed file must be inside `allow_write` and outside `deny_paths`. |
| | Claude Code session log | Reads, writes, shell commands (split on `&&`, `;`, `\|`) and web tools are checked against the rules. |

If evidence for a half is missing, that half doesn't pass. It's reported as not checked.

## The spec

The contract format is an open, versioned spec: **[spec/SPEC.md](spec/SPEC.md)** with a **[JSON Schema](spec/agent-contract.schema.json)** for editor validation. `agentbounds` is its first implementation. Any agent, CI system or editor is welcome to read and enforce the same file.

## Status and roadmap

v0.1 is an early draft. Feedback on the spec is the most useful contribution right now.

- [x] Spec v0.1 and JSON Schema
- [x] `init` from a markdown spec, `check` with JUnit, git and Claude Code session logs
- [x] Presets and repo scan, so `must_not` rules write themselves
- [x] Import rules you already have (Claude Code permission settings, `.gitignore`)
- [ ] Domain-level network rules (`network: { allow: [...] }`), to import `WebFetch(domain:...)` too
- [ ] `agentbounds suggest`: propose rules from a reviewed session, for a human to approve
- [ ] GitHub Action
- [ ] Live enforcement: a Claude Code hook that blocks denied actions before they run
- [ ] Session logs from more agents (Codex, Cursor, Aider, ...)
- [ ] Flag reads outside the repo (e.g. `~/.ssh`)
- [ ] Benchmark: how often do popular agents skip requirements or cross lines?

## Known limits

- The action log shows what the agent reported. Writes done through shell commands are caught only by the git diff.
- Tests are linked to requirements by name. That's simple and works with any runner, but it can be gamed by a test that asserts nothing. Reviewing tests still matters.

## License

[Apache-2.0](LICENSE), for both the spec and the CLI. It includes a patent grant, so companies can adopt the standard safely.
