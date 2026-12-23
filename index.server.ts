import { mkdirSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { appendFile, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { inbox, decide, task } from "./shared/contracts";
import { matchesProvider } from "./shared/provider";
const dir = join(homedir(), ".config", "paseo-duet", "review");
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
async function load(path: string) {
  const raw = await readFile(path, "utf8");
  return { ...task.parse(JSON.parse(raw)), digest: createHash("sha256").update(raw).digest("hex") };
}
export default function contribute(server: PluginServerContext) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    if (!/^[0-9a-f-]{36}$/i.test(agent.id)) return;
    await writeFile(
      join(dir, agent.id + ".turn"),
      JSON.stringify({ kind: outcome.kind, at: Date.now() }),
      { mode: 0o600 },
    );
  });
  server.handle(inbox, async () => {
    const pending = [];
    let expired = 0;
    for (const file of await readdir(dir)) {
      if (!/^[a-f0-9-]{36}\.pending$/.test(file)) continue;
      const row = await load(join(dir, file));
      if (row.expires <= Date.now()) expired++;
      else if (file === row.id + ".pending") pending.push(row);
    }
    const lines = await recentAudit().catch(() => "");
    const events = lines
      .trim()
      .split("\n")
      .filter(Boolean)
      .filter((line) => !line.includes('"event":"http"'))
      .slice(-12)
      .toReversed();
    return {
      pending,
      dir,
      expired,
      audit: events.map((line) => {
        const a = JSON.parse(line);
        return (
          String(a.at).slice(11, 23) +
          " UTC · " +
          a.event +
          " · " +
          a.outcome +
          (a.id ? " · " + String(a.id).slice(0, 8) : "")
        );
      }),
    };
  });
  server.handle(decide, async ({ id, digest, approve }, { paseo }) => {
    const base = join(dir, id);
    // Atomic claim prevents double dispatch on repeated taps or multiple clients.
    await rename(base + ".pending", base + ".claimed");
    let status = "stale";
    try {
      const row = await load(base + ".claimed");
      if (row.id !== id || row.digest !== digest || row.expires <= Date.now()) return { status };
      if (!approve) {
        status = "declined";
        return { status };
      }
      if (
        row.prompt.trimStart().startsWith("/") ||
        /[\p{Cc}\p{Cf}]/u.test(row.prompt.replaceAll("\n", "").replaceAll("\t", ""))
      )
        return { status };
      if (row.operation === "create") {
        const workspace = paseo.workspaces.ref(row.workspaceId);
        const current = await workspace.refresh();
        if (!eligible(current, row) || row.expires <= Date.now()) return { status };
        await audit(id, "approved-create");
        status = "uncertain";
        await workspace.agents.create({
          config: { provider: "claude/sonnet", modeId: "default" },
          prompt: row.prompt,
          agentId: row.agentId,
          idempotencyKey: id,
          clientMessageId: id,
        });
        status = "submitted";
        return { status };
      }
      const target = paseo.agents.ref(row.agentId);
      const a = (await target.refresh())?.agent;
      if (
        !a ||
        a.id !== row.agentId ||
        a.archivedAt ||
        a.status === "closed" ||
        a.workspaceId !== row.workspaceId ||
        !matchesProvider(a, row.provider) ||
        row.expires <= Date.now()
      )
        return { status };
      await audit(id, "approved");
      status = "uncertain";
      await target.send(row.prompt, { activeTurnBehavior: "queue", messageId: id });
      status = "submitted";
    } catch {
      // A lost response can follow a successful send. Never automatically resend.
    } finally {
      await audit(id, status);
      await writeFile(
        base + ".result",
        JSON.stringify({ status, expires: Date.now() + 86400000 }),
        { mode: 0o600, flag: "wx" },
      );
      // The decision is recorded, so a claim that cleanup already removed is not a failure.
      await unlink(base + ".claimed").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    return { status };
  });
  return () => {};
}

function eligible(
  current: {
    id: string;
    pinnedAt?: string | null;
    background?: boolean;
    archivingAt?: string | null;
    workspaceDirectory?: string;
  } | null,
  row: { workspaceId: string; provider: string },
) {
  return (
    current &&
    current.id === row.workspaceId &&
    current.pinnedAt &&
    !current.background &&
    !current.archivingAt &&
    current.workspaceDirectory &&
    row.provider === "claude/sonnet"
  );
}
