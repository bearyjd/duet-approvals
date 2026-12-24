import { createHash } from "node:crypto";
import { open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { priority } from "./briefing.js";

const basic = z.object({
  workspaceId: z.string(),
  name: z.string(),
  project: z.string(),
  status: z.string(),
});
const stages = z.enum(["inbox", "todo", "in-progress", "review", "done", "canceled"]);
const runState = z.object({
  status: z.enum(["boarding", "running", "waiting_gate", "completed", "failed", "canceled"]),
  updatedAt: z.string().datetime(),
});
const playbookRun = runState.extend({
  version: z.literal(1),
  workspaceId: z.string(),
  projectId: z.string(),
  archivedAt: z.null().optional(),
});
const progress = z.object({
  tickets: z.number(),
  done: z.number(),
  blocked: z.number(),
  questions: z.number(),
  stuck: z.number(),
  finished: z.boolean(),
  updatedAt: z.string(),
});
export const workspaces = z.array(
  basic.extend({
    pinned: z.boolean().optional(),
    pinnedProject: z.boolean().optional(),
    workboardPin: z.boolean().optional(),
    stage: stages.optional(),
    playbook: runState.optional(),
    progress: progress.optional(),
  }),
);
type Workspace = z.output<typeof workspaces>[number];
const registry = z.array(
  z.object({
    workspaceId: z.string(),
    projectId: z.string(),
    archivedAt: z.string().nullish(),
    background: z.boolean().optional(),
    pinnedAt: z.string().nullable(),
  }),
);
const boardSchema = z.object({
  values: z.object({
    schemaVersion: z.literal(13),
    autoPins: z.record(z.string(), z.string().nullable()),
    tasks: z.array(
      z.object({
        workspaceId: z.string().nullish(),
        projectId: z.string().nullish(),
        resolvedStage: z.unknown(),
        archived: z.unknown(),
      }),
    ),
  }),
});
export function projectSignals(
  raw: unknown,
  records: unknown,
  board: unknown,
  runs: unknown[] = [],
): Workspace[] {
  const rows = z.array(basic).parse(raw);
  const parsed = registry.safeParse(records);
  const state = boardSchema.safeParse(board).data?.values;
  const visible = new Set(rows.map((w) => w.workspaceId));
  const active = parsed.data?.filter((w) => !w.archivedAt && visible.has(w.workspaceId)) ?? [];
  const byId = new Map(active.map((w) => [w.workspaceId, w]));
  // Multi-Profiles uses only visible foreground pins. The same display name may belong to unrelated repos.
  const pins = active.filter((w) => !w.background && w.pinnedAt);
  const projects = new Set(pins.map((w) => w.projectId));
  const latest = new Map<string, z.output<typeof playbookRun>>();
  for (const rawRun of runs) {
    const run = playbookRun.safeParse(rawRun).data;
    if (!run || byId.get(run.workspaceId)?.projectId !== run.projectId) continue;
    const time = Date.parse(run.updatedAt);
    if (time < Date.now() - 7 * 86400000 || time > Date.now() + 60000) continue;
    const old = latest.get(run.workspaceId);
    if (!old || Date.parse(old.updatedAt) < time) latest.set(run.workspaceId, run);
  }
  const sorted = rows.map((row) => {
    const entry = byId.get(row.workspaceId);
    const stamp = entry && !entry.background ? entry.pinnedAt : null;
    const task = state?.tasks.find(
      (t) => !t.archived && t.projectId === entry?.projectId && t.workspaceId === row.workspaceId,
    );
    return {
      row: {
        ...row,
        pinned: parsed.success ? !!stamp : undefined,
        pinnedProject: parsed.success ? !!entry && projects.has(entry.projectId) : undefined,
        workboardPin: stamp && state ? state.autoPins[row.workspaceId] === stamp : undefined,
        playbook: runState.safeParse(latest.get(row.workspaceId)).data,
        stage: stages.safeParse(task?.resolvedStage).data,
      },
      stamp: stamp ?? "",
    };
  });
  return sorted
    .sort(
      (a, b) =>
        b.stamp.localeCompare(a.stamp) || Number(b.row.pinnedProject) - Number(a.row.pinnedProject),
    )
    .map((x) => x.row);
}

const event = z.object({
  v: z.literal(1),
  ws: z.string(),
  ts: z.string(),
  type: z.string(),
  id: z.string().optional(),
  status: z.string().optional(),
});
export function progressCounts(text: string, workspaceId: string) {
  const events = text
    .trim()
    .split("\n")
    .map((line) => event.parse(JSON.parse(line)));
  const start = events.findLastIndex((e) => e.type === "run.start");
  if (start < 0) return;
  const run = events.slice(start);
  const last = run.at(-1);
  if (!last || run.some((e) => e.ws !== workspaceId)) return;
  const time = Date.parse(last.ts);
  if (!Number.isFinite(time) || time < Date.now() - 7 * 86400000 || time > Date.now() + 60000)
    return;
  const tickets = new Map<string, string>();
  const questions = new Set<string>();
  const stuck = new Set<string>();
  for (const e of run) {
    if (!e.id) continue;
    switch (e.type) {
      case "ticket.add":
        tickets.set(e.id, e.status ?? "not_started");
        break;
      case "ticket.update":
        if (e.status) tickets.set(e.id, e.status);
        break;
      case "ticket.remove":
        tickets.delete(e.id);
        break;
      case "question.ask":
        questions.add(e.id);
        break;
      case "question.answer":
      case "question.remove":
        questions.delete(e.id);
        break;
      case "stuck.set":
        stuck.add(e.id);
        break;
      case "stuck.clear":
        stuck.delete(e.id);
        break;
    }
  }
  const states = [...tickets.values()];
  return {
    tickets: tickets.size,
    done: states.filter((x) => x === "done").length,
    blocked: states.filter((x) => x === "blocked").length,
    questions: questions.size,
    stuck: stuck.size,
    finished: last.type === "run.finish",
    updatedAt: new Date(time).toISOString(),
  };
}
async function localFile(path: string) {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 4194304 || stat.uid !== process.getuid?.())
      throw Error("Unavailable");
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}
async function snapshot(path: string) {
  try {
    return JSON.parse(await localFile(path)) as unknown;
  } catch {
    return undefined;
  }
}
async function readRuns(home: string) {
  const dir = join(home, ".paseo/plugin-data/lerenn/paseo-playbooks/runs");
  const files = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const runs: unknown[] = [];
  const selected = files.filter((file) => file.isFile() && file.name.endsWith(".json"));
  if (selected.length > 256) return [];
  for (const file of selected) {
    const row = playbookRun.safeParse(await snapshot(join(dir, file.name)));
    if (row.success) runs.push(row.data);
  }
  return runs;
}
export async function enrich(raw: unknown) {
  const home = homedir();
  const [reg, board] = await Promise.all([
    snapshot(join(home, ".paseo/projects/workspaces.v2.json")),
    snapshot(join(home, ".paseo/plugin-settings/paseo-workboard/workboard-data.json")),
  ]);
  const rows = projectSignals(raw, reg, board, await readRuns(home));
  const dirs = z.array(z.object({ workspaceId: z.string(), cwd: z.string() })).safeParse(raw);
  const paths = new Map(dirs.data?.map((w) => [w.workspaceId, w.cwd]));
  await Promise.all(
    rows.map(async (row) => {
      const cwd = paths.get(row.workspaceId);
      if (!cwd) return;
      try {
        const root = await realpath(cwd);
        // Progress uses this basename and path hash to locate its private worktree folder.
        const slug =
          basename(root) + "-" + createHash("sha1").update(root).digest("hex").slice(0, 8);
        row.progress = progressCounts(
          await localFile(join(home, ".local/state/paseo-progress", slug, "progress.jsonl")),
          row.workspaceId,
        );
      } catch {
        /* Missing or unsupported plugin state is unknown, never proof of completion. */
      }
    }),
  );
  return rows;
}

const day = 86400000;
function age(at: string) {
  const days = Math.floor((Date.now() - Date.parse(at)) / day);
  if (!(days >= 1)) return "";
  return " Progress was last updated " + (days === 1 ? "a day" : days + " days") + " ago.";
}
// Progress keeps a blocker until an agent clears it, so an old one may already be resolved. An
// unanswered question still waits for a person however old it is.
export function oldBlocker(w: Workspace) {
  const p = w.progress;
  return !!p && !p.finished && !p.questions && !!(p.blocked || p.stuck) && age(p.updatedAt) !== "";
}
export function attention(w: Workspace) {
  const p = w.progress;
  if (p && !p.finished) {
    if (p.questions) return "Answer the open Progress question in Paseo." + age(p.updatedAt);
    if (oldBlocker(w)) return "Check whether the Progress blocker still applies." + age(p.updatedAt);
    if (p.blocked || p.stuck) return "Check the blocker in Progress before assigning more work.";
  }
  if (w.playbook?.status === "waiting_gate") return "Check the waiting gate in Playbooks.";
  if (w.stage === "review") return "Review the Workboard item before closing it.";
}
export function selectFocus<T extends { workspaceId?: string | null; status: string }>(
  agents: T[],
  projects: Workspace[],
  scope: "priority" | "all",
  workspaceId?: string,
) {
  const pinned = projects.filter((w) => w.pinnedProject);
  const usePins = workspaceId === undefined && scope === "priority" && pinned.length > 0;
  const ids = new Set(pinned.map((w) => w.workspaceId));
  const rows = agents.filter((a) =>
    workspaceId !== undefined
      ? a.workspaceId === workspaceId
      : !usePins || ids.has(a.workspaceId ?? ""),
  );
  const alerts = usePins
    ? agents.filter((a) => !ids.has(a.workspaceId ?? "") && priority(a) <= 1)
    : [];
  const inScope = projects.filter((w) =>
    workspaceId !== undefined ? w.workspaceId === workspaceId : !usePins || w.pinnedProject,
  );
  const signals = inScope
    .filter((w) => w.progress || w.stage || w.playbook)
    .sort((a, b) => Number(!!attention(b)) - Number(!!attention(a)));
  const outside = usePins ? projects.filter((w) => !w.pinnedProject && attention(w)) : [];
  let coverage = "all";
  if (workspaceId !== undefined) coverage = "workspace";
  else if (usePins) coverage = "pinned projects";
  else if (scope === "priority")
    coverage = projects.some((w) => w.pinned !== undefined)
      ? "all (no pins)"
      : "all (pins unavailable)";
  return { rows, alerts, inScope, signals, outside, coverage };
}
