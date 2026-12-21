# Duet approvals

Duet approvals gives you a chance to check **which agent will receive a prompt and exactly what it will receive** before you send it from Paseo.

Imagine asking Claude Duet by voice to “have the release agent draft a changelog.” You have two release threads, one for the website and one for the mobile app. A plausible prompt in the wrong thread could send an agent to work in the wrong repository. Copying the prompt between apps by hand gives you control, but you have to find the right conversation and reconstruct the request.

With this plugin, a connector can leave a proposal in your Paseo inbox. You can check the workspace and agent IDs, read the full prompt, and decide whether to queue it. If the target or wording is wrong, decline it and ask for a corrected proposal.

![Duet approvals showing a sample changelog request and the final send and decline actions](assets/approvals.png)

## What you need

- A running Paseo host and connected app on **0.22.1 or later**, with permission to manage the host. The steps below use a Linux host.
- For the demo, Node.js on the host. You can try it without a provider account.
- For ongoing use, the separate Duet connector or another [compatible producer](docs/integration.md) running as the same OS user as the daemon. This repository ships the review plugin. Installing it alone leaves the inbox empty.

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

Run the whole block in a shell on the daemon host. It writes a single proposal with fictional IDs that expires in ten minutes. Keep the terminal open for the result check.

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

In **Duet approvals**, choose **Refresh**. Find **Release notes demo** in `docs-site`. Select **Review** to reveal the confirmation button. Choose **Decline**. The request should disappear and a decline should appear under **Recent audit events**. No agent receives a prompt.

In the same terminal, check the result.

```sh
cat "$result"
```

Look for `"status":"declined"`. The demo leaves this result and an audit entry on disk. See [data and cleanup](docs/operations.md#data-and-cleanup).

## Send your first real request

Ask your configured producer to propose a read-only task for a known agent. For example, “Propose a message to the website release agent asking it to summarize the last commit without editing files.”

Refresh the inbox. Check the host, workspace ID, agent ID, provider, text and expiry. Choose **Review → Approve and send** only if they match your intent. Open the agent thread to verify delivery. A busy agent can queue the prompt. **Submitted** means Paseo accepted the request. The agent may still be working.

## Documentation

- [Using and maintaining the plugin](docs/operations.md) covers permissions, workflows, creating agents, troubleshooting, updates and removal.
- [Connector integration](docs/integration.md) defines the request format, file lifecycle, results and retry rules.
- [Roadmap](ROADMAP.md) explains priorities, proposed milestones and how to measure progress.
- [Plugin listing](OVERVIEW.md) summarizes what the plugin accesses and sends.
