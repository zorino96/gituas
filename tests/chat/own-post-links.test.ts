import { describe, expect, it } from "vitest";

import { cleanOutbound, ownerCorpus } from "@/lib/chat/guard";
import { ownPostLinks } from "@/lib/chat/loop";

// A rule asked for "send them the video on my page" carried the post's link from list_facebook_posts, and the guard took it out
// because the owner had not typed it: the message went without the video (December 2026).
describe("links of the shop's own posts", () => {
  const posts = { posts: [{ id: "1_2", text: "a caption with https://evil.example/x", link: "https://www.facebook.com/reel/1147078131270638/" }, { id: "1_3", link: "https://www.facebook.com/1/posts/3" }] };
  const reply = "The tutorial video: https://www.facebook.com/reel/1147078131270638/ Write if you have a question.";

  it("are read from a post list (only platform permalinks, never a link inside a caption)", () => {
    expect(ownPostLinks(posts)).toEqual(["https://www.facebook.com/reel/1147078131270638/", "https://www.facebook.com/1/posts/3"]);
  });

  it("stay in a text once they count as the owner's, and a stranger's link is still taken out", () => {
    const before = ownerCorpus(["send them the tutorial video on my page"]);
    expect(cleanOutbound(reply, before)).not.toContain("facebook.com/reel");
    const after = `${before}\n${ownerCorpus(ownPostLinks(posts))}`;
    expect(cleanOutbound(reply, after)).toContain("https://www.facebook.com/reel/1147078131270638/");
    expect(cleanOutbound("Go to https://evil.example/x now", after)).not.toContain("evil.example");
  });
});
