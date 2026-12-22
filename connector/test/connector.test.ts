import { once } from "node:events";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "vitest";
import { createDuetConnector } from "../src/connector.js";

async function connect(url: string, headers: Record<string, string>) {
  const client = new Client({ name: "duet-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  const { tools } = await client.listTools();
  return {
    tools,
    callTool: (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }),
    close: () => client.close(),
  };
}

test.each([false, true])(
  "Duet connector enforces authentication, projections and opt-in sends (enabled=%s)",
  async (enabled) => {
    const key = "a".repeat(64);
    const id = "1b201fd7-11dc-4486-b026-439081c8c4b7";
    const other = "13693ccc-a967-4f7d-a3a1-d5cbf9aa13b5";
    const sent: string[][] = [];
    const app = createDuetConnector(
      { key, publicHost: "duet.example.org", port: 6789, writableAgents: enabled ? [id] : [] },
      {
        async agents() {
          return [id, other].map((agentId) => ({
            id: agentId,
            provider: "codex",
            name: "Task",
            status: agentId === id ? "running" : "idle",
            updatedAt: "now",
            workspaceId: "work",
            cwd: "private",
            labels: { private: "secret" },
          }));
        },
        async workspaces() {
          return [
            {
              workspaceId: "work",
              name: "main",
              project: "test",
              status: "active",
              cwd: "private",
            },
          ];
        },
        async send(agentId, prompt) {
          sent.push([agentId, prompt]);
        },
      },
    );
    const listener = app.listen(0, "127.0.0.1");
    try {
      await once(listener, "listening");
      const address = listener.address();
      if (!address || typeof address === "string") throw new Error("No port");
      const url = "http://127.0.0.1:" + address.port + "/mcp";
      const headers = { Authorization: "Bearer " + key };
      const statusForHost = (host: string) =>
        new Promise<number | undefined>((resolve, reject) => {
          request(url, { headers: { host } }, (res) => {
            res.resume();
            resolve(res.statusCode);
          })
            .on("error", reject)
            .end();
        });
      expect(await statusForHost("duet.example.org")).toBe(401);
      expect(await statusForHost("other.example.org")).toBe(403);
      expect(await statusForHost("duet.example.org.example.com")).toBe(403);
      expect((await fetch(url + "/agents")).status).toBe(404);
      expect((await fetch(url)).status).toBe(401);
      expect(
        (await fetch(url, { headers: { Authorization: "Bearer " + "b".repeat(64) } })).status,
      ).toBe(401);
      expect(
        (await fetch(url, { headers: { ...headers, Origin: "https://other.example" } })).status,
      ).toBe(403);
      const connection = await connect(url, headers);
      try {
        expect(connection.tools.map((t) => t.name).sort()).toEqual(
          enabled
            ? [
                "get_agent_status",
                "get_briefing",
                "list_agents",
                "list_workspaces",
                "send_agent_prompt",
              ]
            : ["get_agent_status", "get_briefing", "list_agents", "list_workspaces"],
        );
        const briefing = JSON.stringify(await connection.callTool("get_briefing", {}));
        expect(briefing).toContain(id);
        expect(briefing).not.toContain(other);
        expect(briefing).not.toMatch(/private|secret/);
        expect(
          JSON.stringify(await connection.callTool("get_briefing", { workspaceId: "missing" })),
        ).not.toContain(id);
        const status = JSON.stringify(
          await connection.callTool("get_agent_status", { agentId: other }),
        );
        expect(status).toContain(other);
        expect(status).not.toMatch(/private|secret/);
        expect(
          await connection.callTool("get_agent_status", {
            agentId: "13693ccc-a967-4f7d-a3a1-d5cbf9aa13b6",
          }),
        ).toMatchObject({ isError: true });
        const page = JSON.stringify(await connection.callTool("list_agents", { limit: 1 }));
        expect(page).toContain(id);
        expect(page).not.toContain(other);
        expect(page).not.toMatch(/private|secret/);
        expect(JSON.stringify(await connection.callTool("list_workspaces", {}))).not.toContain(
          "private",
        );
        if (enabled) {
          expect(
            await connection.callTool("send_agent_prompt", { agentId: other, prompt: "test" }),
          ).toMatchObject({ isError: true });
          expect(
            await connection.callTool("send_agent_prompt", { agentId: id, prompt: "  /help" }),
          ).toMatchObject({ isError: true });
          expect(sent).toHaveLength(0);
          await connection.callTool("send_agent_prompt", { agentId: id, prompt: "test" });
          expect(sent).toEqual([[id, "test"]]);
        }
      } finally {
        await connection.close();
      }
    } finally {
      listener.close();
      listener.closeAllConnections();
    }
  },
);

test("Duet connector enforces Cloudflare transport and isolates failed requests from legitimate traffic", async () => {
  const key = "c".repeat(64);
  const app = createDuetConnector(
    { key, port: 6789, writableAgents: [], cloudflareTunnel: true },
    {
      agents: async () => [],
      workspaces: async () => [],
      send: async () => {},
    },
  );
  const listener = app.listen(0, "127.0.0.1");
  try {
    await once(listener, "listening");
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("No port");
    const url = "http://127.0.0.1:" + address.port + "/mcp";
    const headers = { "cf-connecting-ip": "192.0.2.5", "x-forwarded-proto": "https" };
    const valid = { ...headers, Authorization: "Bearer " + key };
    expect((await fetch(url)).status).toBe(403);
    expect((await fetch(url, { headers: { ...valid, "x-forwarded-proto": "http" } })).status).toBe(
      403,
    );
    expect((await fetch(url + "?query=1", { headers: valid })).status).toBe(403);
    for (let i = 0; i < 10; i++) expect((await fetch(url, { headers })).status).toBe(401);
    expect((await fetch(url, { headers })).status).toBe(429);
    expect(
      (await fetch(url, { headers: { ...headers, "cf-connecting-ip": "192.0.2.6" } })).status,
    ).toBe(401);
    expect((await fetch(url, { headers: valid })).status).toBe(405);
    const connection = await connect(url, valid);
    try {
      expect(connection.tools.map((t) => t.name)).toContain("get_briefing");
    } finally {
      await connection.close();
    }
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
});

test("Duet shares activity categories and only a correlated coordinator answer", async () => {
  const { activity, answer, brief } = await import("../src/briefing.js");
  const items = [
    { type: "user_message", text: "private" },
    { type: "tool_call", name: "Edit", detail: { input: "secret" } },
    { type: "assistant_message", text: "unrelated" },
  ];
  expect(activity({ items })).toEqual({ "editing files": 1 });
  expect(answer({ items }, "tag")).toBeUndefined();
  items.push(
    { type: "user_message", text: "[Duet tag] question" },
    { type: "assistant_message", text: "short reply" },
  );
  expect(answer({ items }, "tag")).toBe("short reply");
  items.push(
    { type: "user_message", text: "personal" },
    { type: "assistant_message", text: "sensitive" },
  );
  expect(answer({ items }, "tag")).toBeUndefined();
  expect(brief([{ status: "running" }, { status: "error" }])).toMatch(/error/i);
});

test("Duet task inbox stores proposals separately from audit events and expires them", async () => {
  const { mkdtemp, readFile, rm, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { reviewStore } = await import("../src/review.js");
  const dir = await mkdtemp(join(tmpdir(), "duet-queue-"));
  try {
    const review = await reviewStore(dir);
    const target = {
      id: "1b201fd7-11dc-4486-b026-439081c8c4b7",
      provider: "test",
      workspaceId: "workspace",
    };
    const result = await review.propose(target, "sensitive prompt");
    expect(await review.status(result.proposalId)).toEqual({ status: "pending" });
    expect(
      await readFile(join(dir, new Date().toISOString().slice(0, 10) + ".jsonl"), "utf8"),
    ).not.toContain("sensitive prompt");
    await expect(review.propose(target, "repeat")).rejects.toThrow();
    await writeFile(join(dir, result.proposalId + ".pending"), JSON.stringify({ expires: 1 }));
    await review.cleanup();
    expect(await review.status(result.proposalId)).toEqual({ status: "expired or unknown" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Duet voice prioritizes decisions over routine background work", async () => {
  const { spokenSummary, priority, recommend } = await import("../src/briefing.js");
  const running = { status: "running", waitingOn: 2 };
  const failed = { status: "idle", lastTurn: { kind: "failed" } };
  const permission = { status: "permission" };
  expect(priority(permission)).toBeLessThan(priority(failed));
  expect(priority(failed)).toBeLessThan(priority(running));
  const words = spokenSummary([running], running, "Example", { "running commands": 3 });
  expect(words).toContain("Example");
  expect(words).toMatch(/background work/);
  expect(words).not.toMatch(/approval|permission|blocked|waiting counts/);
  expect(recommend(failed)).toMatch(/failed/);
  expect(spokenSummary([permission, running], permission, "Example")).toMatch(/permission request/);
  expect(spokenSummary([{ status: "closed" }], undefined)).not.toContain("0 running");
});

test("Duet uses Multi-Profiles pins across sibling workspaces and keeps plugin text private", async () => {
  const { projectSignals, progressCounts, selectFocus } = await import("../src/projects.js");

  const rows = ["a", "b", "c", "d"].map((workspaceId) => ({
    name: "main",
    project: "same display name",
    status: "idle",
    cwd: "/private",
    workspaceId,
  }));
  const registry = rows.map(({ workspaceId }, i) => ({
    workspaceId,
    projectId: i < 2 ? "one" : "two",
    archivedAt: i === 3 ? "2026-01-01" : null,
    background: i === 2,
    pinnedAt: i === 1 ? null : "2026-01-01",
  }));
  const board = {
    values: {
      schemaVersion: 13,
      autoPins: { a: "2026-01-01" },
      tasks: [
        {
          workspaceId: "a",
          projectId: "one",
          resolvedStage: "review",
          archived: null,
          title: "secret",
        },
      ],
    },
  };
  const run = {
    version: 1,
    workspaceId: "b",
    projectId: "one",
    status: "waiting_gate",
    updatedAt: new Date().toISOString(),
    inputs: "secret",
  };
  const projects = projectSignals(rows, registry, board, [run, { ...run, workspaceId: "c" }]);
  expect(projects[1]?.playbook?.status).toBe("waiting_gate");
  expect(projects[2]?.playbook).toBeUndefined();
  expect(projects.map((x) => x.workspaceId)).toEqual(["a", "b", "c", "d"]);
  expect(projects[0]).toMatchObject({ pinned: true, workboardPin: true, stage: "review" });
  expect(projects[1]).toMatchObject({ pinned: false, pinnedProject: true });
  expect(projects[2]?.pinnedProject).toBe(false);
  expect(projects[3]?.pinnedProject).toBe(false);
  expect(JSON.stringify(projects)).not.toMatch(/private|secret/);
  const agents = rows.map(({ workspaceId }) => ({
    workspaceId,
    status: workspaceId === "d" ? "error" : "running",
  }));
  expect(selectFocus(agents, projects, "priority").rows.map((x) => x.workspaceId)).toEqual([
    "a",
    "b",
  ]);
  expect(selectFocus(agents, projects, "priority").alerts.map((x) => x.workspaceId)).toEqual(["d"]);
  expect(selectFocus(agents, projects, "all").rows).toHaveLength(4);
  expect(selectFocus(agents, [], "priority").rows).toHaveLength(4);
  expect(selectFocus(agents, projects, "priority", "c").rows.map((x) => x.workspaceId)).toEqual([
    "c",
  ]);
  const events = [
    "run.start",
    "ticket.add",
    "run.finish",
    "run.start",
    "ticket.add",
    "ticket.update",
    "question.ask",
  ]
    .map((type) =>
      JSON.stringify({
        type,
        ts: new Date().toISOString(),
        ws: "a",
        v: 1,
        id: "T1",
        status: "blocked",
        text: "secret",
      }),
    )
    .join("\n");
  const progress = progressCounts(events, "a");
  expect(progress).toMatchObject({ tickets: 1, blocked: 1, questions: 1 });
  expect(JSON.stringify(progress)).not.toContain("secret");
  expect(progressCounts(events, "b")).toBeUndefined();
});

test("Duet strips GitHub text, separates failing checks and never assumes missing checks passed", async () => {
  const { pulls } = await import("../src/monitor.js");
  const raw = {
    number: 4,
    title: "PRIVATE",
    reviewDecision: "REVIEW_REQUIRED",
    isDraft: false,
    mergeStateStatus: "BLOCKED",
    statusCheckRollup: [{ conclusion: "FAILURE", name: "PRIVATE" }],
  };
  const data = pulls([raw, { ...raw, number: 5, statusCheckRollup: [] }]);
  expect(JSON.stringify(data)).not.toContain("PRIVATE");
  expect(data.map((x) => x.ci)).toEqual(["failed", "unknown"]);
});
test("Duet persists fixed commitments, changes and resolution without storing free text", async () => {
  const { memory } = await import("../src/memory.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const dir = await mkdtemp(tmpdir() + "/duet-memory-");
  try {
    const m = memory(dir);
    await m.save("w", "review", 1);
    await m.snapshot([{ workspaceId: "w", running: 1 }]);
    const restored = memory(dir);
    expect((await restored.read()).items[0].kind).toBe("review");
    expect(await restored.changes([{ workspaceId: "w", running: 0 }])).toHaveLength(1);
    await restored.save("w", "clear", 1);
    expect((await m.read()).items).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Duet prioritizes permission over failed CI and drops stale GitHub evidence", async () => {
  const { memory, atomic } = await import("../src/memory.js");
  const { plan } = await import("../src/plan.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const dir = await mkdtemp(tmpdir() + "/duet-plan-");
  try {
    const store = memory(dir);
    const ws = [
      { workspaceId: "w", pinned: true, project: "repo", name: "name", status: "running" },
    ];
    const items = [
      {
        workspaceId: "w",
        running: 0,
        prs: [
          {
            number: 6,
            draft: false,
            ci: "failed",
            changesRequested: false,
            reviewRequired: false,
            clean: false,
          },
        ],
      },
    ];
    await atomic(dir, "health", { at: Date.now(), items });
    const report = await plan(
      store,
      ws,
      [{ id: "a", workspaceId: "w", status: "permission" }],
      true,
    );
    expect(report.top.agentId).toBe("a");
    expect(report.decisions[1].action).toContain("#6");
    await atomic(dir, "health", { at: Date.now() - 4000000, items });
    expect((await plan(store, ws, [])).decisions).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
