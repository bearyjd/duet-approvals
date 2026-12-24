import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createReviews } from "../server/reviews";
import { inbox } from "../shared/contracts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "duet-reviews-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

function world() {
  const agentId = randomUUID();
  const agent: any = {
    id: agentId,
    title: "API agent",
    provider: "codex",
    model: "gpt",
    runtimeInfo: null,
    workspaceId: "ws-api",
    cwd: "/work/api",
    status: "idle",
    currentModeId: "default",
    archivedAt: null,
  };
  const agents = new Map<string, any>([[agentId, agent]]);
  const workspaces = new Map<string, any>([
    ["ws-api", { id: "ws-api", projectDisplayName: "Shop", name: "api", pinnedAt: "x", workspaceDirectory: "/work/api" }],
    ["ws-app", { id: "ws-app", projectDisplayName: "Shop", name: "mobile", pinnedAt: null, workspaceDirectory: "/work/app" }],
  ]);
  const send = vi.fn(async (..._args: any[]) => {});
  const create = vi.fn(async (..._args: any[]) => {});
  const paseo: any = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => (agents.has(id) ? { agent: agents.get(id), project: null } : null),
        send,
      }),
    },
    workspaces: {
      ref: (id: string) => ({ refresh: async () => workspaces.get(id) ?? null, agents: { create } }),
    },
  };
  return { agentId, agent, agents, workspaces, send, create, paseo };
}
async function propose(agentId: string, extra: object = {}) {
  const row = {
    id: randomUUID(),
    operation: "send",
    agentId,
    workspaceId: "ws-api",
    provider: "codex/gpt",
    name: "API agent",
    prompt: "Summarize the last commit.",
    expires: Date.now() + 600_000,
    ...extra,
  };
  await writeFile(join(dir, row.id + ".pending"), JSON.stringify(row));
  return row;
}
async function shown(reviews: ReturnType<typeof createReviews>, paseo: any, id: string) {
  const list = inbox.output.parse(await reviews.list(paseo));
  const row = list.pending.find((r) => r.id === id)!;
  return { row, input: { id, digest: row.digest, target: row.target.key, approve: true } };
}
const result = async (id: string) => JSON.parse(await readFile(join(dir, id + ".result"), "utf8"));

test("two agents with one name are told apart by workspace", async () => {
  const w = world();
  const twin = randomUUID();
  w.agents.set(twin, { ...w.agent, id: twin, workspaceId: "ws-app" });
  const reviews = createReviews(dir);
  const a = await propose(w.agentId);
  const b = await propose(twin, { workspaceId: "ws-app" });
  const first = (await shown(reviews, w.paseo, a.id)).row.target;
  const second = (await shown(reviews, w.paseo, b.id)).row.target;
  expect([first.agent, first.workspace]).toEqual(["API agent", "Shop · api"]);
  expect([second.agent, second.workspace]).toEqual(["API agent", "Shop · mobile"]);
  expect(first.key).not.toBe(second.key);
});

test("a misleading name and a wrong workspace are flagged", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const named = await propose(w.agentId, { name: "Mobile agent" });
  expect((await shown(reviews, w.paseo, named.id)).row.target).toMatchObject({
    proposedName: "Mobile agent",
    blocked: null,
  });
  const wrong = await propose(w.agentId, { workspaceId: "ws-app" });
  const { row, input } = await shown(reviews, w.paseo, wrong.id);
  const real = { blocked: "workspace-mismatch", workspace: "Shop · api", workspaceId: "ws-api" };
  expect(row.target).toMatchObject(real);
  w.agent.status = "closed";
  expect((await shown(reviews, w.paseo, wrong.id)).row.target).toMatchObject(real);
  expect(await reviews.decide(w.paseo, input)).toEqual({ status: "stale", reason: "workspace-mismatch" });
  expect(w.send).not.toHaveBeenCalled();
});

test("a closed agent is reopened only when the reviewer was told, and an archived one never is", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId);
  const open = await shown(reviews, w.paseo, row.id);
  expect(open.row.target.reopens).toBe(false);
  w.agent.status = "closed";
  expect(await reviews.decide(w.paseo, open.input)).toEqual({ status: "review-again", reason: "target-changed" });
  const closed = await shown(reviews, w.paseo, row.id);
  expect(closed.row.target).toMatchObject({ reopens: true, blocked: null });
  expect(await reviews.decide(w.paseo, closed.input)).toMatchObject({ status: "submitted" });
  expect(w.send).toHaveBeenCalledTimes(1);
  w.agent.archivedAt = "2026-12-24T00:00:00Z";
  const late = await propose(w.agentId);
  const archived = await shown(reviews, w.paseo, late.id);
  expect(archived.row.target).toMatchObject({ reopens: false, blocked: "agent-archived" });
  expect(await reviews.decide(w.paseo, archived.input)).toEqual({ status: "stale", reason: "agent-archived" });
  expect(w.send).toHaveBeenCalledTimes(1);
});

test("two reviewers produce one send", async () => {
  const w = world();
  const row = await propose(w.agentId);
  const [one, two] = [createReviews(dir), createReviews(dir)];
  const { input } = await shown(one, w.paseo, row.id);
  const answers = await Promise.all([one.decide(w.paseo, input), two.decide(w.paseo, input)]);
  expect(answers.map((a) => a.status).sort()).toEqual(["submitted", "taken"]);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(w.send).toHaveBeenCalledWith(row.prompt, { activeTurnBehavior: "queue", messageId: row.id });
});

test.each([
  ["model", { model: "other", provider: "codex" }],
  ["permission mode", { currentModeId: "full-access" }],
  ["directory", { cwd: "/work/elsewhere" }],
])("a changed %s needs a new review and keeps the request", async (_what, change) => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId, { provider: "codex" });
  const old = await shown(reviews, w.paseo, row.id);
  Object.assign(w.agent, change);
  expect(await reviews.decide(w.paseo, old.input)).toEqual({ status: "review-again", reason: "target-changed" });
  expect(w.send).not.toHaveBeenCalled();
  const fresh = await shown(reviews, w.paseo, row.id);
  expect(await reviews.decide(w.paseo, fresh.input)).toMatchObject({ status: "submitted" });
});

test("a target that changes during the claim is refused", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId);
  const { input } = await shown(reviews, w.paseo, row.id);
  let lookups = 0;
  const ref = w.paseo.agents.ref;
  w.paseo.agents.ref = (id: string) => ({
    ...ref(id),
    refresh: async () => ({ agent: { ...w.agent, currentModeId: lookups++ ? "full-access" : "default" } }),
  });
  expect(await reviews.decide(w.paseo, input)).toEqual({ status: "stale", reason: "target-changed" });
  expect(w.send).not.toHaveBeenCalled();
});

test("approval without the reviewed target never sends", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId);
  const { input } = await shown(reviews, w.paseo, row.id);
  expect(await reviews.decide(w.paseo, { ...input, target: undefined })).toMatchObject({ status: "review-again" });
  expect(w.send).not.toHaveBeenCalled();
});

test("a lost acknowledgement is uncertain and cannot be sent again", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId);
  const { input } = await shown(reviews, w.paseo, row.id);
  w.send.mockRejectedValueOnce(new Error("connection lost"));
  expect(await reviews.decide(w.paseo, input)).toEqual({ status: "uncertain", reason: undefined });
  expect(await reviews.decide(w.paseo, input)).toEqual({ status: "taken" });
  expect(w.send).toHaveBeenCalledTimes(1);
  const list = await reviews.list(w.paseo);
  expect(list.pending).toEqual([]);
  expect(list.outcomes).toMatchObject([{ id: row.id, status: "uncertain", agentId: w.agentId }]);
});

test("a claim left by a crash is shown as uncertain", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const row = await propose(w.agentId);
  await rename(join(dir, row.id + ".pending"), join(dir, row.id + ".claimed"));
  expect((await reviews.list(w.paseo)).outcomes).toEqual([]);
  vi.useFakeTimers({ now: Date.now() + 120_000, toFake: ["Date"] });
  expect((await reviews.list(w.paseo)).outcomes).toMatchObject([{ id: row.id, status: "uncertain" }]);
});

test("expired and changed requests are not sent", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const changed = await propose(w.agentId);
  const first = await shown(reviews, w.paseo, changed.id);
  await writeFile(join(dir, changed.id + ".pending"), JSON.stringify({ ...changed, prompt: "Something else" }));
  expect(await reviews.decide(w.paseo, first.input)).toEqual({ status: "review-again", reason: "request-changed" });
  const late = await propose(w.agentId);
  const second = await shown(reviews, w.paseo, late.id);
  vi.useFakeTimers({ now: Date.now() + 700_000, toFake: ["Date"] });
  expect(await reviews.decide(w.paseo, second.input)).toEqual({ status: "stale", reason: "expired" });
  expect(w.send).not.toHaveBeenCalled();
});

test("bad files are named and healthy requests stay reviewable", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const good = await propose(w.agentId);
  const bad = randomUUID() + ".pending";
  const renamed = randomUUID() + ".pending";
  await writeFile(join(dir, bad), "{ not json");
  await writeFile(join(dir, renamed), JSON.stringify(good));
  await writeFile(join(dir, randomUUID() + ".result"), "broken");
  await appendFile(join(dir, new Date().toISOString().slice(0, 10) + ".jsonl"), "{ partial\n");
  const list = await reviews.list(w.paseo);
  expect(list.unreadable.sort()).toEqual([bad, renamed].sort());
  const { input } = await shown(reviews, w.paseo, good.id);
  expect(await reviews.decide(w.paseo, input)).toMatchObject({ status: "submitted" });
});

test("a failed or hanging lookup keeps the request and can still be declined", async () => {
  const w = world();
  const reviews = createReviews(dir, 20);
  const row = await propose(w.agentId);
  const { input } = await shown(reviews, w.paseo, row.id);
  w.paseo.workspaces.ref = () => ({ refresh: () => new Promise(() => {}) });
  expect(await reviews.decide(w.paseo, input)).toEqual({ status: "review-again", reason: "lookup-failed" });
  expect((await shown(reviews, w.paseo, row.id)).row.target.blocked).toBe("lookup-failed");
  expect(await reviews.decide(w.paseo, { ...input, approve: false })).toMatchObject({ status: "declined" });
  expect(await result(row.id)).toMatchObject({ status: "declined", name: "API agent" });
  expect(w.send).not.toHaveBeenCalled();
});

test("creating an agent needs a pinned workspace and keeps its fixed settings", async () => {
  const w = world();
  const reviews = createReviews(dir);
  const extra = { operation: "create", provider: "claude/sonnet", name: "Shop · api" };
  const unpinned = await propose(randomUUID(), { ...extra, workspaceId: "ws-app" });
  expect((await shown(reviews, w.paseo, unpinned.id)).row.target.blocked).toBe("workspace-unavailable");
  const row = await propose(randomUUID(), extra);
  const { input } = await shown(reviews, w.paseo, row.id);
  expect(await reviews.decide(w.paseo, input)).toMatchObject({ status: "submitted" });
  expect(w.create).toHaveBeenCalledExactlyOnceWith({
    config: { provider: "claude/sonnet", modeId: "default" },
    prompt: row.prompt,
    agentId: row.agentId,
    idempotencyKey: row.id,
    clientMessageId: row.id,
  });
  expect((await readdir(dir)).filter((f) => f.endsWith(".claimed"))).toEqual([]);
});

test("slash commands and hidden characters are blocked", async () => {
  const w = world();
  const reviews = createReviews(dir);
  for (const prompt of [" /clear", "Read this\u202e file"]) {
    const row = await propose(w.agentId, { prompt });
    const { input } = await shown(reviews, w.paseo, row.id);
    expect(await reviews.decide(w.paseo, input)).toEqual({ status: "stale", reason: "text-not-allowed" });
  }
  expect(w.send).not.toHaveBeenCalled();
});
