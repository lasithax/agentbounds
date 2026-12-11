import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { Contract } from "./types.ts";

export const SPEC_VERSION = "0.1";
const ID_PATTERN = /^[A-Z][A-Z0-9]*-[0-9]+$/;

export class ContractError extends Error {}

export function loadContract(path: string): Contract {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new ContractError(`Cannot read contract file: ${path}`);
  }
  let data: unknown;
  try {
    data = parse(raw);
  } catch (e) {
    throw new ContractError(`${path} is not valid YAML: ${(e as Error).message}`);
  }
  return validateContract(data, path);
}

export function validateContract(data: unknown, label = "contract"): Contract {
  const problems: string[] = [];
  if (!isObject(data)) throw new ContractError(`${label}: expected a mapping at the top level`);

  const known = new Set(["version", "must", "must_not"]);
  for (const key of Object.keys(data)) {
    if (!known.has(key)) problems.push(`unknown top-level field "${key}"`);
  }

  const version = data.version;
  if (typeof version !== "string") problems.push(`"version" must be a string, e.g. "${SPEC_VERSION}"`);
  else if (version !== SPEC_VERSION) problems.push(`unsupported version "${version}" (this checker supports "${SPEC_VERSION}")`);

  const must: Contract["must"] = [];
  if (data.must !== undefined && data.must !== null) {
    if (!Array.isArray(data.must)) problems.push(`"must" must be a list`);
    else {
      const seen = new Set<string>();
      data.must.forEach((item, i) => {
        if (!isObject(item) || typeof item.id !== "string" || typeof item.text !== "string") {
          problems.push(`must[${i}] needs string "id" and "text"`);
          return;
        }
        if (!ID_PATTERN.test(item.id)) problems.push(`must[${i}].id "${item.id}" must look like REQ-1`);
        if (seen.has(item.id)) problems.push(`duplicate requirement id "${item.id}"`);
        seen.add(item.id);
        must.push({ id: item.id, text: item.text });
      });
    }
  }

  const mustNot: Contract["must_not"] = {};
  const mn = data.must_not;
  if (mn !== undefined && mn !== null) {
    if (!isObject(mn)) problems.push(`"must_not" must be a mapping`);
    else {
      for (const key of Object.keys(mn)) {
        if (key === "network") {
          if (typeof mn.network !== "boolean") problems.push(`must_not.network must be true or false`);
          else mustNot.network = mn.network;
        } else if (key === "allow_write" || key === "deny_paths" || key === "deny_commands") {
          const v = mn[key];
          if (!Array.isArray(v) || !v.every((s) => typeof s === "string")) problems.push(`must_not.${key} must be a list of strings`);
          else mustNot[key] = v;
        } else problems.push(`unknown field "must_not.${key}"`);
      }
    }
  }

  if (problems.length) throw new ContractError(`${label} is invalid:\n  - ${problems.join("\n  - ")}`);
  return { version: version as string, must, must_not: mustNot };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
