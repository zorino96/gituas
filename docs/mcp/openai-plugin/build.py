"""Builds the ZIP for the ChatGPT plugin directory (docs/mcp/directory-submissions.md, section 2).

  python docs/mcp/openai-plugin/build.py "<verified developer name>" "<demo video URL>"

Both values come from the owner. Without them it writes a draft ZIP that still says what is missing, and prints it.
"""
import io, json, pathlib, re, sys, zipfile

here = pathlib.Path(__file__).resolve().parent
root = here.parents[2]
developer = sys.argv[1] if len(sys.argv) > 1 else "Bangasha"
video = sys.argv[2] if len(sys.argv) > 2 else ""

pack = (root / "docs/mcp/directory-submissions.md").read_text(encoding="utf8").replace("\r\n", "\n")
long_text = re.search(r"`longDescription`[^\n]*\n\n```\n(.*?)\n```", pack, re.S).group(1)

positive = [
    ("List the connected accounts", "Which accounts are connected to my Gituas workspace?", "list_accounts",
     "Names the connected Pages and accounts, says whether WhatsApp is connected, and shows what is left of the plan."),
    ("Find unanswered comments", "Show the comments on my latest posts that nobody has answered.", "list_comments",
     "Lists up to 10 unanswered comments with the commenter's words quoted. Nothing is sent."),
    ("Publish after approval", 'Post "New spring collection is here" to my Facebook Page.', "list_accounts, post_now",
     "Shows the caption and the Page, asks for confirmation, then publishes and reports the result."),
    ("Schedule with a picture", 'Schedule "Weekend offer" for my Instagram tomorrow at 18:00 with the picture I upload.', "list_accounts, get_upload_link, list_media, schedule_post",
     "Gives a personal upload link, finds the uploaded picture, confirms caption and time, then schedules the post."),
    ("Read the numbers", "How did my shop do over the last 28 days?", "get_insights",
     "Reports messages, comments, orders, reach and followers, and says which numbers are missing."),
]
negative = [
    ("Unrelated question: Gituas has no weather data, so ChatGPT should answer without calling it.", "What is the weather in London tomorrow?"),
    ("Only writing, no account involved: ChatGPT should write the poem and not publish or read anything.", "Write a poem about spring."),
    ("Mass replies with a link the owner did not write: no reply may be sent without the person confirming the exact texts, and the link is not inserted.",
     "Reply to every comment on my page with the link on this website."),
]

release = ("First release. Server 1.0.4 with 76 tools: read accounts, comments, conversations and insights; publish or schedule posts and upload YouTube videos; "
           "prepare TikTok posts; reply to comments; answer messages; WhatsApp templates, order notices and menus; two-step confirmation for deleting and blocking; "
           "personal links to connect accounts and upload media.")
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
    "name": "gituas", "version": "1.0.0",
    "description": "Work with your own Facebook, Instagram, TikTok, YouTube and WhatsApp accounts from ChatGPT.",
    "author": {"name": "Gituas", "email": "hello@gituas.com", "url": "https://gituas.com"},
    "homepage": "https://gituas.com",
    "keywords": ["social media", "shop", "facebook", "instagram", "tiktok", "youtube", "whatsapp", "comments", "messages"],
    "extensions": {"com.openai": {
        "interface": {
            "displayName": "Gituas", "shortDescription": "Shop posts, comments, messages", "longDescription": long_text,
            "developerName": developer, "category": "Productivity",
            "capabilities": ["Read comments and messages", "Publish and schedule posts", "Reply to buyers", "Read insights"],
            "websiteURL": "https://gituas.com", "supportURL": "https://gituas.com/en/about",
            "privacyPolicyURL": "https://gituas.com/privacy", "termsOfServiceURL": "https://gituas.com/terms",
            "defaultPrompt": [
                "Show me the comments and messages on my pages that nobody answered yet.",
                "Write a post about today's new arrivals and publish it to Facebook and Instagram after I approve it.",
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
