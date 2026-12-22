# Duet approvals roadmap

## Why did we make this?

Paseo voice control is a good fit for “Fix the error message in the sign-in screen.” When several projects are active, we also want to ask, “What changed across all my projects, what’s waiting on me, and where should I focus next?”

The separate Duet connector brings together activity across workspaces and recommends next steps. This roadmap covers how the approvals plugin helps you act on that advice.

Imagine a briefing identifies an API decision that could hold up the mobile app. Can you review Duet’s proposed question, spot if it targets the mobile agent by mistake, request a correction and confirm the API agent received it? The priorities below follow that sequence.

## Available today

- Install from Git and review proposals on a connected Paseo host.
- Inspect the target, prompt and expiry. Decline, queue one prompt, or create a Claude Sonnet agent in a pinned foreground workspace.
- Check recent audit events and read decision results from a local producer.
- See the selected host, inbox folder and expired proposal count when the inbox is empty.
- Try the review buttons with a screen-only sample, or the inbox with [a sample request](README.md#test-the-real-inbox), without a connector account.

The [registry submission](https://github.com/getpaseo/plugins/pull/6619) tracks catalog review separately. The milestones below are proposals in priority order. They have no committed release dates.

## 1. Make the first review easy to reach

The empty screen now explains the separate producer and offers a sample. It cannot tell a quiet producer from one that was never set up once old files are cleaned up.

- Confirm the [connector setup guide](connector/README.md) works on a machine that has never run it.

**Done when** a new user can install, decline a sample and identify the missing step for real proposals without reading source code.

## 2. Make wrong destinations easier to spot

Two agents can share a name. Long IDs are hard to compare on a phone.

- Show the workspace and agent names resolved from Paseo alongside their IDs. Flag differences from the producer's label.
- Explain why a request became stale and show when a new review is needed.
- Test long prompts, similar names, small screens and larger text settings.

**Done when** reviewers can distinguish two identically named agents in different workspaces and a changed target requires a fresh decision.

## 3. Make delivery easier to verify

After a dropped connection, a second send could duplicate work.

- Link submitted requests to the target conversation where Paseo supports it.
- Distinguish a queued prompt, an unresolved delivery and a completed agent turn. Only associate a turn with a request when there is reliable evidence.
- Add automated checks for concurrent reviewers, expired requests, changed files and interrupted dispatch.

**Done when** a two-client test produces one dispatch for one pending request and a simulated lost acknowledgement leads to a verification step without an automatic resend.

## 4. Keep the inbox usable over time

- Isolate malformed proposals so healthy requests remain reviewable.
- Show which component owns cleanup and offer a preview before removing expired data.
- Evaluate whether turn tracking can be limited to relevant agents without breaking connector handoffs.

**Done when** one malformed file cannot block the rest of the inbox and cleanup preserves pending reviews and unresolved claims.

## Scope and feedback

Voice capture, project briefings and planning belong to producers. This plugin focuses on reviewing one proposed handoff at a time. Automatic approvals and a general permission system for every agent action are outside this roadmap.

[Open an issue](https://github.com/bearyjd/duet-approvals/issues/new) with your Paseo version, platform, operation, expected behavior and observed status. Use fictional prompts and redact host details and identifiers.
