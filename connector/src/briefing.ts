import { z } from "zod";
const history = z.object({
  items: z.array(
    z.object({ type: z.string(), name: z.string().optional(), text: z.string().optional() }),
  ),
});
export function activity(raw: unknown) {
  const counts: Record<string, number> = {};
  for (const item of history.parse(raw).items) {
    if (item.type !== "tool_call") continue;
    const name = item.name ?? "";
    let category = "other tools";
    if (/^(edit|write|apply_patch|multiedit|file_change)$/i.test(name)) category = "editing files";
    else if (/^(read|grep|glob|search|read_file)$/i.test(name)) category = "reviewing files";
    else if (/^(bash|shell|exec_command|command_execution|terminal)$/i.test(name))
      category = "running commands";
    else if (/^(agent|task|spawn_agent|mcp__paseo__list_agents)$/i.test(name))
      category = "coordinating agents";
    counts[category] = (counts[category] ?? 0) + 1;
  }
  return counts;
}
export function answer(raw: unknown, tag: string) {
  const { items } = history.parse(raw);
  const i = items.findLastIndex((item) => item.type === "user_message");
  if (i < 0 || !items[i].text?.startsWith("[Duet " + tag + "] ")) return;
  const last = items
    .slice(i + 1)
    .findLast((item) => item.type === "assistant_message" || item.type === "tool_call");
  if (last?.type !== "assistant_message" || !last.text?.trim()) return;
  const text = last.text.trim();
  if (
    /(?:\bBearer\s+|-----BEGIN|\b[a-f\d]{48,}\b|(?:sk-|ghp_|github_pat_)\S{12,}|\/(?:home|Users|root|tmp|etc|var)\/|\b(?:password|secret|token|api[_ -]?key)\s*[:=])/i.test(
      text,
    )
  )
    return "Review this response privately in Paseo.";
  return text.slice(0, 1500);
}
// `paseo ls` reports an agent waiting on a permission prompt as running, so merge in the pending
// requests from `paseo permit ls`. Only the agent ID is read from them.
export function markPermissions(rawAgents: unknown, rawPermits: unknown) {
  const rows = z.array(z.looseObject({ id: z.string(), status: z.string() })).parse(rawAgents);
  const permits = z.array(z.object({ agentId: z.string() })).safeParse(rawPermits);
  if (!permits.success) return rows.map((a) => ({ ...a, permissionsUnknown: true }));
  const waiting = new Set(permits.data.map((p) => p.agentId));
  return rows.map((a) =>
    waiting.has(a.id) && a.status !== "closed" ? { ...a, status: "permission" } : a,
  );
}
interface AgentState {
  status: string;
  waitingOn?: number;
  lastTurn?: { kind: string };
}
function permission(a: AgentState) {
  return a.status === "permission" || a.status === "waiting_for_permission";
}
function blocked(a: AgentState) {
  return (
    ["error", "failed", "blocked"].includes(a.status) ||
    (a.status === "idle" && a.lastTurn?.kind === "failed")
  );
}
export function priority(a: AgentState) {
  if (permission(a)) return 0;
  if (blocked(a)) return 1;
  if (a.waitingOn) return 2;
  return a.status === "running" ? 3 : 4;
}
export function brief(rows: AgentState[]) {
  if (!rows.length) return "No matching agents.";
  const permissions = rows.filter(permission).length;
  const errors = rows.filter(blocked).length;
  const running = rows.filter((a) => a.status === "running").length;
  const parts = [];
  if (permissions)
    parts.push(
      permissions === 1 ? "One agent needs permission" : permissions + " agents need permission",
    );
  if (errors)
    parts.push(
      errors === 1
        ? "one agent reported an error or blocker"
        : errors + " agents reported errors or blockers",
    );
  if (running) parts.push(running === 1 ? "one agent is running" : running + " agents are running");
  if (!parts.length) return "No agents are running.";
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}
export function spokenSummary(
  rows: AgentState[],
  lead: AgentState | undefined,
  subject = "",
  counts: Record<string, number> = {},
) {
  if (!lead) return brief(rows);
  const topics = Object.entries(counts)
    .filter(([name]) => name !== "other tools")
    .sort((left, right) => right[1] - left[1])
    .slice(0, 2)
    .map(([name]) => name);
  const focus = subject || "The lead agent";
  let detail = focus + " is " + lead.status + ".";
  if (permission(lead)) detail = focus + " needs your permission.";
  else if (blocked(lead)) detail = focus + " reported a failure or blocker.";
  else if (lead.waitingOn) detail = focus + " is waiting for background work or another agent.";
  else if (lead.status === "idle" && lead.lastTurn?.kind === "canceled")
    detail = focus + " stopped before finishing its last turn.";
  else if (topics.length) detail = focus + " recently reported " + topics.join(" and ") + ".";
  const overview = rows.length > 1 ? brief(rows) + " " : "";
  return overview + detail + " " + recommend(lead, counts);
}
// Keep the recommendation tied to evidence. A provider turn can finish even when a test fails.
export function recommend(a: AgentState | undefined, counts: Record<string, number> = {}) {
  if (!a) return "Choose a workspace or agent to review its most recent activity.";
  if (permission(a))
    return "Review the permission request in Paseo before assigning follow-up work.";
  if (blocked(a)) return "Open the failed or blocked turn and identify the cause before retrying.";
  if (a.waitingOn) return "Let that work finish before queuing a follow-up.";
  if (a.status === "running") return "Let this turn finish before queuing more work.";
  if (a.lastTurn?.kind === "canceled") return "Check why this turn stopped before resuming it.";
  if (counts["editing files"])
    return "Review the changes and confirm the relevant tests passed before merging.";
  if (counts["running commands"])
    return "Confirm the command results in Paseo before relying on them.";
  if (counts["reviewing files"])
    return "Check the findings and decide whether to propose a change.";
  return "Verify the result in Paseo before closing this task.";
}
