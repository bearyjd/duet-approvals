# Connector integration

A producer turns a user request into a proposal. The plugin presents it to a reviewer and dispatches an approved prompt through Paseo. The producer reads the outcome. This works with a local script or a separate connector. The plugin supplies no voice service, remote endpoint or connector credentials.

For a working producer, start with the [README example](../README.md). Replace the fictional target only when you are ready to test a real send. Run the producer as the daemon user on the daemon host. A process that can write as this user is trusted with the inbox. The file protocol cannot isolate mutually untrusted producers.

## Write a proposal

Use `~/.config/paseo-duet/review` under the daemon user's home. Create the directory with mode `0700` if necessary. Generate a fresh lowercase UUID for each proposal, including revisions. Write complete UTF-8 JSON to a private temporary file with mode `0600` in that directory. Close it, then rename it to `<id>.pending`. Never overwrite a proposal or reuse an ID.

| Field         | Value                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| `id`          | Lowercase UUID matching the filename stem.                                                            |
| `operation`   | `send` by default, `workflow` or `create`.                                                            |
| `agentId`     | Existing agent UUID for sends and workflows. Allocate a new agent UUID for creation.                  |
| `workspaceId` | Exact nonempty Paseo workspace ID. A display name or directory path can point to the wrong workspace. |
| `provider`    | Existing agent's provider or its exact `provider/model` string, using the configured model or the one the provider reports. Creation requires `claude/sonnet`. |
| `name`        | Required display string. An empty string displays as “Untitled”.                                      |
| `prompt`      | 1–4,000 JavaScript string units. Include all workflow steps in this field.                            |
| `expires`     | Absolute Unix time in milliseconds. The demo and Duet connector use ten minutes.                      |

Avoid slash commands and Unicode control or formatting characters. The approval check allows tabs and newlines, but rejects carriage returns. Normalize line endings before writing. Keep the file unchanged after publication. Even a whitespace-only rewrite changes the digest used for review.

For an existing agent, copy the identifiers from Paseo and verify the provider. Supplying the provider alone allows a model change within that provider. Supply the full provider and model when the choice matters. For creation, use a pinned foreground workspace with a directory and a configured Claude provider. The plugin supplies default mode and uses the request ID as the creation idempotency key.

## Read the outcome

1. The inbox lists unexpired proposals. The first decision claims the pending file by renaming it to `<id>.claimed`. Competing decisions cannot claim that same pending file again.
2. The plugin checks the reviewed contents and expiry. For approval, it also validates the prompt and looks up the target again. Existing agents must be unarchived and in the expected workspace. A closed agent is allowed: the screen says that approving reopens it, and Paseo resumes it on the send. The agent's workspace, directory, model, permission mode and open state must match what the reviewer saw. If they changed, or Paseo cannot be reached, before the claim, nothing is sent and the request stays pending for another review.
3. On normal completion it writes `<id>.result` and removes the claim. Read the JSON object, which contains `status`, `expires` and, when a request was refused, a short `reason` code. It also holds the proposal's `name`, `agentId` and `operation` and the decision time `at`, which the plugin uses to list recent decisions. Result expiry is 24 hours after the decision, independent of proposal expiry.

| Status      | Producer behavior                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `declined`  | Stop. Respect the reviewer's decision.                                                               |
| `stale`     | No dispatch was confirmed. Resolve the validation or lookup issue and obtain a new review if needed. |
| `submitted` | Report acceptance. Check the thread separately for execution and completion.                         |
| `uncertain` | Delivery may have succeeded. Ask a person to inspect the target before considering another proposal. |

A timeout or missing result leaves the outcome unresolved. Expiry alone produces no result. A crash can also leave a claim behind after dispatch. Stop polling at a bounded deadline and surface the unresolved state. The Duet connector reports a claim older than ten minutes as `uncertain` and keeps it for 24 hours. Never rename a claim back to pending automatically.

## Other files

- `YYYY-MM-DD.jsonl` contains UTC audit events. Use the result file for decisions. The plugin may record an intermediate approval before the final status.
- `<agentId>.turn` contains the latest `kind` and `at` timestamp in milliseconds. A later turn overwrites it. It has no request ID, so it cannot confirm completion of a specific proposal.

A pending file that cannot be read, or whose `id` differs from its file name, is named on the screen and skipped. Other requests stay reviewable. The plugin does not schedule cleanup. Set a retention policy for expired proposals, results, turn records and audit files. Coordinate cleanup with active reviews. Keep malformed files outside the inbox during investigation.

## Develop locally

Clone the repository and run these commands in its root with Node.js and npm available.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

Paseo supplies runtime libraries. In a separate test host with plugins enabled, install the checkout with `paseo plugin add "$PWD"`. Use a separate OS home to isolate the review files. A separate daemon configuration alone still shares the same user's review directory.

The [schema](../shared/contracts.ts) defines the RPC inputs and outputs. The [review module](../server/reviews.ts) handles target lookup, claims and dispatch. The [client](../index.client.tsx) renders the review and decision controls. Verify changes with the decline demo before testing sends in a disposable workspace.
