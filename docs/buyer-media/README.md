# Shared posts and pictures: notes for the maintainer

Specification: BRIEF.md. Code: `src/lib/shop/buyer-media.ts`.

Switch: `BUYER_MEDIA` unset or `0` = off, `1` = every shop, otherwise a comma list of tenant ids (try one shop first).

Stored: JSON in `ConversationMessage.transcript`: kind, state, and for the shop's own post its caption and date; for a
picture its sort and a short line about the item (none for a payment slip, document or private picture). The post's
product goes into `boundProductId`. Never an address of Meta's files, the picture, or another account's caption.

Limits: 15 s to read; 10 pictures a buyer and 200 a shop per shop day; a picture up to 8 MB; pictures only where a smart
reply could answer. Only pictures that went to the model (`"read":true`) count toward the shop's 200.

One answer for one thought: the newest message answers. It takes the earlier ones first (`with_next`) and waits for their
reading afterwards, so an earlier run finds its message taken. A burst waits 5 s (post or read picture without words) or 4 s
(short text); no waiting past 22 s after the message arrived. What nobody can ask about (payment slip, unread picture,
video, voice note without words) never waits for a newer message: it settles itself, so the owner always sees it. A voice
note without words is never taken by a newer message either: its own run answers it once it is written down. Whatever
came along and was not answered puts `needs_you` on the answer (`owed` in `planDm`).

Checked with the real model on 2026-12-26 with made-up pictures (shoe, slip, identity card, orders written on a picture).

Shape log (always on, switch or not): search the server log for `[shop] attachment`. One line per message with a
non-voice attachment: `[shop] attachment <platform> <type>(<payload key names>)`. Names only, never values or ids.
A new type or key there means Meta changed a payload: check `attachmentMedia` in `webhook-parse.ts`.
