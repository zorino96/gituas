import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { expect, it } from "vitest";

import { en } from "@/lib/i18n/en";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { refusalLine } from "@/lib/mcp/refusal-log";
import { mcpSentence } from "@/lib/mcp/tools/sentences";

const named = (tool: string, text: string) => refusalLine(tool, text).replace(`mcp ${tool} refused: `, "");

it("names the refusal, or the fields that did not fit, and never a value", () => {
  expect(refusalLine("post_instagram", mcpWords("en").refuse.storyNotApplied)).toBe("mcp post_instagram refused: storyNotApplied");
  expect(refusalLine("post_now", "MCP error -32602: Input validation error: Invalid arguments for tool post_now: Invalid input: expected array, received undefined at platforms\nToo big: expected string to have <=60 characters at media_id")).toBe("mcp post_now refused: arguments at platforms, media_id");
  expect(refusalLine("post_now", "purple elephants dance on Tuesdays")).toBe("mcp post_now refused: in other words");
});

it("names the refusals the live log had in other words", () => {
  expect(named("send_message", "Nothing was sent: the link https://example.com is not saved.")).toBe("linkNotSaved");
  expect(named("send_message", "Nothing was left of the text after links, phone numbers and @handles were removed. Write it without them.")).toBe("linksOnly");
  expect(named("send_message", "Outside Messenger's 24-hour reply window — you can only reply within 24h of the person's last message.")).toBe("window24h");
  expect(named("send_message", en.errors.window24h)).toBe("window24h");
  expect(named("send_message", en.errors.expired)).toBe("notConnected");
  expect(named("send_message", 'FB messaging 400: {"error":{"code":1}}')).toBe("metaFailed");
  expect(named("list_conversations", "Could not read from Meta right now. Ask the person to try again.")).toBe("metaFailed");
  expect(named("list_conversations", "Checking the rule took too long. Nothing was saved; try again in a moment.")).toBe("tooSlow");
  expect(named("read_message_file", "This workspace has no message with that id. Use a message id exactly as the opened conversation returned it, with its platform.")).toBe("notFound");
  expect(named("set_youtube_thumbnail", "YouTube is still processing this video, and a thumbnail is only taken once it has finished (a Short needs this). Nothing was changed.")).toBe("stillProcessing");
  expect(named("add_chat_files", "File 1 of 2 was not stored. The file did not arrive.")).toBe("fileGone");
});

/** Every sentence written into refuse(...), new ToolRefusal(...) or message-file's refusal(...); a `${value}` counts as "3". */
function sentences(where: string): { file: string; text: string }[] {
  const full = path.join(process.cwd(), where);
  const files = where.endsWith(".ts") ? [full] : readdirSync(full, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => path.join(full, f));
  const found: { file: string; text: string }[] = [];
  const read = (n: ts.Expression | undefined): string[] => {
    if (!n) return [];
    if (ts.isStringLiteralLike(n)) return [n.text];
    if (ts.isTemplateExpression(n)) return [n.head.text + n.templateSpans.map((s) => `3${s.literal.text}`).join("")];
    if (ts.isConditionalExpression(n)) return [...read(n.whenTrue), ...read(n.whenFalse)];
    return [];
  };
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && ["refuse", "refusal", "ToolRefusal"].includes(n.expression.getText(source))) {
        // A sentence that is only values ("${a} ${b}") carries no words of its own to name.
        for (const text of read(n.arguments?.[0])) if (/[a-z]{3}/i.test(text)) found.push({ file: path.basename(file), text });
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

it("has a name for every refusal sentence in the source", () => {
  const all = [
    ...sentences("src/lib/mcp"),
    // The chat tools' refusals reach an AI app in its own words (tools/sentences.ts).
    ...sentences("src/lib/chat/tools").map((s) => ({ ...s, text: mcpSentence(s.text) })),
    ...sentences("src/lib/chat/message-file.ts"),
  ];
  expect(all.length).toBeGreaterThan(200);
  expect(all.filter((s) => named("any_tool", s.text) === "in other words")).toEqual([]);
});
