// The model sometimes sends a nested object or list of a tool's arguments as a JSON STRING ({"spec":"{\"v\":1}"} instead of
// {"spec":{"v":1}}). Every other try then fails the same way and the person gets nothing. Here such a value is opened, and only there
// where the tool's own schema said it wanted an object or a list: a text that merely looks like JSON stays a text. Pure.

import type { z } from "zod";

/** A value that holds JSON inside JSON inside JSON is opened at most this many times over. */
const ROUNDS = 4;

type Want = "object" | "array";
type Issue = { code?: string; expected?: unknown; path: PropertyKey[]; errors?: Issue[][] };

const CONTAINER: Record<string, Want> = { object: "object", record: "object", array: "array" };

/** The containers the schema would take where this issue stands; empty when it is another kind of problem or a text is welcome there. */
function wanted(issue: Issue): Want[] {
  if (issue.code === "invalid_type") return typeof issue.expected === "string" && Object.hasOwn(CONTAINER, issue.expected) ? [CONTAINER[issue.expected]] : [];
  if (issue.code !== "invalid_union" || !issue.errors?.length) return [];
  const out: Want[] = [];
  for (const branch of issue.errors) {
    const here = branch.filter((i) => i.path.length === 0);
    // A branch that took the text itself (too long, not one of the words) wants a text: nothing is opened.
    if (!here.length || here.some((i) => i.code !== "invalid_type" && i.code !== "invalid_union")) return [];
    for (const i of here) {
      const w = wanted(i);
      if (i.code === "invalid_union" && !w.length) return [];
      out.push(...w);
    }
  }
  return out;
}

function opened(value: unknown, want: Want[]): unknown {
  if (typeof value !== "string" || !want.length) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== "object") return undefined;
  return want.includes(Array.isArray(v) ? "array" : "object") ? v : undefined;
}

/** Opens the text at `path` in place; false when there is nothing to open there. */
function openAt(root: { v: unknown }, path: PropertyKey[], want: Want[]): boolean {
  let holder: Record<PropertyKey, unknown> = root;
  let key: PropertyKey = "v";
  for (const seg of path) {
    const next = holder[key];
    if (!next || typeof next !== "object" || !Object.hasOwn(next, seg)) return false;
    holder = next as Record<PropertyKey, unknown>;
    key = seg;
  }
  const v = opened(holder[key], want);
  if (v === undefined) return false;
  holder[key] = v;
  return true;
}

/**
 * The schema's answer for the arguments, after opening what came as a JSON string where an object or a list belongs. Arguments that fit
 * as they are are never touched; when they still do not fit, the error is about the opened ones (what the model has to correct).
 */
export function parseToolArgs<S extends z.ZodType>(schema: S, raw: unknown): z.ZodSafeParseResult<z.output<S>> {
  let parsed = schema.safeParse(raw);
  if (parsed.success) return parsed;
  const root = { v: structuredClone(raw) };
  for (let round = 0; round < ROUNDS && !parsed.success; round++) {
    let changed = false;
    for (const issue of parsed.error.issues as unknown as Issue[]) changed = openAt(root, issue.path, wanted(issue)) || changed;
    if (!changed) break;
    parsed = schema.safeParse(root.v);
  }
  return parsed;
}
