# OpenRouter: env and Railway checklist (owner)

Optional. Without `OPENROUTER_API_KEY` the feature is off and every chat uses the default provider chain, exactly as before.

## Variables (set on the Railway web service only)

| Name | Required | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | no | Key from openrouter.ai. Never commit it, never paste it in chat. Missing = feature off. |
| `OPENROUTER_ENABLED` | no | `0` switches the feature off while keeping the key. |
| `OPENROUTER_REFERER` | no | Optional HTTP-Referer header. Defaults to https://gituas.com. |
| `OPENROUTER_DEFAULT_MODEL` | no | Slug (vendor/model) a chat starts with when the user picks an OpenRouter model without naming one. |

The margin is not an env variable. It is fixed at 30 % (`TOPUP_MARGIN` in `src/lib/billing/prices.ts`).

## Checklist

1. Create the key on openrouter.ai and add a small credit balance there.
2. In Railway, open the web service (not the worker or the database) and add `OPENROUTER_API_KEY`.
3. Optionally add `OPENROUTER_DEFAULT_MODEL`.
4. Redeploy with `railway up` (the owner runs it).
5. Check: the chat model picker shows OpenRouter models for a workspace with a paid AI plan or credit. A workspace without either sees only the default model.
6. To switch off without removing the key, set `OPENROUTER_ENABLED=0`.
