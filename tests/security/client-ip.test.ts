import { describe, expect, it } from "vitest";

import { clientIp } from "@/lib/client-ip";
import { callerKey } from "@/lib/mcp/http";

const h = (o: Record<string, string>) => new Headers(o);

describe("clientIp", () => {
  it("prefers the edge's x-real-ip over anything in x-forwarded-for", () => {
    expect(clientIp(h({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  });
  it("uses the right-most x-forwarded-for entry, never the client-supplied first one", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 7.7.7.7, 203.0.113.9" }))).toBe("203.0.113.9");
  });
  it("a spoofed first entry cannot change the key", () => {
    const real = "203.0.113.9";
    const a = clientIp(h({ "x-forwarded-for": `1.1.1.1, ${real}` }));
    const b = clientIp(h({ "x-forwarded-for": `2.2.2.2, ${real}` }));
    expect(a).toBe(b);
  });
  it("falls back to unknown when no header exists", () => {
    expect(clientIp(h({}))).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": " , " }))).toBe("unknown");
  });
  it("callerKey uses the same rule", () => {
    expect(callerKey(new Request("https://x.test", { headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.9" } }))).toBe("203.0.113.9");
  });
});
