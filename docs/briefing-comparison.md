# What should the connector be?

Milestone 2 of the [roadmap](../ROADMAP.md) asks whether Duet's connector is still worth running now that Paseo has [its own MCP server](https://paseo.sh/docs/mcp). This page records what we measured on December 24, 2026 with Paseo 0.22.1, what we recommend and what is still open.

## Recommendation

**Reduce the connector to briefings and proposals, and use Paseo's read-only MCP access for lookups.** Set `besidePaseoMcp` to `true` to try it. The default has not changed.

## What each one can see

We called every relevant read-only tool on a real daemon in a container.

| Signal | Paseo read-only MCP | Duet connector |
| --- | --- | --- |
| Agents, status, pending permissions | Yes | Yes |
| Other connected hosts | Yes | No |
| Why an agent wants attention, such as finished | Yes | Last turn outcome only |
| Conversation text and terminal output | Yes | No, on purpose. Only counts of tool use |
| Pinned workspaces | No | Yes |
| Failing checks and requested changes on pull requests | No | Yes, with the monitor on |
| Progress, Workboard and Playbooks state | No | Yes |
| Your recorded priorities | No | Yes |
| What changed since the last briefing | No | Yes |
| Proposing work for approval | No | Yes |

Paseo's read-only access has no tool that sends, creates or approves anything. It does let Claude read conversations and terminals. Turn it on only if you accept that.

## One day on real work

One maintainer's host had 30 workspaces, 13 pinned projects and 34 agents: one running, one idle and 32 closed. No agent was waiting for a permission.

| | Result |
| --- | --- |
| Duet's decisions | 4 |
| Based on data that Paseo's read-only MCP does not provide | 4 of 4 |
| Failing pull requests confirmed on GitHub | 3 of 3 |
| Top decision | A Progress blocker with no updates for more than three days, with no mention of its age |

The missing signals carried all of the value that day. The top pick was the weakest one. A blocker untouched for a day now ranks below failing checks, and Duet says how old it is.

One day on one host is a small sample. A quiet day also hides the case where Paseo's own data is most useful, which is agents waiting for a person.

## Proposals beside read-only access

We ran both servers on one daemon, with a read-only Paseo token and `besidePaseoMcp` on. They shared no tool names. An agent ID from Paseo worked in Duet's `propose_task`. Nothing was sent before a person's decision, and approval sent the text once. Claude never held permission to send.

## Not measured

- **Time to a useful decision, and which one people return to.** Only people using them can answer this.
- **Follow-up.** It was not installed. Its [listing](https://paseo.sh/plugins/tomgrin10/follow-up) describes an AI-ranked list with pull request checks, so it overlaps most with the briefing. The listing mentions no way for Claude to read that list.
- **Claude's own answers.** We compared the data each server returns, not finished briefings.
- **A GitHub connector in Claude.** Together with Paseo's MCP it could supply the pull request checks.

## Finish the comparison

Use all three on the same mornings for three working days. Change the order each day, because the first answer makes the next one easier to judge.

1. **Duet:** "Brief me."
2. **Paseo's MCP server, read-only,** with the saved prompt below.
3. **Follow-up:** open its list.

> Using only Paseo's read-only tools, tell me which decision needs me first. Check pending permissions, then agents that want attention, then running agents. In at most four sentences, name the project, what happened, how recent the evidence is and one next step. Say what you could not check. Do not treat idle or finished as success.

| Day | Tool | Minutes to a useful decision | Was the first pick right? | Missed something? | Asked again later? |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | |

Keep your notes private, since project names can be sensitive.

**Keep the briefing** if it gives the right first pick more often, or as often and faster. **Retire it** if another option does as well and you rarely ask Duet a second time. Proposals and approvals stay in both cases.
