# Duet approvals

## Why did we make this?

Paseo voice control works well when you know which file needs attention. You can say, “Open the mobile app’s sign-in screen and fix the error message.” But when several agents are working on different files across projects, the harder question is **which work needs you next?**

> “Duet, look across all my projects. What changed since my last briefing? Which agents are waiting on me, and what should I tackle first?”

Imagine the mobile agent is still editing the sign-in screen, the API agent needs a decision about expired sessions, and a website pull request has a failing check. You could open each thread, check GitHub and piece together the order of work yourself. Duet can bring those signals together and flag the pending API decision. If you know the mobile fix depends on that answer, you can unblock both agents with one decision.

### What does Duet add to voice control?

Paseo already lets you talk to and direct agents. The separate Duet connector adds a way to follow work across sessions and projects without having to remember which file or thread to open.

| Ask Duet                             | What the connector brings together                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| “What changed while I was away?”     | Changes in agent activity since the previous briefing, including work that now needs a decision.                                   |
| “What’s blocked across my projects?” | Agent status alongside available Workboard stages, Progress counts and Playbooks status.                                           |
| “What should I do first today?”      | Up to three ranked actions informed by your priorities and, when the optional monitor is configured, repository and pull request health. |

The briefing uses activity and project status. It doesn’t read every file or establish that two edits are compatible. You can ask the relevant agent to check a specific dependency.

### Where Duet approvals fits

Suppose you decide to check the API behavior before changing the mobile app. Ask Duet, “Propose a message to the API agent asking it to confirm what happens when a session expires. Don’t change any files.”

**This plugin is where you review that proposal.** In Paseo, check the workspace, agent, provider and exact wording. Approve it to queue the prompt, or decline it and ask Duet to revise it. The connector provides the briefing and proposes the next step. You decide what reaches the agent.

![Duet approvals showing a sample changelog request and the final send and decline actions](assets/approvals.png)

## What you need

- A running Paseo host and connected app on **0.22.1 or later**, with permission to manage the host. The steps below use a Linux host.
- For the demo, Node.js on the host. You can try it without a provider account.
- For ongoing use, the [Duet connector](connector/README.md) or another [compatible producer](docs/integration.md) running as the same OS user as the daemon. Installing the plugin does not set up either one, so the inbox stays empty until you do.

The plugin only handles proposals sent through this inbox. It cannot intercept direct messages to agents or require approval for every tool an agent uses.

## Install

Paseo plugins run unsandboxed. Review the code and trust the source before installing. Server code runs with the daemon account's access. Client code runs inside Paseo.

1. Select the host that runs your agents. Open **Settings → Plugins** and turn on **Enable plugins**.
2. Run the following on that host as the daemon user. If you already have the directory version, [check the existing installation](docs/operations.md) first.

   ```sh
   paseo plugin add git:bearyjd/duet-approvals
   paseo plugin ls duet-review
   ```

3. Check for **running**. When Paseo asks to allow **Duet approvals** in the app, verify the host and plugin ID `duet-review`, then choose **Allow**.
4. Open a workspace on that host. Search the **Command Center** for **Duet approvals** and open it.

## Quick start — decline a sample request

Open **Duet approvals**. With nothing pending, choose **Show sample**, then **Review** to see the confirmation button, and **Decline**. The sample exists only on that screen. It writes no file, records no audit event and cannot reach an agent.

### Test the real inbox

The screen sample does not exercise the inbox folder. To do that, write a proposal to it yourself. Run the whole block in a shell on the daemon host. It writes a single proposal with fictional IDs that expires in ten minutes. Keep the terminal open for the result check.

```sh
result=$(node <<'NODE'
const fs = require("node:fs")
const { randomUUID } = require("node:crypto")
const dir = require("node:path").join(require("node:os").homedir(), ".config", "paseo-duet", "review")
fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
const request = {
  id: randomUUID(),
  operation: "send",
  agentId: randomUUID(),
  workspaceId: "docs-site",
  provider: "codex",
  name: "Release notes demo",
  prompt: "Draft a short changelog for review.",
  expires: Date.now() + 600_000
}
const base = dir + "/" + request.id
fs.writeFileSync(base + ".tmp", JSON.stringify(request), { flag: "wx", mode: 0o600 })
fs.renameSync(base + ".tmp", base + ".pending")
console.log(base + ".result")
NODE
)
printf 'Result file: %s\n' "$result"
```

In **Duet approvals**, choose **Refresh**. Find the request for workspace `docs-site`. It says that Paseo cannot find the agent, because the IDs are fictional, so it offers no send button. Choose **Decline**. The request should disappear and **Release notes demo** should appear as declined under **Recent decisions**. No agent receives a prompt.

In the same terminal, check the result.

```sh
cat "$result"
```

Look for `"status":"declined"`. The demo leaves this result and an audit entry on disk. See [data and cleanup](docs/operations.md#data-and-cleanup).

## Send your first real request

Ask your configured producer to propose a read-only task for a known agent. For example, “Propose a message to the website release agent asking it to summarize the last commit without editing files.”

Refresh the inbox. The screen shows the agent, workspace, model and permission mode that Paseo reports, and warns when the request uses a different agent name. Check them with the text and expiry. Choose **Review → Approve and send** only if they match your intent. If the target changes before you approve, nothing is sent and you review it again. Use **Open conversation** under **Recent decisions** to verify delivery. A busy agent can queue the prompt. **Submitted** means Paseo accepted the request. The agent may still be working.

## Documentation

- [Duet connector](connector/README.md) sets up the MCP server that gives Claude briefings and sends proposals here.
- [Using and maintaining the plugin](docs/operations.md) covers permissions, workflows, creating agents, troubleshooting, updates and removal.
- [Connector integration](docs/integration.md) defines the request format, file lifecycle, results and retry rules.
- [Briefing comparison](docs/briefing-comparison.md) shows what Duet adds to Paseo's own MCP server.
- [Roadmap](ROADMAP.md) explains priorities, proposed milestones and how to measure progress.
- [Plugin listing](OVERVIEW.md) summarizes what the plugin accesses and sends.

## License

[Apache-2.0](LICENSE)
