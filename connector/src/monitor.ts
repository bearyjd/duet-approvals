import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { attention, enrich } from "./projects.js";
import { atomic, loadHealth, memory } from "./memory.js";

const command = promisify(execFile);
async function read(bin: string, args: string[], cwd = homedir()) {
  return (
    await command(bin, args, {
      cwd,
      timeout: 18000,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        GH_HOST: "github.com",
        GH_PROMPT_DISABLED: "1",
        GIT_OPTIONAL_LOCKS: "0",
      },
    })
  ).stdout.trimEnd();
}
const check = z.object({ conclusion: z.string().nullish(), state: z.string().nullish() });
export function pulls(raw: unknown) {
  return z
    .array(
      z.object({
        number: z.number(),
        reviewDecision: z.string().nullable(),
        isDraft: z.boolean(),
        mergeStateStatus: z.string(),
        statusCheckRollup: z.array(check).nullable(),
      }),
    )
    .parse(raw)
    .map((p) => {
      const states = (p.statusCheckRollup ?? []).map((c) => c.conclusion || c.state || "");
      let ci: "unknown" | "failed" | "passed" | "incomplete" = "unknown";
      if (
        states.some((s) =>
          [
            "FAILURE",
            "ERROR",
            "TIMED_OUT",
            "ACTION_REQUIRED",
            "CANCELLED",
            "STARTUP_FAILURE",
          ].includes(s),
        )
      )
        ci = "failed";
      else if (
        states.includes("SUCCESS") &&
        states.every((s) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(s))
      )
        ci = "passed";
      else if (states.length) ci = "incomplete";
      return {
        number: p.number,
        draft: p.isDraft,
        ci,
        changesRequested: p.reviewDecision === "CHANGES_REQUESTED",
        reviewRequired: p.reviewDecision === "REVIEW_REQUIRED",
        clean: p.mergeStateStatus === "CLEAN",
      };
    });
}
async function github(repo: string) {
  const args = ["--repo", "github.com/" + repo];
  const [prs, releases] = await Promise.all([
    read("gh", [
      "pr",
      "list",
      ...args,
      "--limit",
      "30",
      "--json",
      "number,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup",
    ])
      .then((v) => pulls(JSON.parse(v)))
      .catch(() => undefined),
    read("gh", [
      "release",
      "list",
      ...args,
      "--exclude-drafts",
      "--limit",
      "1",
      "--json",
      "publishedAt,isPrerelease",
    ])
      .then(
        (v) =>
          z
            .array(z.object({ publishedAt: z.string().datetime(), isPrerelease: z.boolean() }))
            .parse(JSON.parse(v))[0],
      )
      .catch(() => undefined),
  ]);
  return { prs, release: releases };
}
async function notify(count: number) {
  const data = JSON.parse(await readFile(join(homedir(), ".paseo/push-tokens.json"), "utf8"));
  const active = z
    .array(z.object({ token: z.string(), expiresAt: z.string() }))
    .parse(data.subscriptions)
    .filter((s) => Date.parse(s.expiresAt) > Date.now());
  if (!active.length) return "no subscription";
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      active.map((s) => ({
        to: s.token,
        title: "Paseo · Duet",
        body: count + " updates to review. Ask Duet for your decision queue.",
      })),
    ),
  });
  if (!response.ok) throw Error("Push unavailable");
  const tickets = z
    .object({ data: z.array(z.object({ status: z.string() })) })
    .parse(await response.json());
  return tickets.data.length === active.length && tickets.data.every((t) => t.status === "ok")
    ? "accepted"
    : "delivery uncertain";
}
async function scan() {
  const raw = JSON.parse(await read("paseo", ["workspace", "ls", "--json"]));
  const paths = new Map(
    z
      .array(z.object({ workspaceId: z.string(), cwd: z.string() }))
      .parse(raw)
      .map((w) => [w.workspaceId, w.cwd]),
  );
  const rows = (await enrich(raw)).filter((w) => w.pinnedProject);
  const agents = z
    .array(
      z.object({
        workspaceId: z.string().nullish(),
        status: z.string(),
        archivedAt: z.string().nullish(),
      }),
    )
    .parse(JSON.parse(await read("paseo", ["ls", "--global", "--json"])))
    .filter((a) => !a.archivedAt);
  const repos = new Map<string, ReturnType<typeof github>>();
  const items = [];
  for (const w of rows) {
    const cwd = paths.get(w.workspaceId);
    if (!cwd) continue;
    const git = (...args: string[]) =>
      read("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], cwd);
    const url = await git("config", "--local", "--get", "remote.origin.url").catch(() => "");
    const repo = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      url,
    )?.[1];
    if (repo && !repos.has(repo)) repos.set(repo, github(repo));
    const remote = repo ? await repos.get(repo) : undefined;
    const commit = await git("log", "-1", "--format=%ct", "--no-show-signature").catch(() => "");
    const dirty = await git(
      "status",
      "--porcelain=v1",
      "--untracked-files=normal",
      "--ignore-submodules=all",
    )
      .then((v) => (v ? v.split("\n").length : 0))
      .catch(() => undefined);
    const local = agents.filter((a) => a.workspaceId === w.workspaceId);
    items.push({
      workspaceId: w.workspaceId,
      ...remote,
      dirty,
      commitAt: /^\d{9,10}$/.test(commit)
        ? new Date(Number(commit) * 1000).toISOString()
        : undefined,
      running: local.filter((a) => a.status === "running").length,
      blocked: local.some((a) =>
        ["permission", "waiting_for_permission", "error", "failed", "blocked"].includes(a.status),
      ),
      attention: !!attention(w),
      done: w.progress?.done,
    });
  }
  return { items, count: repos.size };
}
type Health = Awaited<ReturnType<typeof loadHealth>>;
function alertsFor(
  items: Health["items"],
  old: Health,
  reminders: Awaited<ReturnType<ReturnType<typeof memory>["read"]>>["items"],
  now: number,
) {
  const alerts = new Set<string>();
  for (const item of items) {
    const key = item.workspaceId;
    const prev = old.items.find((i) => i.workspaceId === key);
    if (item.blocked || item.attention) alerts.add(key + " action");
    if (item.running > 1) alerts.add(key + " concurrent");
    if (prev?.running && !item.running) alerts.add(key + " stopped");
    if (item.done !== undefined && prev?.done !== undefined && item.done > prev.done)
      alerts.add(key + " progress " + item.done);
    pullAlerts(item, prev, alerts);
  }
  for (const item of reminders)
    if (item.due <= now) alerts.add(item.workspaceId + " due " + item.due);
  return alerts;
}
export async function monitor(dir: string) {
  const old = await loadHealth(dir);
  const { items, count } = await scan();
  const reminders = (await memory(dir).read()).items;
  const now = Date.now();
  const alerts = alertsFor(items, old, reminders, now);
  const day = new Date(now).toISOString().slice(0, 10);
  const daily = new Date(now).getUTCHours() >= 12 && old.day !== day;
  const changed = [...alerts].filter((a) => !old.alerts.includes(a));
  const send = !!old.at && now - old.sent >= 1800000 && (daily || changed.length > 0);
  const next = {
    at: now,
    items,
    alerts: send || !old.at ? [...alerts] : old.alerts.filter((a) => alerts.has(a)),
    day: daily && send ? day : old.day,
    sent: send ? now : old.sent,
  };
  await atomic(dir, "health", next);
  if (send) console.log(await notify(daily ? items.length : changed.length));
  console.log(
    "Checked",
    items.length,
    "workspaces",
    count,
    "repositories",
    items.filter((i) => i.prs).length,
    "with PR data",
  );
}

function pullAlerts(
  item: Health["items"][number],
  prev: Health["items"][number] | undefined,
  alerts: Set<string>,
) {
  const key = item.workspaceId;
  for (const pr of item.prs ?? []) {
    const before = prev?.prs?.find((p) => p.number === pr.number);
    if (pr.ci === "failed" || pr.changesRequested || (pr.reviewRequired && !pr.draft))
      alerts.add(key + " " + pr.number + " " + pr.ci);
    if (before?.ci === "failed" && pr.ci === "passed") alerts.add(key + " recovered " + pr.number);
  }
}
