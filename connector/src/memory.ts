import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile, writeFile, rename } from "node:fs/promises";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
export async function atomic(dir: string, key: string, data: unknown) {
  const file = join(dir, key + ".json");
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
  await rename(tmp, file);
}
async function load(dir: string, key: string) {
  try {
    return JSON.parse(await readFile(join(dir, key + ".json"), "utf8")) as unknown;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
}
const pullRows = z.array(
  z.object({
    number: z.number(),
    ci: z.enum(["passed", "failed", "unknown", "incomplete"]),
    draft: z.boolean(),
    reviewRequired: z.boolean(),
    changesRequested: z.boolean(),
    clean: z.boolean(),
  }),
);
const health = z.object({
  workspaceId: z.string(),
  repo: z.string().optional(),
  running: z.number(),
  dirty: z.number().optional(),
  commitAt: z.string().datetime().optional(),
  done: z.number().optional(),
  blocked: z.boolean().optional(),
  attention: z.boolean().optional(),
  release: z.object({ publishedAt: z.string().datetime(), isPrerelease: z.boolean() }).optional(),
  prs: pullRows.optional(),
});
export async function loadHealth(dir: string) {
  return z
    .object({
      at: z.number().default(0),
      sent: z.number().default(0),
      day: z.string().default(""),
      alerts: z.array(z.string()).default([]),
      // One-time alerts that no push has carried yet.
      pending: z.array(z.string()).default([]),
      // Last successful pull request read for each repository.
      pulls: z.record(z.string(), pullRows).default({}),
      items: z.array(health).default([]),
    })
    .parse(await load(dir, "health"));
}
export const intent = z.enum(["focus", "review", "follow-up", "release", "clear"]);
const state = z.object({
  items: z.array(z.object({ workspaceId: z.string(), kind: intent, due: z.number() })).default([]),
  at: z.number().default(0),
  rows: z
    .array(
      health.extend({
        stage: z.string().optional(),
        questions: z.number().optional(),
        failed: z.number().optional(),
        permissions: z.number().optional(),
        workflow: z.string().optional(),
      }),
    )
    .default([]),
});
type Snapshot = z.output<typeof state>["rows"];
export function memory(dir: string) {
  let pending = Promise.resolve();
  async function read() {
    const value = state.parse(await load(dir, "memory"));
    value.items = value.items.filter((i) => i.due > Date.now() - 7 * 86400000);
    return value;
  }
  function update(change: (value: z.output<typeof state>) => void) {
    const job = pending.then(async () => {
      const value = await read();
      change(value);
      return atomic(dir, "memory", state.parse(value));
    });
    pending = job.catch(() => undefined);
    return job;
  }
  return {
    read,
    health: () => loadHealth(dir),
    save: (workspaceId: string, kind: z.output<typeof intent>, hours: number) =>
      update((v) => {
        v.items = v.items.filter((i) => i.workspaceId !== workspaceId);
        if (kind !== "clear")
          v.items.unshift({ workspaceId, kind, due: Date.now() + hours * 3600000 });
      }),
    snapshot: (rows: Snapshot) =>
      update((v) => {
        v.rows = rows;
        v.at = Date.now();
      }),
    async changes(rows: Snapshot) {
      const prev = await read();
      if (!prev.at) return [];
      // Saved rows lose undefined keys in JSON. Drop them here too or equal rows look changed.
      const current = state.shape.rows.parse(JSON.parse(JSON.stringify(rows)));
      return current.flatMap((row) => {
        const before = prev.rows.find((r) => r.workspaceId === row.workspaceId);
        return isDeepStrictEqual(row, before) ? [] : [{ before, now: row }];
      });
    },
  };
}
