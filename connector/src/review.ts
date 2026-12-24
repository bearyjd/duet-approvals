import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
const decision = z.enum(["declined", "submitted", "uncertain", "stale"]);
// The plugin writes a short code such as "target-changed". Anything else is left out.
const refusal = z.string().regex(/^[a-z-]{1,40}$/);
// A claim has no expiry of its own. Renaming the proposal sets its change time.
async function claimAge(path: string) {
  return Date.now() - (await stat(path)).ctimeMs;
}
export async function reviewStore(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  async function audit(event: string, outcome: string, id?: string) {
    const at = new Date().toISOString();
    await appendFile(
      join(dir, at.slice(0, 10) + ".jsonl"),
      JSON.stringify({ at, event, outcome, id }) + "\n",
      { mode: 0o600 },
    );
  }
  async function cleanup() {
    const cutoff = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      try {
        if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(name) && name.slice(0, 10) < cutoff) await unlink(path);
        if (/^[a-f0-9-]{36}\.(pending|result|tmp|turn)$/.test(name)) {
          const data = JSON.parse(await readFile(path, "utf8"));
          if ((data.expires ?? data.at + 86400000) <= Date.now()) await unlink(path);
        }
        // A leftover claim is the only evidence that a prompt may have been delivered.
        if (/^[a-f0-9-]{36}\.claimed$/.test(name) && (await claimAge(path)) > 86400000)
          await unlink(path);
      } catch {
        /* A reviewer can move the file while cleanup is running. */
      }
    }
  }
  let next = 0;
  async function propose(
    target: { id: string; name?: string | null; provider: string; workspaceId?: string | null },
    prompt: string,
    operation: "send" | "create" | "workflow" = "send",
  ) {
    if (Date.now() < next) throw Error("Busy");
    next = Date.now() + 15000;
    if ((await readdir(dir)).filter((f) => f.endsWith(".pending")).length >= 5) throw Error("Busy");
    const id = randomUUID();
    const expires = Date.now() + 600000;
    const path = join(dir, id);
    const task = {
      operation,
      id,
      agentId: target.id,
      name: target.name ?? "",
      workspaceId: target.workspaceId,
      provider: target.provider,
      prompt,
      expires,
    };
    await writeFile(path + ".tmp", JSON.stringify(task), { flag: "wx", mode: 0o600 });
    await audit("proposal", "pending", id);
    await rename(path + ".tmp", path + ".pending");

    return {
      proposalId: id,
      status: "pending",
      expires: new Date(expires).toISOString(),
      review: "Open Duet approvals in Paseo Command Center. Nothing has been sent.",
    };
  }
  async function status(raw: string) {
    const id = z.string().uuid().parse(raw);
    for (const ext of ["result", "claimed", "pending"]) {
      try {
        const path = join(dir, id + "." + ext);
        if (ext === "claimed")
          return {
            status: (await claimAge(path)) > 600000 ? "uncertain" : "decision in progress",
          };
        const row = JSON.parse(await readFile(path, "utf8"));
        if (row.expires <= Date.now()) continue;
        if (ext === "result") {
          const reason = refusal.safeParse(row.reason).data;
          return { status: decision.parse(row.status), ...(reason && { reason }) };
        }
        return { status: "pending" };
      } catch {
        continue;
      }
    }
    return { status: "expired or unknown" };
  }
  async function lastTurn(agentId: string) {
    try {
      const row = z
        .object({ at: z.number(), kind: z.enum(["completed", "failed", "canceled"]) })
        .parse(
          JSON.parse(await readFile(join(dir, z.string().uuid().parse(agentId) + ".turn"), "utf8")),
        );
      if (row.at > Date.now() - 86400000) return row;
    } catch {
      return undefined;
    }
  }
  return { audit, cleanup, propose, status, outcome: lastTurn };
}
