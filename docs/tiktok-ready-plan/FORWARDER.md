# gituas.vercel.app forwarder (spec, not deployed)

## Why
Until TikTok approves the gituas.com revision, the APPROVED production TikTok app is used for everyone. That app only has `https://gituas.vercel.app/api/oauth/tiktok/callback` registered and only verifies the `https://gituas.vercel.app/` URL prefix. So for now:

- TikTok redirect_uri is `https://gituas.vercel.app/api/oauth/tiktok/callback` (Railway env `TIKTOK_REDIRECT_BASE=https://gituas.vercel.app`; authorize and token exchange both read it through `redirectUriFor()`).
- TikTok PULL_FROM_URL media URLs are `https://gituas.vercel.app/m/<path>` (Railway env `TIKTOK_MEDIA_ORIGIN=https://gituas.vercel.app`; only the TikTok publish path uses it).
- gituas.vercel.app becomes a thin forwarder to gituas.com. It holds no app code, no database and no secrets.

Both envs unset = today's behaviour (everything on gituas.com). When TikTok approves the gituas.com revision, remove both envs and retire the forwarder (see "Retire").

## What the forwarder must do (a Vercel project containing only `vercel.json` and static files)

1. OAuth callback and the rest of `/api/oauth/*`: HTTP 307 redirect to `https://gituas.com/api/oauth/:path*`, query string kept (code, state, error are in it). The browser lands on gituas.com with its session cookie, so the callback finishes there.
2. `/m/:path*`: REWRITE (proxy, not redirect) to `https://gituas.com/m/:path*`. TikTok's fetcher is not guaranteed to follow redirects and requires the URL to stay on the verified prefix, so bytes must be served from this host. Range requests and the `content-range` / `accept-ranges` headers must pass through (the /m route already forwards them).
3. `/api/meta/webhooks` and `/api/meta/data-deletion`: REWRITE to `https://gituas.com/...` (Meta may still call the old host; the POST body and the GET verification challenge must reach the real handler unchanged).
4. Keep the TikTok verification static files served from this host, as they are today: `tiktokVuAukhtOy3WXAbWGX9nVnnxGGgOj5zPW.txt` and `tiktokp0rmz18Ja8Gp88bZlyAWqSXpXJDiRRGr.txt` (copy from `public/`), plus `/` URL-property verification as TikTok shows it in the portal. Also keep `googlee6256b1aff60f4c4.html` and `44377015890e698134f5b8d178a97bd1.txt` (Google / other verifications) until the owner confirms they are no longer needed.
5. No crons (the old app's `crons` block in `vercel.json` must be gone, otherwise the old project keeps calling dead endpoints), no serverless functions, no env vars.
6. Everything else: 307 to the same path on `https://gituas.com` (so old links keep working), EXCEPT `/api/auth/*` (Auth.js callbacks must NOT be forwarded; see Open checks).
7. Disable Git auto-deploy on the Vercel project (Project Settings > Git > disconnect, or an ignored build step), so a push to the repo can never replace the forwarder with the full app.

## `vercel.json` shape

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "redirects": [
    { "source": "/api/oauth/:path*", "destination": "https://gituas.com/api/oauth/:path*", "permanent": false, "statusCode": 307 }
  ],
  "rewrites": [
    { "source": "/m/:path*", "destination": "https://gituas.com/m/:path*" },
    { "source": "/api/meta/webhooks", "destination": "https://gituas.com/api/meta/webhooks" },
    { "source": "/api/meta/data-deletion", "destination": "https://gituas.com/api/meta/data-deletion" }
  ]
}
```

Notes for whoever builds it:
- Vercel serves static files from the project's output directory BEFORE applying `rewrites`, so the TikTok verification files win automatically; `redirects` run before the filesystem, so keep their sources narrow (only `/api/oauth/:path*`) and add the catch-all redirect (item 6) last, with `has`/negative-lookahead source such as `/((?!api/auth|m/|api/meta/|tiktok.*\.txt|google.*\.html|[0-9a-f]{32}\.txt).*)`, only after testing it on a preview deployment.
- A static output directory needs at least one file (`public/` with the verification files; an `index.html` is fine, it can redirect to `https://gituas.com`).
- No `crons` key at all.

## Verify before anything depends on it (after deploy; orchestrator + owner OK)

```
curl -sI "https://gituas.vercel.app/api/oauth/tiktok/callback?code=x&state=y"    # 307, Location: https://gituas.com/api/oauth/tiktok/callback?code=x&state=y
curl -sI https://gituas.vercel.app/tiktokVuAukhtOy3WXAbWGX9nVnnxGGgOj5zPW.txt   # 200, static
curl -sI -H "Range: bytes=0-99" https://gituas.vercel.app/m/merchant/<known file>  # 206 (or 200) with bytes, content-type video/image
curl -s "https://gituas.vercel.app/api/meta/webhooks?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"  # same answer as gituas.com
```

## Order of go-live (matches TT-B3 / TT-B4)

1. Deploy the forwarder to gituas.vercel.app (replaces the old app there, which stops its crons). Verify with the curls above.
2. Deploy the code (`railway up`), set `TIKTOK_REDIRECT_BASE=https://gituas.vercel.app` and `TIKTOK_MEDIA_ORIGIN=https://gituas.vercel.app` on Railway.
3. Only then set `TIKTOK_SANDBOX=0` (or unset). Credentials issued by the sandbox app must be reconnected (the credential's app marker already makes refresh use the right key).
4. Test with a real non-tester TikTok account: connect, then a SELF_ONLY post (unaudited apps are limited to private posts).

## Gating still correct when `TIKTOK_SANDBOX=1`

The pin env does not change the coming-soon gating (TT-2 / TT-3): with `TIKTOK_SANDBOX=1` non-tenant workspaces still get the coming-soon note and `tiktok_soon`. If sandbox is switched on again WITH `TIKTOK_REDIRECT_BASE` set, the sandbox app would be sent to the pinned host too; the sandbox app must then have that callback registered, or unset the pin first.

## Open checks (owner, before the old app is removed)

- Does the production TikTok ADS app (`TIKTOK_ADS`) have its redirect on vercel.app? Until confirmed, TikTok Ads stays on `NEXT_PUBLIC_APP_URL` (not pinned).
- Meta, Google and GitHub callbacks that may still point at vercel.app: confirm in each portal. Anything registered there other than `/api/oauth/*` would need its own forward. Auth.js sign-in callbacks (`/api/auth/*`) must NOT be forwarded.
- Do not delete the Vercel project while TikTok still points at it. Do not change the production TikTok app's registered redirect / URL prefix while its revision is in review.

## Retire (after TikTok approves the gituas.com revision)

Remove `TIKTOK_REDIRECT_BASE` and `TIKTOK_MEDIA_ORIGIN` from Railway, redeploy, test one connect and one post on gituas.com, then keep the forwarder for one more week for in-flight links before shutting it down.
