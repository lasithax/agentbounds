import { readFileSync } from "node:fs";
import type { TestCase, TestOutcome } from "../types.ts";

/**
 * Reads test cases from a JUnit XML report. Most test runners can write one
 * (Jest, Vitest, pytest, JUnit/Maven/Gradle, Go via go-junit-report, ...).
 */
export function readJUnit(path: string): TestCase[] {
  return parseJUnit(readFileSync(path, "utf8"), path);
}

export function parseJUnit(xml: string, source = "junit.xml"): TestCase[] {
  const cases: TestCase[] = [];
  // <testcase .../> or <testcase ...>body</testcase>
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let suiteName = "";
  const suites = [...xml.matchAll(/<testsuite\b([^>]*)>/g)].map((m) => ({ index: m.index ?? 0, name: attr(m[1], "name") }));
  for (const m of xml.matchAll(re)) {
    const attrs = m[1];
    const body = m[2] ?? "";
    const at = m.index ?? 0;
    suiteName = suites.filter((s) => s.index < at).at(-1)?.name ?? "";
    let outcome: TestOutcome = "passed";
    if (/<(failure|error)\b/.test(body)) outcome = "failed";
    else if (/<skipped\b/.test(body)) outcome = "skipped";
    cases.push({
      name: attr(attrs, "name"),
      suite: [suiteName, attr(attrs, "classname")].filter(Boolean).join(" "),
      outcome,
      source,
    });
  }
  return cases;
}

function attr(attrs: string, name: string): string {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decode(m[2] ?? m[3] ?? "") : "";
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}
