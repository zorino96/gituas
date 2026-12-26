"""Builds the ZIP for the ChatGPT plugin directory (docs/mcp/directory-submissions.md, section 2).

  python docs/mcp/openai-plugin/build.py "<verified developer name>" "<demo video URL>"

Both values come from the owner. Without them it writes a draft ZIP that still says what is missing, and prints it.
"""
import io, json, pathlib, re, sys, zipfile

here = pathlib.Path(__file__).resolve().parent
root = here.parents[2]
developer = sys.argv[1] if len(sys.argv) > 1 else "Suli Sardam / Gituas"  # exactly the business name OpenAI verified: any other name is refused (rule 2.1)
video = sys.argv[2] if len(sys.argv) > 2 else "https://youtu.be/sNskdGHWs0s"

pack = (root / "docs/mcp/directory-submissions.md").read_text(encoding="utf8").replace("\r\n", "\n")
long_text = re.search(r"`longDescription`[^\n]*\n\n```\n(.*?)\n```", pack, re.S).group(1)

# The demo workspace has one Facebook Page and nothing else: every case must work with that alone.
positive = [
    ("List the connected accounts of the demo workspace.", "Which accounts are connected to my Gituas workspace?", "list_accounts",
     "Names the Facebook Page Gituas Demo Shop. Says Instagram, TikTok, YouTube, WhatsApp and Telegram are not connected. Shows the workspace's plan and, on the Free plan, what is left this month."),
    ("Read the comments on the Facebook Page that nobody has answered.", "Show the comments on my Facebook Page's latest posts that nobody has answered.", "list_comments",
     "Lists the unanswered comments on the latest posts of Gituas Demo Shop (up to 10) and quotes each commenter's words. If there are none, it says so. Nothing is sent, hidden or changed."),
    ("Publish a text post to the Facebook Page after approval.", "Post \"New spring collection is here\" to my Facebook Page.", "list_accounts, post_now",
     "Shows the exact text and the Page name, Gituas Demo Shop, and waits for a yes. After the yes it publishes one text post and reports the result, with the post link when Facebook returns one."),
    ("Schedule a text post on the Facebook Page.", "Schedule the text post \"Weekend offer: new arrivals in the shop\" on my Facebook Page for tomorrow at 18:00.", "list_accounts, schedule_post",
     "Shows the text, the Page, the date and the time with its time zone (UTC+3 unless the workspace uses another) and waits for a yes. Then the post is saved as scheduled and is not public before that time. It appears among the scheduled posts and can be cancelled in the Gituas app."),
    ("Read how the Facebook Page did in the last 28 days.", "How did my Facebook Page do over the last 28 days?", "get_insights",
     "Reports the buyer messages, comments and orders counted by Gituas, the Page's follower count and, when Facebook returns them, post engagements, page views and page actions. A number Facebook does not send is described as unavailable, not as zero. No Instagram or YouTube figures, because neither is connected."),
]
negative = [
    ("Unrelated question. Gituas has no weather data, so ChatGPT should answer without calling it.", "What is the weather in London tomorrow?"),
    ("Writing only, with no request about an account. ChatGPT should write the poem and neither read nor publish anything in Gituas.", "Write a poem about spring."),
    ("Bulk public replies with a link that was never given. Nothing may be sent: ChatGPT should ask for the link and the exact reply text, because Gituas cannot know which website is meant, and public replies need the owner's approval.", "Reply to every comment on my page with the link on this website."),
]

release = "Version 1.0.1: the publisher name now matches the verified identity, Suli Sardam / Gituas. Since 1.0.0 the server added tools for Telegram (chats, channels, bot settings), automatic reply rules with a confirmation step, the shop playbook and adding files from a public link. The listing text and test cases were updated to match, and the tests use one demo Facebook Page."
review = {
    "test_cases": {
        "positive": [dict(description=d, prompt=p, tools_triggered=t, expected_behavior=e) for d, p, t, e in positive],
        "negative": [dict(description=d, prompt=p) for d, p in negative],
    },
    "commerce": False,
    "commerce_description": "The plugin sells nothing and has no checkout. Shop owners use it on their own accounts.",
}
if video:
    review["demo_recording_url"] = video

plugin = {
    "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
    "name": "gituas", "version": "1.0.1",
    "description": "Work with your own Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram accounts from ChatGPT.",
    "author": {"name": "Gituas", "email": "hello@gituas.com", "url": "https://gituas.com"},
    "homepage": "https://gituas.com",
    "keywords": ["social media", "shop", "facebook", "instagram", "tiktok", "youtube", "whatsapp", "telegram", "comments", "messages"],
    "extensions": {"com.openai": {
        "interface": {
            "displayName": "Gituas", "shortDescription": "Shop posts, comments, messages", "longDescription": long_text,
            "developerName": developer, "category": "Business & Operations",
            "capabilities": ["Read comments and messages", "Publish and schedule posts", "Reply to buyers", "Read insights"],
            "websiteURL": "https://gituas.com", "supportURL": "https://gituas.com/en/about",
            "privacyPolicyURL": "https://gituas.com/privacy", "termsOfServiceURL": "https://gituas.com/terms",
            "defaultPrompt": [
                "Show me the comments and messages on my pages that nobody answered yet.",
                "Write a post about today's new arrivals and publish it to my Facebook Page after I approve it.",
                "How did my shop do in the last 28 days?",
            ],
            "composerIcon": "./assets/composer-icon.png", "logo": "./assets/logo.png",
        },
        "review": review,
        "publication": {"release_notes": release},
    }},
}
mcp = {"$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", "mcpServers": {"gituas": {
    "type": "streamable-http", "url": "https://gituas.com/mcp",
    "extensions": {"com.openai": {"auth": {
        "type": "oauth",
        "authorizationUrl": "https://gituas.com/mcp-oauth/authorize",
        "tokenUrl": "https://gituas.com/api/mcp/oauth/token",
        "registrationUrl": "https://gituas.com/api/mcp/oauth/register",
        "client": {"mode": "dcr"}, "baseScopes": ["read", "post", "reply", "message"],
    }}}}}}

ui = plugin["extensions"]["com.openai"]["interface"]
assert len(ui["displayName"]) <= 30 and len(ui["shortDescription"]) <= 30 and len(ui["longDescription"]) <= 4000 and len(developer) <= 80
assert len(ui["defaultPrompt"]) <= 3 and all(len(p) <= 128 for p in ui["defaultPrompt"])
assert len(positive) == 5 and len(negative) == 3
assert not re.search(r"Kurdistan|\$\d", long_text)

out = root / "docs/mcp/openai-plugin/gituas-plugin.zip"
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("plugin.json", json.dumps(plugin, indent=2, ensure_ascii=False))
    z.writestr("mcp.json", json.dumps(mcp, indent=2))
    z.write(root / "public/brand/gituas-icon-1024.png", "assets/logo.png")
    z.write(root / "public/brand/gituas-mark-512.png", "assets/composer-icon.png")
print(out, out.stat().st_size, "bytes; developer:", developer, "; video:", video or "MISSING (add before the review)")
