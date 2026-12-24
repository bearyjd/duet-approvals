import { priority } from "./briefing.js";
import { attention, oldBlocker, type workspaces } from "./projects.js";
import type { memory } from "./memory.js";
import type { z } from "zod";
interface Agent {
  workspaceId?: string | null;
  status: string;
  lastTurn?: { kind: string };
  id: string;
}
export async function plan(
  store: ReturnType<typeof memory>,
  projects: z.output<typeof workspaces>,
  agents: Agent[],
  checkpoint = false,
) {
  const [cache, prev] = await Promise.all([store.health(), store.read()]);
  const fresh = Date.now() - cache.at < 3600000;
  const decisions: {
    workspaceId: string;
    project: string;
    rank: number;
    action: string;
    agentId?: string;
  }[] = [];
  const checked = new Set<string>();
  const rows = projects.map((w) => {
    const workspaceId = w.workspaceId;
    const local = agents.filter((a) => a.workspaceId === workspaceId);
    // The repository name only groups sibling workspaces here. It is not part of the results.
    const cached = fresh ? cache.items.find((i) => i.workspaceId === workspaceId) : undefined;
    const { repo = workspaceId, ...info } = cached ?? { workspaceId, running: 0 };
    const add = (rank: number, action: string, agentId?: string) =>
      decisions.push({ workspaceId, project: w.project, rank, action, agentId });
    const permission = local.filter((a) => priority(a) === 0);
    const failed = local.filter((a) => priority(a) === 1);
    for (const a of permission) add(0, "Review this permission in Paseo.", a.id);
    for (const a of failed) add(1, "Inspect the failed or blocked turn before retrying.", a.id);
    const next = attention(w);
    // Current evidence, such as a failing check, comes before a blocker nobody has touched for a day.
    if (next && oldBlocker(w)) add(3, next);
    else if (next) add(w.stage === "review" && !w.progress?.questions ? 4 : 1, next);
    if (w.playbook?.status === "failed") add(1, "Inspect the failed playbook.");
    const item = prev.items.find((i) => i.workspaceId === workspaceId);
    if (item) add(item.due <= Date.now() ? 1 : 3, "Check your " + item.kind + " commitment.");
    if (w.pinned && info.prs && !checked.has(repo)) {
      checked.add(repo);
      checkPulls(info.prs, add);
    }
    const running = local.filter((a) => a.status === "running").length;
    if (running > 1)
      add(3, "Check whether the " + running + " running agents share work before assigning more.");
    return {
      ...info,
      workspaceId,
      running,
      stage: w.stage,
      done: w.progress?.done,
      questions: w.progress?.questions,
      failed: failed.length,
      permissions: permission.length,
      workflow: w.playbook?.status,
    };
  });
  const changes = await store.changes(rows);
  if (checkpoint) await store.snapshot(rows);
  decisions.sort((a, b) => a.rank - b.rank);
  const top = decisions[0];
  return {
    checkedAt: cache.at || null,
    healthAvailable: fresh,
    previousBriefing: prev.at || null,
    changes,
    commitments: prev.items.filter((i) => projects.some((w) => w.workspaceId === i.workspaceId)),
    decisions,
    top,
    rows,
  };
}

function checkPulls(
  prs: Awaited<ReturnType<ReturnType<typeof memory>["health"]>>["items"][number]["prs"],
  add: (rank: number, action: string) => void,
) {
  for (const pr of prs ?? []) {
    if (pr.ci === "failed") add(2, "Inspect failing checks on PR #" + pr.number + ".");
    else if (pr.changesRequested) add(2, "Review requested changes on PR #" + pr.number + ".");
    else if (pr.reviewRequired && !pr.draft) add(4, "Arrange review of PR #" + pr.number + ".");
  }
}
