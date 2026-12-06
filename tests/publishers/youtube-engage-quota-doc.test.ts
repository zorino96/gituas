import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The quota note in youtube-engage.ts is the only place the app states the
// YouTube quota model. It must match Google's determine_quota_cost page:
// uploads and search have their own buckets, not the 1,600-unit figure.
const header = readFileSync("src/lib/publishers/youtube-engage.ts", "utf8").split("\n").slice(0, 20).join("\n");

describe("youtube-engage quota note", () => {
  it("no longer states the stale 1,600-unit upload cost", () => {
    expect(header).not.toMatch(/1,600/);
  });

  it("names the 10,000 shared pool and the separate upload and search buckets", () => {
    expect(header).toMatch(/10,000 units/);
    expect(header).toMatch(/videos\.insert[\s\S]*own buckets?/);
    expect(header).toMatch(/search\.list/);
    expect(header).toMatch(/100 calls a day/);
  });

  it("links the Google quota page the note is based on", () => {
    expect(header).toContain("https://developers.google.com/youtube/v3/determine_quota_cost");
  });
});
