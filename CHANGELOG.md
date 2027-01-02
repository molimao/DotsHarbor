# Changelog

## 0.3.4 (synthetic preview)
- Prioritize eligible queue heads across conversations and recover expired local leases without letting blocked work starve another task.
- Preserve draft, request key and request body when a receipt is missing or mismatched; recover only from an exact saved history match, without automatic message replay.
- Strengthen transactional checks for attachment/message writes, lease ownership and terminal replies; avoid redundant transcript rendering and sidebar queries.
- Extend synthetic queue, expiry, reconnect and receipt regressions. Real account access, native dispatch, native approvals, streaming and actual schedule changes remain disabled.
## 0.3.3 (synthetic preview)
- Bilingual explicit assistant reply choices, one-click normal message submission and read-only historical options.
- Preserve unrelated drafts, quotes and attachments; retry a lost receipt using the same idempotency key.
- Fictional choice examples in the local demo; no native approvals, real account connectivity, or external dispatch.
- Clarified bilingual setup, release pin and contribution guidance.

## 0.3.2 (synthetic preview)
- Chinese and English UI controls, accessibility labels, and status text; language choice persists on the browser. User and synthetic message contents remain unchanged.
- Bilingual setup and integration guidance, including a copy-to-Dot setup prompt and actual Chromium screenshots of clearly fictional demo data.
- Existing mock queue, schedule, attachment and account-isolation boundaries remain unchanged.

## 0.3.1 (synthetic preview)
- Clearly label simulated scheduling controls, pending and completed mock requests; never navigate to a real native task from demo mode.
- Add a local HTTP acceptance case demonstrating that simulated scheduling leaves the sample schedule unchanged.

## 0.3.0 (synthetic preview)
- Accessible, visually distinct browser-local pinning and robust saved-pin parsing.
- Partial refresh preserves last-known sources and refreshes the active message history without losing a draft.
- Separate local mock adapter for admission and exact terminal reconciliation; local-only simulated handoff; no external native dispatch or attachment transfer.
- Loopback origin and Host guards; neutral example project taxonomy; real HTTP end-to-end acceptance and mock-queue tests.
- Preserves previous chat isolation, archive/remove/restore, usage and read-receipt features.
