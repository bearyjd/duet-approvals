# Duet approvals roadmap

## Why did we make this?

Paseo voice control is a good fit for “Fix the error message in the sign-in screen.” When several projects are active, we also want to ask, “What changed across all my projects, what’s waiting on me, and where should I focus next?”

The Duet connector brings together activity across workspaces and recommends next steps. The approvals plugin helps you act on that advice. This roadmap covers both.

Imagine a briefing identifies an API decision that could hold up the mobile app. Can you review Duet’s proposed question, spot if it targets the mobile agent by mistake, request a correction and confirm the API agent received it?

## What changed in December 2026

Paseo 0.22.0 added [its own MCP server](https://paseo.sh/docs/mcp). Claude can now read workspaces and agents across projects without the Duet connector, through a tunnel Paseo sets up. [Follow-up](https://paseo.sh/plugins/tomgrin10/follow-up) ranks what needs you, and [Coordinator Board](https://paseo.sh/plugins/devbrother2024/coordinator-board) records the replies you send. Both list mobile support.

We should not rebuild those. Duet's clearest difference is that Claude can prepare a specific message for a named agent, and the proposal is not sent until a person approves that exact text and destination. The optional coordinator is the one exception: it can receive direct sends. Paseo's MCP documentation describes approving an app's access, not each prompt it sends.

We think the briefing is also better than a ranked list or a saved prompt. That is not proven, so milestone 2 tests it.

## Available today

- Install from the [Paseo catalog](https://paseo.sh/plugins/bearyjd/duet-review) or Git and review proposals on a connected host.
- Inspect the target, prompt and expiry. Decline, queue one prompt, or create a Claude Sonnet agent in a pinned foreground workspace.
- Check recent audit events and read decision results from a local producer.
- Try the review buttons with a screen-only sample, or the inbox with [a sample request](README.md#test-the-real-inbox).
- Run the [Duet connector](connector/README.md) for briefings and proposals from Claude.

The milestones below are proposals in priority order, with no committed release dates.

## 1. Make every approval trustworthy

**Built on December 24, 2026** in [#8](https://github.com/bearyjd/duet-approvals/pull/8). It has been tested on a real daemon and in the web interface with a stand-in agent, but not in the native apps or with a real provider.

Two agents can share a name, and a second send after a dropped connection could duplicate work.

- Show the workspace, agent and model resolved from Paseo beside the proposal's own labels. Flag differences.
- Explain why a request became stale. Require a new review when the target changes.
- Distinguish queued, declined, stale and uncertain. Link to the target conversation where Paseo supports it, and never resend automatically.
- Keep healthy requests reviewable when one proposal file is malformed.
- Test concurrent reviewers, expired requests, changed files and interrupted sends.

**Done when** a reviewer can tell two identically named agents apart, two reviewers produce one send, a lost acknowledgement leads to a check instead of a resend, and one bad file cannot block the inbox.

## 2. Decide what the connector should be

**Measured on December 24, 2026. Three days of use still to go.** Every decision Duet offered that day came from data Paseo's read-only MCP does not provide. We recommend reducing the connector to briefings and proposals beside Paseo's MCP, which `besidePaseoMcp` now does. The [comparison](docs/briefing-comparison.md) has the results, the limits and a short trial that settles whether the briefing stays.

The connector is a separate service with its own key and tunnel, and it reads private Paseo files that any update can change.

- Compare three options on the same real work: Duet's briefing, Paseo's read-only MCP with a saved prompt, and Follow-up. Record the time to a useful decision, how often the recommendation was right, and which one people return to.
- List what the briefing needs that Paseo's MCP does not provide.
- Prototype proposals beside Paseo's read-only access, so that Claude never holds permission to send.

**Done when** we choose one: keep the connector, reduce it to proposals and the missing signals, or retire the briefing and keep the approval step.

**Stop investing in the briefing if** the alternatives lead to equally good decisions as quickly, or people rarely ask for a second one.

## 3. Prove review works on a phone

The catalog lists Duet for desktop and web only.

- Test the Paseo apps for iOS and Android and the mobile web app. List only what works.
- Check long prompts, similar names, small screens and larger text settings.
- Open the pending request directly, if Paseo supports such a link.

**Done when** a reviewer can check the exact destination and prompt, then decide, on each platform we list.

## 4. Make setup easy to finish

Setup should follow the design chosen in milestone 2.

- Show whether a producer is connected. A quiet inbox and a missing producer look the same today.
- Test the full path on a new machine: catalog install, HTTPS address, adding the connector in Claude, one proposal and one approval.

**Done when** a new user completes a real approval using only the guide.

## Later, if people ask

- Send a proposal back with a correction, linked to its replacement.
- Try the briefing through Paseo or Claude voice. We have found little direct evidence of demand for spoken briefings.
- Show who owns cleanup and preview what it removes.

## Not planned

- Another ranked inbox, a mobile app or a speech system.
- Automatic approvals or a general permission system for every agent action.
- More monitor alerts or wider direct sending. Milestone 2 also decides whether the existing ones stay.

## Feedback

[Open an issue](https://github.com/bearyjd/duet-approvals/issues/new) with your Paseo version, platform, operation, expected behavior and observed status. Use fictional prompts and redact host details and identifiers.
