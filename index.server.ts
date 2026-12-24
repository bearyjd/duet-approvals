import { mkdirSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { inbox, decide } from "./shared/contracts";
import { createReviews } from "./server/reviews";
const dir = join(homedir(), ".config", "paseo-duet", "review");
export default function contribute(server: PluginServerContext) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const reviews = createReviews(dir);
  server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    if (!/^[0-9a-f-]{36}$/i.test(agent.id)) return;
    await writeFile(
      join(dir, agent.id + ".turn"),
      JSON.stringify({ kind: outcome.kind, at: Date.now() }),
      { mode: 0o600 },
    );
  });
  server.handle(inbox, (_input, { paseo }) => reviews.list(paseo));
  server.handle(decide, (input, { paseo }) => reviews.decide(paseo, input));
  return () => {};
}
