# Duet connector

An MCP server that lets Claude ask what your Paseo agents are doing and propose work for them. Proposals go to the [Duet approvals plugin](../README.md), where a person approves or declines them.

It runs next to the Paseo daemon, listens on `127.0.0.1` only and needs a bearer key for every request. Reaching it from Claude takes an HTTPS proxy or tunnel that you set up.

**Tested on Linux with Paseo CLI 0.22.1.** It reads some Paseo and plugin files that are not public interfaces. See [what it reads](#what-it-reads-and-sends).

## Requirements

- Linux, Node.js 22 or later, and the `paseo` CLI on `PATH`, run as the same user as the daemon.
- The Duet approvals plugin, installed on that daemon, if you want proposals.
- For the monitor, `git` and an authenticated `gh` CLI.

## Build and start

From this folder:

```sh
npm ci
npm run build
node dist/connector.cjs init
node dist/connector.cjs
```

`init` creates `~/.config/paseo-duet/config.json`, readable only by you. It refuses to overwrite an existing file. Keep the key out of URLs, logs, prompts and tickets. To revoke it, stop the connector, replace `key` with 32 new random bytes in lowercase hex, start it and update Claude.

| Setting                | Default             | Purpose                                                        |
| ---------------------- | ------------------- | -------------------------------------------------------------- |
| `key`                  | generated           | Bearer key.                                                    |
| `port`                 | `6789`              | Local port.                                                    |
| `publicHost`           | none                | Public hostname accepted in the `Host` header.                 |
| `cloudflareTunnel`     | `false`             | Require Cloudflare's forwarding headers and rate limit.        |
| `writableAgents`       | `[]`                | At most one coordinator agent ID. Empty means no direct sends. |
| `coordinatorDirectory` | `~/DuetCoordinator` | Absolute working directory of the coordinator agent.           |

The `DUET_PUBLIC_HOST` environment variable overrides `publicHost`.

## Connect Claude

Use a dedicated HTTPS hostname. Route only the exact path `/mcp` to `http://127.0.0.1:6789/mcp`, preserve the `Authorization` header, turn off body and authorization logging, and rate limit at the proxy. Either set the upstream `Host` to `127.0.0.1:6789` or set `publicHost` to the hostname. Requests with a browser `Origin` header are rejected. Never forward traffic to the daemon port.

A Caddy example with a placeholder domain:

```caddyfile
duet.example.org {
    handle /mcp {
        reverse_proxy 127.0.0.1:6789 {
            header_up Host 127.0.0.1:6789
        }
    }
    handle {
        respond 404
    }
}
```

In Claude, open **Customize → Connectors → Add → Custom → Web**. Enter the HTTPS URL ending in `/mcp`, choose API key with `Authorization: Bearer`, and enter the `key` value. See [Anthropic's guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). Then ask it to list your active Paseo workspaces.

### Cloudflare Tunnel

Set `cloudflareTunnel` to `true` for a loopback origin used only by cloudflared. Keep Cloudflare's visitor IP and protocol headers, route only the exact hostname and path, and override the origin `Host` with `127.0.0.1:6789`. The headers support filtering but cannot authenticate local callers, so the key stays mandatory. A local health check without them returns 403.

The connector then allows 10 failed logins per IP and 120 authenticated requests in total each minute. Counters reset on restart.

## Run as a service

The units in [`systemd/`](systemd) expect the built file at `~/.local/share/paseo-duet/connector.cjs` and Node at `/usr/bin/node`. Adjust them if yours differ.

```sh
mkdir -p ~/.local/share/paseo-duet ~/.config/systemd/user
install -m 600 dist/connector.cjs ~/.local/share/paseo-duet/connector.cjs
cp systemd/paseo-duet.service systemd/paseo-duet-monitor.service systemd/paseo-duet-monitor.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now paseo-duet.service
```

`paseo-duet-tailscale.service` is optional. It runs a separate userspace Tailscale node for the connector. Signing it in and publishing the port are up to you.

## Monitor

The monitor is optional. It adds repository health to briefings and sends phone alerts.

```sh
systemctl --user enable --now paseo-duet-monitor.timer
```

Every 15 minutes it scans pinned projects with Git and `gh`: up to 30 open pull requests per GitHub repository and the latest release. Data older than an hour is ignored. It alerts your active Paseo push subscriptions on changes, and at the first such scan after noon UTC, at most once per half hour. The first scan only sets a baseline. Disable the timer to stop it.

## What it reads and sends

**Claude receives** agent names, IDs, providers, status, timestamps and waiting counts, workspace and project names, progress counts and Workboard stages, pull request numbers and check results, your recorded priorities, and counts of recent tool use by category. It does not receive transcripts, tool arguments or output. Names can contain sensitive text.

**With a coordinator agent,** Claude also receives that agent's reply to its own request. A filter withholds replies that look like they contain secrets or paths. It cannot catch everything.

**The monitor sends** repository names to GitHub through `gh`, and an update count to Expo's push service with your device push tokens.

**On your machine** it reads these, and a Paseo or plugin update can change any of them:

- `paseo` CLI output, including the last 40 events of an agent.
- `~/.paseo/projects/workspaces.v2.json` for pins.
- `~/.paseo/push-tokens.json` for alerts.
- `~/.paseo/agents/` for the coordinator's saved settings.
- Data from the Workboard, Playbooks and Progress plugins, if installed. Missing or unsupported data is left out.

## Sending work

Anyone holding the key can read the above and queue proposals. Configure Claude to ask before using tools that write.

A proposal waits ten minutes for approval in **Duet approvals**. Claude cannot approve it. Approving queues the prompt with the target agent's existing permissions. See [connector integration](../docs/integration.md) for the file format.

Direct sends without review are off by default. To allow them to one coordinator:

1. Run a Claude agent in the coordinator directory in default mode, with the tool restrictions and deny rules you want.
2. Save its `id` and `config`, copied from its record under `~/.paseo/agents/`, to `~/.config/paseo-duet/coordinator.json` with mode `0600`.
3. Add its ID to `writableAgents` and restart the connector.

The connector compares that saved record before each send and blocks if it changed. It cannot detect a change made between the check and delivery. It allows one send every 15 seconds.

## Data and cleanup

The connector keeps its settings, priorities and monitor state in `~/.config/paseo-duet`. Proposals, results and daily audit files are in its `review` folder, which the plugin shares. The connector removes expired items every minute and audit files older than 14 days.

## Develop

```sh
npm ci
npm run typecheck
npm test
npm run build
```
