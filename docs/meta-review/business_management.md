# App Review: `business_management`

Prepared 2026-12-23. The permission is **not approved yet**.

Before you use this file:

- The code for it (third login configuration, portfolio line in the Page list) must be **deployed**. Check: the Page list shows "From the business portfolio: ..." under a portfolio Page.
- Do section D first, then record (section C), then paste section A and B into the form.
- Sentences marked **(guess)** are about Meta's own screens. They were not checked.

---

## A. Form answers (English, ready to paste)

### A1. Short (under 500 characters)

```
Gituas uses business_management only to list the Facebook Pages in the business portfolios of the person who signs in, so that they can pick a Page to connect. Some Pages are reached only through a portfolio and are missing from their normal Page list. Gituas reads each portfolio's ID and name and its Pages' ID, name and Page token. It creates, edits or deletes nothing in the business. The temporary sign-in record expires in 10 minutes; Disconnect deletes the Page token.
```

### A2. Full

```
How Gituas uses business_management

Gituas (gituas.com) lets a shop owner connect their own Facebook Page, publish to it and answer its comments and messages. Some owners reach their Page only through a Meta business portfolio. Such a Page can be missing from the list returned by GET /me/accounts, so the owner cannot choose it.

When the owner signs in with Facebook, Gituas calls:
1. GET /me/businesses (fields id, name)
2. GET /{business-id}/owned_pages and GET /{business-id}/client_pages (fields id, name, access_token)

The Pages found are added to the list of Pages the owner can choose from. A Page that Gituas finds in one of those portfolios is shown with the line "From the business portfolio: <name>". The owner picks the Page or Pages to connect. When there is only one Page in total, it is connected directly.

That is the only use. Gituas sends only read requests for this permission. It does not create, edit or delete anything in the business portfolio, and it does not read ad accounts, people, roles, payment information or other business assets.

Value for the person

The owner can connect the Page their shop really uses, without moving it out of the portfolio or changing its roles first.

Data read
- Portfolio ID: used to ask for that portfolio's Pages. Not stored.
- Portfolio name: shown next to the Page in the selection list.
- Page ID, name and Page access token: to show the list and to connect the chosen Page.

How long it is kept
- The selection list (Page IDs and names, portfolio names) and the person's sign-in token are kept in a temporary record only when there is more than one Page. The token is encrypted (AES-256-GCM). The record works for 10 minutes. It is deleted when the person connects a Page or cancels. A record that simply expired cannot be used and is erased the next time it is opened or another selection is started.
- Of the Pages, only the chosen one is saved: its ID, name, picture address, granted permissions and its Page access token (encrypted). This stays until the person disconnects the Page or deletes their Gituas account.
- Tokens of Pages that were not chosen are not saved.

How it is removed
- Settings > Accounts > Disconnect deletes the Page's token and connection at once, together with the comments and messages stored from that Page.
- The Page name can remain in the workspace's activity log and shop record until the account is deleted.
- To delete the whole account and its data, the person writes to hello@gituas.com; this is done within 30 days. Instructions: https://gituas.com/data-deletion
- The person can also remove Gituas in Facebook's own Business Integrations settings, which stops the access.
```

### For us: where the code supports each claim (do not paste)

Line numbers are as of 2026-12-23, after the fix that followed commit `b131015d`; they move when the files change.

| Claim | File and line |
|---|---|
| Portfolios are read with fields id, name (up to 25 asked, first 10 used) | `src/lib/oauth/flow.ts:220`, `223-224` |
| Owned and client Pages with id, name, access_token (up to 100 each), read requests only | `src/lib/oauth/flow.ts:221-237` |
| Used only to add Pages to the choice list and name their portfolio; `/me/accounts` Pages come first | `src/lib/oauth/flow.ts:192-200` |
| No other call to a business anywhere in `src` | `fetchBusinessPages`, `src/lib/oauth/flow.ts:209` (only caller: line 196) |
| Portfolio name is cleaned and cut to 60 characters | `src/lib/oauth/flow.ts:123-129` |
| Line "From the business portfolio:" | `src/app/connect/facebook/page.tsx:87-92`, `src/lib/i18n/en.ts` (`fromPortfolio`) |
| List only when there is more than one Page; it holds id, name, portfolio name | `src/lib/oauth/flow.ts:387-391` |
| Sign-in token encrypted in the temporary record | `src/lib/oauth/flow.ts:561`, AES-256-GCM in `src/lib/vault.ts:3` |
| 10 minutes; deleted on connect, cancel, opening after expiry, next selection | `src/lib/oauth/flow.ts:586, 706, 714, 651, 557` |
| Page token saved encrypted, only for the chosen Page | `src/lib/oauth/flow.ts:608`, `689` |
| Activity log line and shop record keep the Page name | `src/lib/oauth/flow.ts:622-637` |
| Disconnect deletes token, messages, link to the shop | `src/app/app/actions.ts:256-269` |
| 30 days account deletion on request | `src/app/(legal)/privacy/page.tsx:388-395`, `src/app/(legal)/data-deletion/page.tsx` |
| Who gets the new configuration | `src/lib/oauth/facebook-config.ts:42-45, 57-59` |

### For us: fix or know before submitting

1. **Privacy policy:** section 4a now names `business_management` and the portfolio data (English, Kurdish, Arabic). It must be **deployed** before submitting. Check: https://gituas.com/privacy shows `business_management`.
2. **Meta's data deletion callback** (`src/app/api/meta/data-deletion/route.ts:72-88`) matches only Instagram ids. It does not remove a Facebook-only connection. Do not claim that it does.
3. **Fallback:** without this permission Gituas also tries to read the ticked Pages one by one (`flow.ts:160`). It works for some portfolio Pages and not for others. If a reviewer asks why the permission is needed: that fallback is not reliable, and the portfolio lists are the supported way.
4. After approval, the "Facebook sent us no Page" screen still says Meta has not given the permission (`connectNoPage.portfolio.still` in the three language files). Update it then.

---

## B. Reviewer test steps (English, ready to paste)

```
What you need
- A Facebook account that manages a business portfolio holding at least one Page. To see the Page selection screen, the account needs two Pages in total (for example one ordinary Page and one reached only through the portfolio).
- The Gituas review account given with this submission (email and password).

Steps
1. Open https://gituas.com and press "Sign in". If a language screen appears, choose English.
2. Sign in with the email and password of the review account. It is already enabled for this review.
3. If a Facebook Page is already connected there, open https://gituas.com/app/settings and press "Disconnect" next to it first.
4. Open https://gituas.com/app/settings. Under "Accounts", tick the box "I own the accounts I connect, or their owner has authorized me to manage them".
5. In the "Facebook" row press "Connect".
6. Sign in to Facebook. In Facebook's window allow the access to your business, choose your business portfolio and your Pages, and continue.
7. Gituas shows "Which page should be connected?". A Page held in a business portfolio has the line "From the business portfolio: <name>" under it. Tick that Page only, then press "Connect the selected pages".
8. Open https://gituas.com/app/settings again if you are on another screen. The "Facebook" row shows the connected Page.
9. Open https://gituas.com/app/publish. Choose a photo, write a caption, keep "Facebook" switched on and "Now" selected, then press "Publish — Facebook".
10. The screen "Publishing result" shows "Published.". Press "View" to see the post on the Facebook Page.
11. To remove the data: Settings, press "Disconnect" next to the Page and confirm.
```

---

## C. Recording script (owner, Windows, one take, normal speed)

### Prepare (before pressing record)

1. Section D is finished and the recording Gituas workspace is enabled.
2. The recording Facebook account has a role on the Meta app (admin, developer or tester). Without a role it sees "Feature unavailable".
3. Two Pages on that account:
   - **Page P**: in a business portfolio, and reached *only* through it. Your personal profile is not listed under the Page's direct "People with Facebook access" **(guess: how Meta names it)**.
   - **Page N**: an ordinary Page. Without a second Page, Gituas connects at once and the list never appears.
   - Page N must not be in a portfolio. If Page P shows **without** the portfolio line in Gituas, it is not in the portfolio you chose, or the new configuration is not in use. Fix that and start again.
4. In Facebook settings, Business Integrations, remove Gituas, so the full consent screens appear again **(guess: menu name)**.
5. In Gituas, disconnect every Facebook Page in that workspace.
6. Sign out of Gituas and of Facebook.
7. App language English (Gituas and Facebook).
8. Hide private data: a new browser profile, bookmarks bar hidden (Ctrl+Shift+B), other tabs and programs closed, Windows "Do not disturb" on, password managers off. Keep passwords hidden (dots). Do not open the email inbox or the Facebook home feed. Use test Pages and a test portfolio.
9. Record the whole screen with the browser address bar visible: Snipping Tool, video mode (Win+Shift+R), or OBS. No speed-up, no cuts.
10. Have one photo ready for the post.

### Script

| # | Click | Must be on screen | English caption |
|---|---|---|---|
| 1 | Type `gituas.com` in the address bar | Front page and the address | "Gituas lets shop owners manage their own Facebook Pages." |
| 2 | "Sign in" (choose English if asked), sign in to Gituas | Sign-in page, then the app | "The owner signs in to Gituas." |
| 3 | Go to `gituas.com/app/settings` | "Settings", "Accounts", Facebook "Not connected" | "No Facebook Page is connected yet." |
| 4 | Tick the ownership box, then "Connect" in the Facebook row | Facebook's sign-in page | "The owner starts Facebook Login for Business." |
| 5 | Sign in to Facebook | Facebook's window naming Gituas | "The owner signs in with their personal Facebook account." |
| 6 | Continue (or "Edit settings") and go on **(guess: button names)** | The consent screen that names the **business** access **(guess: wording such as "Manage your business")**. Wait 3 seconds. | "Gituas asks for business_management to find Pages held in a business portfolio." |
| 7 | Choose the business portfolio **(guess: screen layout)** | The test portfolio ticked | "The owner chooses the business portfolio." |
| 8 | Choose Page P and Page N, then save | Both Pages ticked | "The owner chooses the Pages to share." |
| 9 | Wait, do not click | "Which page should be connected?" and under Page P **"From the business portfolio: ..."**. Wait 5 seconds. | "This Page is held in a business portfolio. Gituas read the portfolio with business_management." |
| 10 | Untick Page N, tick Page P, press "Connect the selected pages" | The button shows "Connecting…" | "The owner connects only the portfolio Page." |
| 11 | If a setup screen appears, go to `gituas.com/app/settings` | Facebook "1 connected" and Page P's name | "The portfolio Page is now connected." |
| 12 | Go to `gituas.com/app/publish`, choose the photo, write a short caption | "Facebook" switched on with Page P's name, "Now" selected | "The owner writes a post for this Page." |
| 13 | "Publish — Facebook" | "Publishing result", "Published." | "Gituas publishes the post to the Page." |
| 14 | "View" | The same post on Facebook, under Page P's name, same text and photo. Wait 5 seconds. | "The post is live on the Facebook Page." |
| 15 | Back in Gituas Settings, "Disconnect" next to Page P, confirm | The confirm message, then "Not connected" | "The owner can remove the connection; the token is deleted." |

If step 6 names no business access, or step 9 has no portfolio line, **stop**: the new configuration is not in use. Check section D.

The Page list is valid for 10 minutes, so do not pause long at step 9.

After step 15, connect again only if you still need the Page.

### هەنگاوەکانی تۆمارکردن (بە کوردی)

پێش تۆمارکردن:

- دوو پەیجت هەبێت: **پەیجی P** کە تەنها لە ڕێگەی business portfolio دەستت پێی دەگات، و **پەیجی N** کە پەیجێکی ئاساییە. ئەگەر تەنها یەک پەیج بێت، لیستەکە دەرناکەوێت.
- ئەکاونتی فەیسبووکەکەت دەبێت ڕۆڵی هەبێت لە ئەپی Meta (admin یان developer یان tester).
- لە ڕێکخستنی فەیسبووک، لە Business Integrations، Gituas لاببە. لە Gituas ـیش هەموو پەیجەکان Disconnect بکە.
- لە Gituas و فەیسبووک دەربچۆ. زمان با English بێت.
- زانیاری تایبەت بشارەوە: پڕۆفایلێکی نوێی وێبگەڕ، تابەکانی تر دابخە، Do not disturb هەڵبکە، پاسوۆرد دەرنەکەوێت، ئیمەیڵ و لاپەڕەی سەرەکی فەیسبووک مەکەرەوە.
- هەموو شاشەکە تۆمار بکە (Win+Shift+R یان OBS). یەک جار بێ بڕین و بێ خێراکردن.

لە کاتی تۆمارکردن:

1. لە شریتی ناونیشان بنووسە `gituas.com`.
2. دەست بنێ بە "Sign in" (ئەگەر زمان پرسیار کرا English هەڵبژێرە) و بچۆ ژوورەوە.
3. بڕۆ بۆ `gituas.com/app/settings`. با دەرکەوێت کە فەیسبووک "Not connected" ـە.
4. چوارگۆشەی خاوەندارێتی نیشانە بکە، پاشان لە ڕیزی Facebook دەست بنێ بە "Connect".
5. بە ئەکاونتی کەسیی فەیسبووکەکەت بچۆ ژوورەوە.
6. بەردەوام بە. لەو شاشەیەی کە باسی دەستگەیشتن بە business دەکات، ٣ چرکە بوەستە.
7. business portfolio ـەکە هەڵبژێرە.
8. هەردوو پەیجی P و N هەڵبژێرە و پاشەکەوتی بکە.
9. لە لیستی Gituas دا، ٥ چرکە بوەستە تا دێڕی "From the business portfolio: ..." لەژێر پەیجی P ببینرێت.
10. نیشانەی پەیجی N لاببە، پەیجی P نیشانە بکە، دەست بنێ بە "Connect the selected pages".
11. ئەگەر لاپەڕەی setup هات، بڕۆ بۆ `gituas.com/app/settings` و نیشانی بدە کە پەیجی P پەیوەست بووە.
12. بڕۆ بۆ `gituas.com/app/publish`. وێنەیەک دابنێ و نووسینێکی کورت بنووسە. Facebook هەڵکراو بێت و "Now" هەڵبژێردرابێت.
13. دەست بنێ بە "Publish — Facebook" و چاوەڕێی "Published." بکە.
14. دەست بنێ بە "View" و پۆستەکە لەسەر فەیسبووک نیشان بدە، ٥ چرکە.
15. بگەڕێرەوە Settings، لای پەیجی P دەست بنێ بە "Disconnect" و پشتڕاستی بکەرەوە.

ئەگەر لە هەنگاوی ٦ باسی business نەکرا، یان لە هەنگاوی ٩ دێڕی portfolio دەرنەکەوت، **بوەستە** و بەشی D بپشکنە.

---

## D. Meta dashboard checklist (a person does this, before recording)

Menu names in Meta's dashboard are **(guess)**.

- [ ] developers.facebook.com > the Gituas app > Facebook Login for Business > Configurations > **Create configuration**. Name, for example: `Gituas Pages + Insights + Business`.
- [ ] Token type: **User access token**, not system user. The code reads `/me/accounts` and `/me/businesses` with the person's token.
- [ ] Permissions: the same as "Gituas Pages + Insights", plus `business_management`. Open that configuration and compare. From the code it should be: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`, `pages_manage_metadata`, `pages_messaging`, `read_insights`, `business_management`.
- [ ] Assets: Pages (and the business, if the form asks) **(guess)**.
- [ ] **Do not edit the two existing configurations.** Real customers use them. Adding the permission there shows them "Feature unavailable".
- [ ] Copy the new **Configuration ID**.
- [ ] In the server settings set `FACEBOOK_LOGIN_CONFIG_ID_BUSINESS` to that ID.
- [ ] Make a review account for Meta: sign up at https://gituas.com/signup with an email you control. Type its email and password only into the form's test login fields **(guess: field name)**, never into this file.
- [ ] Set `BUSINESS_REVIEW_TENANTS` to the workspace ids of the recording workspace and of the review account's workspace (comma separated). A test code does not open this configuration.
- [ ] Leave `BUSINESS_FOR_ALL` empty until Meta approves. After approval set it to `1`.
- [ ] App roles: the recording Facebook account is admin, developer or tester.
- [ ] App Review > Permissions and features: request **Advanced Access** for `business_management` **(guess: menu name)**. Meta usually wants a successful API call with the permission first; the recording makes one, and the dashboard can take up to a day to show it **(guess)**.
- [ ] Before submitting, sign in with the review account yourself and check that no Page is connected to it.
