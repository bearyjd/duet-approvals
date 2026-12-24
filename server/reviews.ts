import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { appendFile, open, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import type { z } from "zod";
import { inbox, status as statuses, task } from "../shared/contracts";
import type { Decision, Inbox, Reason, Target } from "../shared/contracts";
import { matchesProvider } from "../shared/provider";

type Paseo = PluginHandlerContext["paseo"];
type Row = z.infer<typeof task> & { digest: string };
const outcomeRow = inbox.output.shape.outcomes.element;
// A send normally settles in seconds. An older claim means its outcome was never recorded.
const unresolvedAfter = 60_000;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}
async function load(path: string): Promise<Row> {
  const raw = await readFile(path, "utf8");
  return { ...task.parse(JSON.parse(raw)), digest: hash(raw) };
}
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Lookup timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function allowed(prompt: string) {
  return (
    !prompt.trimStart().startsWith("/") &&
    !/[\p{Cc}\p{Cf}]/u.test(prompt.replaceAll("\n", "").replaceAll("\t", ""))
  );
}

async function findWorkspace(paseo: Paseo, id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  const place = workspace
    ? [
        workspace.projectCustomName ?? workspace.projectDisplayName,
        workspace.title ?? workspace.name,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  return { workspace, place };
}
async function lookUp(paseo: Paseo, row: Row): Promise<Target> {
  const text = allowed(row.prompt) ? null : ("text-not-allowed" as const);
  if (row.operation === "create") {
    const { workspace, place } = await findWorkspace(paseo, row.workspaceId);
    const ready =
      workspace &&
      workspace.id === row.workspaceId &&
      workspace.pinnedAt &&
      !workspace.background &&
      !workspace.archivingAt &&
      workspace.workspaceDirectory &&
      row.provider === "claude/sonnet";
    return {
      key: hash(JSON.stringify(["create", row.workspaceId, workspace?.workspaceDirectory])),
      agent: null,
      workspace: place,
      workspaceId: row.workspaceId,
      model: "claude/sonnet",
      mode: "default",
      reopens: false,
      blocked: ready ? text : "workspace-unavailable",
      proposedName: null,
    };
  }
  const agent = (await paseo.agents.ref(row.agentId).refresh())?.agent;
  if (!agent || agent.id !== row.agentId)
    return {
      key: "",
      agent: null,
      workspace: null,
      workspaceId: null,
      model: null,
      mode: null,
      reopens: false,
      blocked: "agent-missing",
      proposedName: null,
    };
  const model = agent.runtimeInfo?.model ?? agent.model;
  // Paseo closes idle sessions, for example when the daemon restarts, and resumes them on a send.
  const reopens = agent.status === "closed" && !agent.archivedAt;
  let blocked: Reason | null = text;
  if (agent.workspaceId !== row.workspaceId) blocked = "workspace-mismatch";
  else if (agent.archivedAt) blocked = "agent-archived";
  else if (!matchesProvider(agent, row.provider)) blocked = "model-mismatch";
  return {
    // Everything that decides where the prompt goes and what it may do there. Titles are left
    // out because agents rename themselves while they work.
    key: hash(
      JSON.stringify([
        agent.id,
        agent.workspaceId,
        agent.cwd,
        agent.provider,
        model,
        agent.currentModeId,
        reopens,
      ]),
    ),
    agent: agent.title,
    // Where the agent really is, even when the request names another workspace.
    workspace: agent.workspaceId ? (await findWorkspace(paseo, agent.workspaceId)).place : null,
    workspaceId: agent.workspaceId ?? null,
    model: model ? agent.provider + "/" + model : agent.provider,
    mode: agent.currentModeId,
    reopens,
    blocked,
    proposedName: row.name && agent.title && row.name !== agent.title ? row.name : null,
  };
}

export function createReviews(dir: string, lookupMs = 5000) {
  function auditPath() {
    return join(dir, new Date().toISOString().slice(0, 10) + ".jsonl");
  }
  async function audit(id: string, outcome: string) {
    await appendFile(
      auditPath(),
      JSON.stringify({ at: new Date().toISOString(), event: "decision", id, outcome }) + "\n",
      { mode: 0o600 },
    );
  }
  // The connector shares this file, so read only its end rather than a whole busy day.
  async function recentAudit() {
    const file = await open(auditPath(), "r");
    try {
      const { size } = await file.stat();
      const start = Math.max(0, size - 65536);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
      const text = buffer.toString("utf8", 0, bytesRead);
      return start ? text.slice(text.indexOf("\n") + 1) : text;
    } finally {
      await file.close();
    }
  }
  async function resolve(paseo: Paseo, row: Row): Promise<Target> {
    try {
      return await within(lookUp(paseo, row), lookupMs);
    } catch {
      return {
        key: "",
        agent: null,
        workspace: null,
        workspaceId: null,
        model: null,
        mode: null,
        reopens: false,
        blocked: "lookup-failed",
        proposedName: null,
      };
    }
  }
  function auditLines(text: string) {
    const lines: string[] = [];
    for (const line of text.split("\n")) {
      if (!line || line.includes('"event":"http"')) continue;
      try {
        const a = JSON.parse(line);
        lines.push(
          [
            String(a.at).slice(11, 23) + " UTC",
            a.event,
            a.outcome,
            ...(a.id ? [String(a.id).slice(0, 8)] : []),
          ].join(" · "),
        );
      } catch {
        /* A partly written line must not hide the requests. */
      }
    }
    return lines.slice(-12).toReversed();
  }

  async function list(paseo: Paseo): Promise<Inbox> {
    const rows: Row[] = [];
    const outcomes: Inbox["outcomes"] = [];
    const unreadable: string[] = [];
    let expired = 0;
    for (const file of await readdir(dir)) {
      const [, id, kind] = /^([a-f0-9-]{36})\.(pending|claimed|result)$/.exec(file) ?? [];
      if (!id) continue;
      const path = join(dir, file);
      try {
        if (kind === "result") {
          // Results written before outcomes were listed have no name or agent, so they are skipped.
          const found = outcomeRow.safeParse({ id, ...JSON.parse(await readFile(path, "utf8")) });
          if (found.success) outcomes.push(found.data);
          continue;
        }
        const row = await load(path);
        if (row.id !== id) throw new Error("The ID does not match the file name");
        if (kind === "claimed") {
          const { ctimeMs } = await stat(path);
          if (Date.now() - ctimeMs > unresolvedAfter)
            outcomes.push({ ...row, status: "uncertain", at: ctimeMs });
        } else if (row.expires <= Date.now()) expired++;
        else rows.push(row);
      } catch (error) {
        // Another reviewer can decide a request while this list is being read.
        if (!missing(error) && kind !== "result") unreadable.push(file);
      }
    }
    // A leftover claim beside a recorded result is not a second, unresolved delivery.
    const settled = new Set(outcomes.filter((o) => o.status !== "uncertain").map((o) => o.id));
    const latest = new Map<string, Inbox["outcomes"][number]>();
    for (const row of outcomes)
      if (row.status !== "uncertain" || !settled.has(row.id)) latest.set(row.id, row);
    const ordered = [...latest.values()].sort((a, b) => b.at - a.at);
    return {
      pending: await Promise.all(
        rows
          .sort((a, b) => a.expires - b.expires)
          .map(async (row) => ({ ...row, target: await resolve(paseo, row) })),
      ),
      // Uncertain deliveries need a person, so newer decisions never push them off the list.
      outcomes: [
        ...ordered.filter((row) => row.status === "uncertain"),
        ...ordered.filter((row) => row.status !== "uncertain").slice(0, 8),
      ],
      unreadable,
      dir,
      expired,
      audit: auditLines(await recentAudit().catch(() => "")),
    };
  }

  async function decide(
    paseo: Paseo,
    input: { id: string; digest: string; target?: string; approve: boolean },
  ): Promise<Decision> {
    const { id, digest, approve } = input;
    const base = join(dir, id);
    if (approve) {
      // Look before claiming, so a changed target can be reviewed again instead of being used up.
      let row: Row;
      try {
        row = await load(base + ".pending");
      } catch (error) {
        if (missing(error)) return { status: "taken" };
        throw error;
      }
      if (row.digest !== digest) return { status: "review-again", reason: "request-changed" };
      const now = await resolve(paseo, row);
      if (now.blocked === "lookup-failed")
        return { status: "review-again", reason: "lookup-failed" };
      if (!now.blocked && now.key !== input.target)
        return { status: "review-again", reason: "target-changed" };
    }
    try {
      // Atomic claim prevents double dispatch on repeated taps or multiple clients.
      await rename(base + ".pending", base + ".claimed");
    } catch (error) {
      if (missing(error)) return { status: "taken" };
      throw error;
    }
    let row: Row | undefined;
    let status: z.infer<typeof statuses> = "stale";
    let reason: Reason | undefined;
    try {
      row = await load(base + ".claimed");
      if (row.id !== id || row.digest !== digest) reason = "request-changed";
      else if (row.expires <= Date.now()) reason = "expired";
      else if (!approve) status = "declined";
      else {
        const now = await resolve(paseo, row);
        if (now.blocked) reason = now.blocked;
        else if (now.key !== input.target) reason = "target-changed";
        else if (row.expires <= Date.now()) reason = "expired";
        else {
          await audit(id, row.operation === "create" ? "approved-create" : "approved");
          status = "uncertain";
          if (row.operation === "create")
            await paseo.workspaces.ref(row.workspaceId).agents.create({
              config: { provider: "claude/sonnet", modeId: "default" },
              prompt: row.prompt,
              agentId: row.agentId,
              idempotencyKey: id,
              clientMessageId: id,
            });
          else
            await paseo.agents
              .ref(row.agentId)
              .send(row.prompt, { activeTurnBehavior: "queue", messageId: id });
          status = "submitted";
        }
      }
    } catch {
      // A lost response can follow a successful send. Never automatically resend.
      if (status === "stale") reason ??= row ? "lookup-failed" : "request-changed";
    }
    try {
      const at = Date.now();
      await writeFile(
        base + ".result",
        JSON.stringify({
          status,
          reason,
          name: row?.name ?? "",
          agentId: row?.agentId ?? "",
          operation: row?.operation,
          at,
          expires: at + 86400000,
        }),
        { mode: 0o600, flag: "wx" },
      );
      await unlink(base + ".claimed").catch((error) => {
        if (!missing(error)) throw error;
      });
    } catch {
      // The reviewer still gets the outcome. The claim stays as evidence for everyone else.
    }
    await audit(id, reason ? status + " (" + reason + ")" : status).catch(() => {});
    return { status, reason };
  }
  return { list, decide };
}
