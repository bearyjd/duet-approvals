# Using and maintaining Duet approvals

Start with [installation and the sample request](../README.md#install). The Git repository is named `duet-approvals`. Paseo uses the plugin ID `duet-review` for every management command.

## Check the installation

Run these commands on the same host and under the same account as the daemon.

```sh
paseo --version
paseo plugin ls duet-review
paseo plugin logs duet-review
```

Check the source, enabled state, status and error column. If an existing directory installation is running, you can keep using it. To switch to Git, record the directory path for rollback, finish any reviews in progress, remove the plugin configuration using the command below, then follow [Install](../README.md#install). Keep the original directory until you verify the replacement.

If you prefer the app, enter `git:bearyjd/duet-approvals` in **Settings → Plugins → Plugin source** and select **Install plugin**. Use one installation method per host. Each connected app may ask you to allow the client code separately.

## Decide what to send

On the intended host, open a workspace and choose **Command Center → Duet approvals → Refresh**. The list loads when opened, on manual refresh and after a decision. New proposals can arrive while the screen is open.

| Request                          | What approval does                                                    | What to check                                                                                                           |
| -------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Send to existing agent           | Queues the text if the agent is busy                                  | Match the workspace and agent IDs to the intended thread. Names can be reused.                                          |
| Send all steps to existing agent | Sends the whole workflow as one prompt                                | Read every step. There is no pause for approval between steps.                                                          |
| Create agent in pinned workspace | Creates a Claude Sonnet agent with the prompt and default permissions | Confirm Claude is configured and the workspace is pinned, in the foreground, has a directory and is not being archived. |

**Review** reveals the final button. **Approve and send** or **Create and send** authorizes dispatch. **Decline** discards the request. To change the text or target, decline and request a new proposal. You cannot edit the proposal in the inbox or undo a send from this screen.

Treat the name and prompt as untrusted input. The plugin checks IDs and provider details against Paseo before dispatch. The display name comes from the producer. An existing agent keeps its permissions, so approving one prompt may let it edit files or run tools. Prompts and resulting tool output may reach the agent's provider.

## Troubleshooting

| Symptom                      | Next step                                                                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin ID already configured | Inspect the source with `paseo plugin ls duet-review` before switching installations.                                                                                                                                       |
| Command missing              | Check **Enable plugins**, the host, the running status and the app's client approval. Open a workspace on that host.                                                                                                        |
| No pending requests          | Select **Refresh**. The screen shows the host, inbox folder and number of expired proposals left in it. Try the [real inbox demo](../README.md#test-the-real-inbox). If it appears, check the producer's OS user, home directory, file name, expiry and clock.                                                                                                 |
| Cannot load requests         | Check daemon management rights, plugin logs and directory access. A malformed pending file or audit line can prevent the entire list from loading. Stop the faulty producer and isolate the invalid file before refreshing. |
| Stale                        | The request may have changed, expired or failed validation. Check the target still exists, is open and matches the workspace and provider. Request a fresh proposal after fixing the cause.                                 |
| Decision unavailable         | Another reviewer may have claimed it or the connection may have failed. Refresh, check the result and inspect the target thread.                                                                                            |
| Uncertain delivery           | Check the target thread or newly created agent before doing anything else. A send can succeed even when its acknowledgement is lost. Never resend automatically.                                                            |
| Submitted but no reply       | Inspect the agent queue, active turn and provider state. A submitted prompt can still fail during execution.                                                                                                                |

## Data and cleanup

The plugin creates `~/.config/paseo-duet/review` under the daemon user's home. Two daemons using that home share the same inbox. Keep the directory private and separate accounts if you need isolation.

Pending and claimed files contain the full prompt in plain text. A normal decision removes the claimed file and writes a result with a 24-hour expiry. Expired proposals disappear from the list without being deleted. The producer handles cleanup. For the standalone demo, you can remove its individual result after inspecting it. Never replay a leftover claim before checking delivery.

The screen shows up to 12 recent non-HTTP events from the current UTC day's audit file. The plugin's decision entries contain a timestamp, request ID and outcome. The local account can edit these files. The plugin also records the latest turn time and outcome for **all agents with UUIDs on the host**, even outside Duet. A completed turn alone cannot establish that the work succeeded.

## Update, pause or remove

For a Git installation, check for updates first. Review the source changes before accepting the interactive update.

```sh
paseo plugin update duet-review --check
paseo plugin update duet-review
paseo plugin ls duet-review
```

To pause reviews, run `paseo plugin disable duet-review`. Resume with `paseo plugin enable duet-review`. A separate producer can keep writing requests while the plugin is disabled.

To uninstall, stop the producer if you no longer need it and resolve outstanding requests. Then remove the configuration.

```sh
paseo plugin remove duet-review
```

Review stored data separately. Removing plugin configuration leaves the shared review directory under the host account's control.
