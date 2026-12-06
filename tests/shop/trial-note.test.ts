import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/billing/free-trial", () => ({ trialOf: vi.fn() }));
vi.mock("@/lib/shop/smart-gate", () => ({ workspacePays: vi.fn(async () => false) }));

import { trialOf } from "@/lib/billing/free-trial";
import { workspacePays } from "@/lib/shop/smart-gate";
import { TrialNote } from "@/app/app/trial-note";

const state = (s: Awaited<ReturnType<typeof trialOf>>) => vi.mocked(trialOf).mockResolvedValue(s);
/** Every string and every href in a React element tree (the element types are components, so JSON cannot be used). */
const text = (node: unknown): string => {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  const props = (node as { props?: { children?: unknown; href?: string } }).props;
  return props ? `${props.href ?? ""} ${text(props.children)}` : "";
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(workspacePays).mockResolvedValue(false);
});

describe("the Free trial note", () => {
  it("shows nothing to an existing workspace, a waiting one, a newsroom or a payer", async () => {
    for (const s of [{ kind: "off" }, { kind: "legacy" }, { kind: "none", reason: "waiting" }] as const) {
      state(s);
      expect(await TrialNote({ tenantId: "t", lang: "en" })).toBeNull();
    }
    state({ kind: "used", orders: 15, replies: 3, by: "orders" });
    vi.mocked(workspacePays).mockResolvedValue(true);
    expect(await TrialNote({ tenantId: "t", lang: "en" })).toBeNull();
  });

  it("shows the progress while it runs, in each language's own digits", async () => {
    state({ kind: "active", orders: 12, replies: 80 });
    expect(text(await TrialNote({ tenantId: "t", lang: "en" }))).toContain("12 of");
    expect(text(await TrialNote({ tenantId: "t", lang: "ckb" }))).toContain("١٢");
  });

  it("when it is over, says what works and offers the upgrade and the top-up", async () => {
    state({ kind: "used", orders: 15, replies: 20, by: "orders" });
    const out = text(await TrialNote({ tenantId: "t", lang: "en" }));
    expect(out).toContain("still work");
    expect(out).toContain("/app/billing");
    expect(out).toContain("product=CREDITS&plan=CREDITS_5");
  });

  it("explains a denied account differently", async () => {
    state({ kind: "none", reason: "denied" });
    expect(text(await TrialNote({ tenantId: "t", lang: "en" }))).toContain("already");
  });

  it("a failure only hides the note", async () => {
    vi.mocked(trialOf).mockRejectedValue(new Error("db"));
    expect(await TrialNote({ tenantId: "t", lang: "en" })).toBeNull();
  });
});
