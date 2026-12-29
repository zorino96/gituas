import { expect, it } from "vitest";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { refusalLine } from "@/lib/mcp/refusal-log";

it("names the refusal, or the fields that did not fit, and never a value", () => {
  expect(refusalLine("post_instagram", mcpWords("en").refuse.storyNotApplied)).toBe("mcp post_instagram refused: storyNotApplied");
  expect(refusalLine("post_now", "MCP error -32602: Input validation error: Invalid arguments for tool post_now: Invalid input: expected array, received undefined at platforms\nToo big: expected string to have <=60 characters at media_id")).toBe("mcp post_now refused: arguments at platforms, media_id");
  expect(refusalLine("post_now", 'instagram_account "my.shop" is not an Instagram account connected to this workspace.')).toBe("mcp post_now refused: in other words");
});
