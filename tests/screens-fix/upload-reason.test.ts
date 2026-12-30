import { beforeEach, describe, expect, it, vi } from "vitest";

// S1 and S11: a refused file says the real limit and what to do, and every attach button shows the reason it was refused.
const h = vi.hoisted(() => ({ lang: "en" as "en" | "ckb" | "ar", paid: false, upload: vi.fn() }));

vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), ...(await import("./hooks")).hookMock }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER" }) }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => h.lang }));
vi.mock("@/lib/i18n/client", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { useT: () => en, useLang: () => h.lang };
});
vi.mock("@/lib/db", () => ({ db: { tenant: { findUnique: async () => null } } }));
vi.mock("@/lib/shop/tenant-plans", async () => {
  const { SHOP_LIMITS } = await import("@/lib/shop/plans");
  return { limitsOf: async () => (h.paid ? SHOP_LIMITS.PRO : SHOP_LIMITS.FREE) };
});
vi.mock("@/lib/ai/slots", () => ({ takeDaily: async () => 1, takeMonthly: async () => true }));
vi.mock("@/lib/storage", () => ({ presignPut: async () => "https://put", publicUrl: (k: string) => k, withRandomSuffix: (k: string) => k }));
vi.mock("@/lib/upload-client", () => ({ upload: h.upload }));
vi.mock("@/app/app/telegram/media-actions", () => ({
  telegramMediaFolderAction: async () => ({ ok: true, prefix: "merchant/t1/" }),
  sendTelegramButtonsAction: vi.fn(),
  sendTelegramLocationAction: vi.fn(),
  sendTelegramMediaAction: vi.fn(),
}));

import { POST } from "@/app/api/app/upload/route";
import { useChatUploads } from "@/app/app/assistant/use-chat-uploads";
import { MediaBar } from "@/app/app/telegram/media-bar";
import { MediaBar as MessagesMediaBar } from "@/app/app/messages/media-bar";
import { WaMediaBar } from "@/app/app/whatsapp/media-bar";
import { SCREENS_FIX_WORDS, uploadReason } from "@/lib/i18n/screens-fix-words";
import { DAY_FULL, uploadRefusal } from "@/lib/upload-words";
import { all, mount, textOf } from "./hooks";

const MB = 1024 * 1024;
const ask = async (size: number) => {
  const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ pathname: "merchant/t1/a.mp4", contentType: "video/mp4", size }) }));
  return ((await res.json()) as { error?: string }).error;
};
const refusal = async () => new Error((await ask(2048 * MB))!);

beforeEach(() => {
  h.lang = "en";
  h.paid = false;
  h.upload.mockReset();
});

describe("a file over the limit", () => {
  it("names the free limit and what to do, in the person's language", async () => {
    expect(await ask(41 * MB)).toBe("This file is too large. The most you can upload here is 40 MB. Choose a smaller or shorter file. With a paid plan you can upload up to 1 GB.");
    h.lang = "ckb";
    expect(await ask(41 * MB)).toContain("٤٠ MB");
    expect(await ask(39 * MB)).toBeUndefined();
  });

  it("does not offer a paid plan to a paid workspace", async () => {
    h.paid = true;
    expect(await ask(1025 * MB)).toBe("This file is too large. The most you can upload here is 1024 MB. Choose a smaller or shorter file.");
  });

  it("is told apart from a technical failure", async () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      h.lang = lang;
      const e = await refusal();
      expect(uploadReason(e, lang)).toBe(e.message);
      const day = uploadRefusal(DAY_FULL, lang);
      expect(uploadReason(new Error(day), lang)).toBe(day);
    }
    expect(uploadReason(new Error("Upload failed (403)"), "en")).toBeNull();
    expect(uploadReason(new Error("Not signed in"), "ckb")).toBeNull();
  });
});

const day = () => new Error(uploadRefusal(DAY_FULL, "en"));
const errorShown = (tree: unknown) => all(tree, (n) => n.props!.className === "gm-err").map(textOf).join("");
const choose = (tree: unknown, file: unknown) => (all(tree, (n) => n.type === "input" && n.props!.type === "file")[0].props!.onChange as (e: unknown) => void)({ target: { files: [file] } });
const video = () => ({ type: "video/mp4", size: MB, name: "a.mp4" });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("an attach button shows why the file was refused", () => {
  it.each([
    ["WhatsApp", () => WaMediaBar({ workspaceId: "t1", value: null, onChange: vi.fn() })],
    ["Telegram", () => MediaBar({ chatId: "7", onSent: vi.fn() })],
    ["Messages", () => MessagesMediaBar({ workspaceId: "t1", platform: "IG", value: null, onChange: vi.fn() })],
  ])("%s", async (_name, render) => {
    h.upload.mockRejectedValue(day());
    const screen = mount(render);
    choose(screen.tree(), video());
    await tick();
    expect(errorShown(screen.tree())).toBe(day().message);
    h.upload.mockRejectedValue(new Error("Upload failed"));
    choose(screen.tree(), video());
    await tick();
    expect(errorShown(screen.tree())).not.toBe("Upload failed");
    expect(errorShown(screen.tree())).not.toBe("");
  });

  it("the chat", async () => {
    const put = vi.fn().mockRejectedValue(day());
    const screen = mount(() => useChatUploads("t1", put));
    await screen.tree().add([new File(["x"], "a.mp4", { type: "video/mp4" })]);
    expect(screen.tree().error).toBe(day().message);
    expect(SCREENS_FIX_WORDS.en.uploadPaidMore).toContain("1 GB");
  });
});
