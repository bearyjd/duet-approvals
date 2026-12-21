# Duet approvals

Review prompts from Duet before they reach a Paseo agent. Open **Duet approvals** in the Command Center to see the host, workspace, agent, provider, exact prompt and expiration time. Choose **Review** to confirm a send or **Decline** to dismiss it.

An approved request can queue one prompt for an existing agent or start a Claude Sonnet agent in a pinned foreground workspace. A workflow approval covers one prompt. If delivery is uncertain, check the target conversation before requesting another send.

## Setup

Use Paseo 0.22.1 or later. Run the separate Duet connector or a compatible request producer under the daemon's OS account. The inbox stays empty until a producer writes requests. The README includes a local example. Creating agents requires a configured Claude provider.

## Data and permissions

The plugin reads requests and records decisions in `~/.config/paseo-duet/review`. It also records the latest turn outcome and time for each agent with a UUID on the host, including agents outside Duet. The screen shows recent audit events from the current UTC day.

Only trust producers and clients you authorize to participate in reviews. Approved prompts go to the target agent's provider. The agent uses its configured permissions and may send workspace content and tool results to that provider.

## Install from Git

```sh
paseo plugin add git:bearyjd/duet-approvals
```

Enable plugins on the host and approve the client plugin when prompted. The plugin ID is `duet-review`. If you already use the directory version, keep only one installation for this ID.

![Reviewing a sample request in Paseo](assets/approvals.png)

## Try the inbox

Run this with Node.js on the daemon host. The example uses fictional IDs. Open Duet approvals and choose **Decline** to test the decision path.

```js
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const dir = require("node:path").join(require("node:os").homedir(), ".config", "paseo-duet", "review");
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const request = {
  id: randomUUID(),
  operation: "send",
  agentId: randomUUID(),
  workspaceId: "docs-site",
  provider: "codex",
  name: "Release notes",
  prompt: "Draft a short changelog for review.",
  expires: Date.now() + 600_000
};
const base = dir + "/" + request.id;
fs.writeFileSync(base + ".tmp", JSON.stringify(request), { flag: "wx", mode: 0o600 });
fs.renameSync(base + ".tmp", base + ".pending");
console.log(base + ".result");
```

For real sends, use the existing agent's ID, workspace ID and provider. Use a fresh request UUID for every proposal. See [the request schema](shared/contracts.ts) for all fields. Slash commands are rejected. Each approval checks the original file contents, expiration and target before dispatch.

The producer owns cleanup of expired requests and results. Read the printed result file for the status and expiry in Unix milliseconds. A submitted request has been dispatched and may still be queued. An uncertain outcome requires manual verification.

## Development

Run `npm ci --ignore-scripts` and `npm run typecheck`. Paseo provides the runtime libraries.
