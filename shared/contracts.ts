import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
export const task = z.object({
  id: z.string().uuid(),
  operation: z.enum(["create", "workflow", "send"]).default("send"),
  agentId: z.string().uuid(),
  provider: z.string(),
  workspaceId: z.string().min(1),
  name: z.string(),
  prompt: z.string().min(1).max(4000),
  expires: z.number(),
});
export const inbox = defineRpc({
  name: "review.list",
  input: z.object({}),
  output: z.object({
    pending: z.array(task.extend({ digest: z.string() })),
    audit: z.array(z.string()),
    dir: z.string(),
    expired: z.number().int(),
  }),
});
export const decide = defineRpc({
  name: "review.decide",
  input: z.object({ id: z.string().uuid(), digest: z.string().length(64), approve: z.boolean() }),
  output: z.object({ status: z.string() }),
});
