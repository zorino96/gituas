import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseToolArgs } from "@/lib/chat/json-args";

// A nested object or list the model sent as a JSON string is opened where the schema wants one, and nowhere else.

const spec = z.object({ v: z.literal(1), words: z.array(z.string()).min(1), note: z.string().optional() }).strict();
const tool = z.object({ name: z.string(), spec, samples: z.array(z.string()).optional() }).strict();
const good = { v: 1, words: ["price"] };
const s = JSON.stringify;

describe("parseToolArgs", () => {
  it("opens an object and a list sent as JSON strings, at any depth", () => {
    expect(parseToolArgs(tool, { name: "n", spec: s(good), samples: s(["a"]) }).data).toEqual({ name: "n", spec: good, samples: ["a"] });
    expect(parseToolArgs(tool, { name: "n", spec: s({ ...good, words: s(["price"]) }) }).data).toEqual({ name: "n", spec: good });
    expect(parseToolArgs(tool, s({ name: "n", spec: good })).data).toEqual({ name: "n", spec: good });
    expect(parseToolArgs(z.object({ items: z.array(spec) }), { items: [good, s(good)] }).data).toEqual({ items: [good, good] });
    expect(parseToolArgs(z.object({ m: z.record(z.string(), z.number()) }), { m: '{"a":1}' }).data).toEqual({ m: { a: 1 } });
  });
  it("opens one for a discriminated union and for a union of containers", () => {
    const d = z.object({ a: z.discriminatedUnion("k", [z.object({ k: z.literal("x"), n: z.number() }), z.object({ k: z.literal("y") })]) });
    expect(parseToolArgs(d, { a: '{"k":"x","n":2}' }).data).toEqual({ a: { k: "x", n: 2 } });
    const u = z.object({ a: z.union([z.object({ n: z.number() }), z.array(z.number())]) });
    expect(parseToolArgs(u, { a: "[1,2]" }).data).toEqual({ a: [1, 2] });
  });
  it("never opens a text the schema wants as a text", () => {
    const json = s(good);
    expect(parseToolArgs(tool, { name: json, spec: json }).data).toEqual({ name: json, spec: good });
    const u = z.object({ a: z.union([z.string().max(3), z.object({ v: z.number() })]) });
    expect(parseToolArgs(u, { a: '{"v":1}' }).success).toBe(false);
    expect(parseToolArgs(z.object({ a: z.union([z.string(), z.object({})]) }), { a: "{}" }).data).toEqual({ a: "{}" });
    const lit = z.object({ a: z.union([z.literal("auto"), z.object({ v: z.number() })]) });
    expect(parseToolArgs(lit, { a: '{"v":1}' }).success).toBe(false);
  });
  it("leaves what is not the wanted container, and says what is wrong inside an opened one", () => {
    for (const bad of ["hello", "[1]", "null", "5", '{"v":1']) expect(parseToolArgs(tool, { name: "n", spec: bad }).error?.issues[0].path).toEqual(["spec"]);
    expect(parseToolArgs(tool, { name: "n", spec: s({ v: 1, words: [] }) }).error?.issues[0].path).toEqual(["spec", "words"]);
  });
  it("does not change the arguments it was given, and stops after a few rounds", () => {
    const raw = { name: "n", spec: s(good) };
    parseToolArgs(tool, raw);
    expect(raw.spec).toBe(s(good));
    let deep: unknown = { v: 1 };
    let schema: z.ZodType = z.object({ v: z.number() });
    for (let i = 0; i < 8; i++) { deep = { a: s(deep) }; schema = z.object({ a: schema }); }
    expect(parseToolArgs(schema, deep).success).toBe(false);
  });
});
