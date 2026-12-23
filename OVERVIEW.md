## Why did we make this?

Paseo voice control makes it easy to ask an agent to work on a particular file. When several agents are editing files across projects, you may need to ask a broader question first.

> “Duet, what changed across my projects since my last briefing, and which decision needs me first?”

The separate Duet connector can compare activity across workspaces and rank next steps. For example, a briefing might flag a pending API decision while you’re tracking work on mobile sign-in. Ask Duet to propose a question for the API agent.

Duet approvals lets you review that proposal in Paseo. Open **Command Center → Duet approvals** to check the host, workspace, agent, provider, exact prompt and expiration time. Choose **Review** to see the final send button or **Decline** to discard the request.

An approved request can queue one prompt for an existing agent or start a Claude Sonnet agent in a pinned foreground workspace. A workflow approval covers one prompt. If delivery is uncertain, check the target conversation before requesting another send.

## Setup

Use Paseo 0.22.1 or later. Run the Duet connector from the repository's `connector` folder, or a compatible request producer, under the daemon's OS account. The inbox stays empty until a producer writes requests. The empty screen names the host and inbox folder, and offers a screen-only sample that sends and records nothing. The README includes a local example that writes a real proposal. Creating agents requires a configured Claude provider.

## Data and permissions

The plugin reads requests and records decisions in `~/.config/paseo-duet/review`. It also records the latest turn outcome and time for each agent with a UUID on the host, including agents outside Duet. The screen shows recent audit events from the current UTC day.

Only trust producers and clients you authorize to participate in reviews. Approved prompts go to the target agent's provider. The agent uses its configured permissions and may send workspace content and tool results to that provider.
