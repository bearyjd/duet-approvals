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
export const reason = z.enum([
  "expired",
  "request-changed",
  "text-not-allowed",
  "agent-missing",
  "agent-archived",
  "workspace-mismatch",
  "model-mismatch",
  "workspace-unavailable",
  "target-changed",
  "lookup-failed",
]);
export type Reason = z.infer<typeof reason>;
// What Paseo says about the destination, as opposed to the labels in the proposal.
export const target = z.object({
  // Identifies the destination a reviewer saw. Approval needs the same value at send time.
  key: z.string(),
  agent: z.string().nullable(),
  workspace: z.string().nullable(),
  workspaceId: z.string().nullable(),
  model: z.string().nullable(),
  mode: z.string().nullable(),
  // The agent has no open session, so sending also starts it again.
  reopens: z.boolean(),
  blocked: reason.nullable(),
  // The name in the proposal, when Paseo knows the destination by another one.
  proposedName: z.string().nullable(),
});
export type Target = z.infer<typeof target>;
export const status = z.enum(["submitted", "declined", "stale", "uncertain"]);
const outcome = z.object({
  id: z.string(),
  name: z.string(),
  agentId: z.string(),
  operation: task.shape.operation,
  status,
  reason: reason.nullish(),
  at: z.number(),
});
export const inbox = defineRpc({
  name: "review.list",
  input: z.object({}),
  output: z.object({
    pending: z.array(task.extend({ digest: z.string(), target })),
    outcomes: z.array(outcome),
    unreadable: z.array(z.string()),
    audit: z.array(z.string()),
    dir: z.string(),
    expired: z.number().int(),
  }),
});
export type Inbox = z.infer<typeof inbox.output>;
export const decide = defineRpc({
  name: "review.decide",
  input: z.object({
    id: z.string().uuid(),
    digest: z.string().length(64),
    target: z.string().optional(),
    approve: z.boolean(),
  }),
  output: z.object({
    // "review-again" leaves the request pending. "taken" means another decision came first.
    status: z.enum([...status.options, "review-again", "taken"]),
    reason: reason.optional(),
  }),
});
export type Decision = z.infer<typeof decide.output>;
