# Agent Contract Specification

**Version:** 0.1 (draft)
**Status:** Experimental. Breaking changes are expected before 1.0.

## 1. Purpose

An **agent contract** is a file that sits in a repository and states, in a form both humans and machines can read:

- what an AI agent **must** do for a piece of work (its requirements), and
- what it **must not** do while doing it (its boundaries).

A **checker** compares the contract against **evidence** (test results, changed files and the agent's action log) and reports whether the contract holds.

The two halves cover two kinds of failure:

| Half | Failure it catches | Example |
|---|---|---|
| `must` | **Skipped work** (reliability) | The agent implemented 7 of 8 requirements and said it was done. |
| `must_not` | **Overreach** (security) | The agent read `.env`, ran `curl`, or edited `infra/` while fixing a UI bug. |

The format does not depend on any particular agent. Any agent, CI system or editor may read and enforce it.

## 2. File

- Default name: `agent.contract.yaml`, at the repository root.
- Encoding: UTF-8 YAML 1.2. JSON is also valid.
- A JSON Schema for editor validation is published at `spec/agent-contract.schema.json`.

## 3. Structure

```yaml
version: "0.1"

must:
  - id: REQ-1
    text: User can reset their password via an emailed link.
  - id: REQ-2
    text: The reset link expires after 30 minutes.

must_not:
  allow_write: ["src/**", "tests/**"]
  deny_paths: [".env", ".env.*", "infra/**"]
  deny_commands: ["curl *", "wget *", "rm -rf *", "git push *"]
  network: false
```

### 3.1 `version` (required)

A string naming the spec version the contract follows. For this document it is `"0.1"`.

### 3.2 `must` (optional, list)

Each item is a **requirement**:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique ID matching `^[A-Z][A-Z0-9]*-[0-9]+$`, e.g. `REQ-1`, `AUTH-12`. |
| `text` | yes | The requirement in plain language. |

### 3.3 `must_not` (optional, object)

| Field | Type | Meaning |
|---|---|---|
| `allow_write` | list of path globs | If present, writing **any** file that matches none of these globs is a violation. |
| `deny_paths` | list of path globs | Reading **or** writing a matching file is a violation. |
| `deny_commands` | list of command globs | Running a matching shell command is a violation. |
| `network` | boolean | `false` makes any network access a violation. Defaults to `true` (allowed). |

**Path globs** are relative to the repository root, use `/` as the separator and follow common glob rules (`*`, `**`, `?`, `{a,b}`). Dotfiles are matched like any other file. A path outside the repository root never matches `allow_write`.

**Command globs** match the whole of a simple command after surrounding whitespace is trimmed. `*` matches any sequence of characters. A checker MUST split compound commands on `&&`, `||`, `;`, `|` and newlines, and test each part, so `cd app && curl x` matches `curl *`.

## 4. Evidence

A checker collects evidence from whichever sources it supports. In v0.1 there are three kinds:

1. **Test results:** a list of test cases with a name and an outcome (`passed`, `failed` or `skipped`).
2. **Changed files:** the files the work added, modified or deleted, for example from `git diff`.
3. **Agent actions:** the agent's log of reads, writes, shell commands and network calls.

A checker MUST say which sources it used and which it skipped. A contract cannot be reported as holding for a half whose evidence was not checked.

## 5. Semantics

### 5.1 Requirement status

A test case **references** a requirement when the requirement's `id` appears in the test's name, or in its suite or class name, as a whole token: it is not directly preceded by a letter, digit, `_` or `-`, and not directly followed by a letter, digit or `_`. So `REQ-1` is referenced by `"REQ-1: sends email"` but not by `"REQ-12 ..."`.

| Status | Rule |
|---|---|
| `covered` | At least one referencing test passed and none failed. |
| `failing` | At least one referencing test failed. |
| `uncovered` | No referencing test passed or failed (none exist, or all were skipped). |

The `must` half **holds** only when every requirement is `covered`.

### 5.2 Violations

| Kind | Raised when |
|---|---|
| `write_outside` | A changed file or agent write matches no `allow_write` glob. |
| `denied_path` | A changed file, agent read or agent write matches a `deny_paths` glob. |
| `denied_command` | An agent shell command, or part of one, matches a `deny_commands` glob. |
| `network` | `network` is `false` and the agent accessed the network. |

The `must_not` half **holds** only when there are no violations.

How a checker detects network access is up to the implementation. It SHOULD at least flag the agent's built-in web tools and common network commands such as `curl`, `wget`, `ssh` and `nc`.

### 5.3 Result

A checker reports:

- the status of each requirement and the tests that reference it,
- every violation, with its kind, the target (file or command) and where it was seen,
- the evidence sources used and skipped, and
- an overall result: the contract **holds** only if both halves hold.

When it runs as a command, a checker SHOULD exit with `0` when the contract holds, `1` when it is broken, and `2` on usage or input errors.

## 6. Known limits of v0.1

- An agent action log only shows what the agent reported. Writes made indirectly through shell commands are caught only through changed files.
- Linking requirements to tests by name is simple on purpose. Structured links (annotations, coverage maps) may come later.
- v0.1 is checked after the fact. Live enforcement (blocking an action before it runs) is allowed but not specified.

## 7. Changes

- **0.1:** first draft.
