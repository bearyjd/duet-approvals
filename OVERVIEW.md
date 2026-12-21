Review prompts from Duet before they reach a Paseo agent. Open **Duet approvals** in the Command Center to see the host, workspace, agent, provider, exact prompt and expiration time. Choose **Review** to confirm a send or **Decline** to dismiss it.

An approved request can queue one prompt for an existing agent or start a Claude Sonnet agent in a pinned foreground workspace. A workflow approval covers one prompt. If delivery is uncertain, check the target conversation before requesting another send.

## Setup

Use Paseo 0.22.1 or later. Run the separate Duet connector or a compatible request producer under the daemon's OS account. The inbox stays empty until a producer writes requests. The README includes a local example. Creating agents requires a configured Claude provider.

## Data and permissions

The plugin reads requests and records decisions in `~/.config/paseo-duet/review`. It also records the latest turn outcome and time for each agent with a UUID on the host, including agents outside Duet. The screen shows recent audit events from the current UTC day.

Only trust producers and clients you authorize to participate in reviews. Approved prompts go to the target agent's provider. The agent uses its configured permissions and may send workspace content and tool results to that provider.
