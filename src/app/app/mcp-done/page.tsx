import { getLang } from "@/lib/i18n";
import { mcpWords } from "@/lib/i18n/mcp-words";

export const dynamic = "force-dynamic";

/** Where the connect link of an AI app ends: tells the person to return to the AI app (or that connecting failed). */
export default async function McpDonePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const w = mcpWords(await getLang({ mcpFlow: true }));
  const failed = !!(await searchParams).error;
  return (
    <div className="gm-card" style={{ maxWidth: 480, margin: "24px auto" }}>
      <p style={{ margin: 0 }}>{failed ? w.link.connectFailed : w.back.connected}</p>
    </div>
  );
}
