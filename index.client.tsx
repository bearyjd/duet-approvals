import { useCallback, useEffect, useState, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRpc, type PluginScreenProps, type PluginClientContext } from "@getpaseo/plugin/client";
import { ExternalLink, SettingsAction } from "@getpaseo/plugin/client/ui";
import { decide, inbox } from "./shared/contracts";
import type { Decision, Inbox, Reason } from "./shared/contracts";
const guide = "https://github.com/bearyjd/duet-approvals/blob/main/docs/integration.md";
type Request = Inbox["pending"][number];
const reasons: Record<Reason, string> = {
  expired: "The request expired. Ask for a new one.",
  "request-changed": "The request changed after it was shown.",
  "text-not-allowed": "The text starts with a slash command or contains hidden characters.",
  "agent-missing": "Paseo cannot find this agent.",
  "agent-archived": "This agent is archived.",
  "workspace-mismatch": "The request names a different workspace from the one this agent is in.",
  "model-mismatch": "This agent now uses a different provider or model than the request names.",
  "workspace-unavailable": "This workspace is missing, archived or not pinned.",
  "target-changed":
    "The agent’s workspace, model, permission mode or open state changed after it was shown.",
  "lookup-failed": "Paseo could not confirm the destination.",
};
const outcomes = {
  submitted: "Accepted by Paseo",
  declined: "Declined",
  stale: "Not sent",
  uncertain: "Delivery unknown",
};
function describe({ status, reason }: Decision) {
  const why = reason ? " " + reasons[reason] : "";
  if (status === "submitted")
    return "Accepted by Paseo. A busy agent may start it later. Open the conversation to follow it.";
  if (status === "declined") return "Declined. Nothing was sent.";
  if (status === "taken") return "This request was already decided. See recent decisions below.";
  if (status === "review-again") return "Nothing was sent." + why + " Review the request again.";
  if (status === "stale") return "Nothing was sent." + why;
  return "Delivery is unknown. Open the conversation and look for the text before asking for another request.";
}
// The sample exists only on this screen: it is never written to the inbox or passed to decide.
function sampleRequest(): Request {
  return {
    id: "00000000-0000-4000-8000-000000000000",
    operation: "send",
    agentId: "sample-agent",
    workspaceId: "sample-workspace",
    provider: "sample",
    name: "Release notes (sample)",
    prompt: "Draft a short changelog for review.",
    digest: "sample",
    expires: Date.now() + 600_000,
    target: {
      key: "sample",
      agent: "Release notes (sample)",
      workspace: "Sample project · sample",
      workspaceId: "sample-workspace",
      model: "sample",
      mode: null,
      reopens: false,
      blocked: null,
      proposedName: null,
    },
  };
}
function Review({ theme, host, navigation }: PluginScreenProps) {
  const list = useRpc(inbox);
  const submit = useRpc(decide);
  const [data, setData] = useState<Awaited<ReturnType<typeof list>>>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [sample, setSample] = useState<ReturnType<typeof sampleRequest>>();
  const [selected, select] = useState("");
  const refresh = useCallback(async () => {
    setBusy(true);
    select("");
    try {
      setData(await list({}));
      setLoadFailed(false);
    } catch {
      setData(undefined);
      setLoadFailed(true);
    } finally {
      setBusy(false);
    }
  }, [list]);
  useEffect(() => {
    setData(undefined);
    setSample(undefined);
    setNotice("");
    void refresh();
  }, [host.id, refresh]);
  const styles = useStyles(theme);
  const { style } = styles;
  const respond = useCallback(
    async (row: Request, approve: boolean) => {
      setBusy(true);
      try {
        setNotice(
          describe(
            await submit({ id: row.id, digest: row.digest, target: row.target.key, approve }),
          ),
        );
      } catch {
        setNotice("The outcome did not reach this screen. Check recent decisions below and the conversation before approving anything again.");
      }
      await refresh();
    },
    [submit, refresh],
  );
  const respondToSample = useCallback(async (_row: Request, approve: boolean) => {
    setSample(undefined);
    select("");
    setNotice(
      approve
        ? "That was a sample. Nothing was sent or recorded."
        : "Sample declined. Nothing was sent or recorded.",
    );
  }, []);
  const showSample = useCallback(() => {
    setNotice("");
    setSample(sampleRequest());
  }, []);
  const open = useMemo(
    () =>
      navigation && ((agentId: string) => navigation.openAgent({ agentId, serverId: host.id })),
    [navigation, host.id],
  );
  return (
    <ScrollView>
      <View style={styles.body}>
        <Text style={style}>
          Review requests from Duet on {host.label}. Approving sends the exact text below with the
          target agent’s existing permissions.
        </Text>
        <SettingsAction
          label="Duet requests"
          actionLabel={busy ? "Loading…" : "Refresh"}
          disabled={busy}
          onPress={refresh}
        />
        {notice ? <Text style={style}>{notice}</Text> : null}
        {loadFailed ? <Text style={style}>Cannot load requests. Refresh to retry.</Text> : null}
        {data?.unreadable.length ? (
          <Text style={style}>
            {data.unreadable.length} request file(s) in {data.dir} cannot be read, so they are not
            shown: {data.unreadable.join(", ")}
          </Text>
        ) : null}
        {data?.pending.length === 0 ? (
          <>
            <Text style={styles.title}>No pending requests on {host.label}</Text>
            <Text style={style}>
              Requests come from a separate producer, such as the Duet connector. This plugin does not
              create them. Run a producer on this host as the same user as the Paseo daemon, writing
              to this folder:
            </Text>
            <Text selectable style={style}>
              {data.dir}
            </Text>
            <Text style={style}>
              {data.expired > 0
                ? `Expired proposals still in that folder: ${data.expired}. Something has written there before. Check that the producer is still running and ask it for a new request.`
                : "No expired proposals are in that folder. Either nothing has written there yet, or old files were cleaned up."}
            </Text>
            <ExternalLink href={guide}>
              <Text style={styles.link}>Connector integration guide</Text>
            </ExternalLink>
            {sample ? (
              <>
                <Text style={styles.title}>Sample only. It cannot reach an agent.</Text>
                <Task
                  row={sample}
                  busy={busy}
                  selected={selected}
                  select={select}
                  respond={respondToSample}
                  theme={theme}
                  host={host.label}
                />
              </>
            ) : (
              <SettingsAction
                disabled={busy}
                label="Try the review buttons"
                actionLabel="Show sample"
                onPress={showSample}
              />
            )}
          </>
        ) : null}
        {data?.pending.map((row) => (
          <Task
            key={row.id}
            row={row}
            busy={busy}
            selected={selected}
            select={select}
            respond={respond}
            theme={theme}
            host={host.label}
            open={open}
          />
        ))}
        {data?.outcomes.length ? (
          <Text style={styles.title}>Recent decisions</Text>
        ) : null}
        {data?.outcomes.map((row) => (
          <Outcome key={row.id} row={row} theme={theme} open={open} />
        ))}
        <Text style={styles.title}>Recent audit events</Text>
        {data?.audit.map((line) => (
          <Text key={line} style={style}>
            {line}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "reviews", title: "Duet approvals", Component: Review });
  client.addCommandCenterItem({
    id: "open",
    title: "Duet approvals",
    context: "global",
    icon: "ShieldCheck",
    onSelect: ({ openScreen }) => openScreen({ screenId: "reviews" }),
  });
  return () => {};
}

function useStyles(theme: PluginScreenProps["theme"]) {
  return useMemo(() => {
    const color = theme.colors.foreground;
    return {
      body: { padding: 18, gap: 14 },
      row: { gap: 8 },
      style: { color },
      title: { color, fontWeight: "600" as const },
      warning: { color: theme.colors.statusDanger, fontWeight: "600" as const },
      link: { color, textDecorationLine: "underline" as const },
      box: { color, padding: 12, borderWidth: 1, borderColor: color },
    };
  }, [theme]);
}
function Outcome({
  row,
  theme,
  open,
}: {
  row: Inbox["outcomes"][number];
  theme: PluginScreenProps["theme"];
  open?: (agentId: string) => void;
}) {
  const { style } = useStyles(theme);
  const show = useCallback(() => open?.(row.agentId), [open, row.agentId]);
  const text =
    outcomes[row.status] +
    " · " +
    (row.name || "Untitled") +
    " · " +
    new Date(row.at).toLocaleTimeString() +
    " · " +
    row.id.slice(0, 8);
  // A new agent may not exist after an unknown delivery, and never does after a refusal.
  const reachable = row.operation !== "create" || row.status === "submitted";
  return (
    <>
      <Text style={style}>
        {text}
        {row.reason ? "\n" + reasons[row.reason] : ""}
        {row.status === "uncertain"
          ? "\nThe text may have been sent. Look for it before asking for another request."
          : ""}
      </Text>
      {open && row.agentId && reachable && row.status !== "declined" ? (
        <SettingsAction label={row.name || "Untitled"} actionLabel="Open conversation" onPress={show} />
      ) : null}
    </>
  );
}
function Task({
  row,
  busy,
  select,
  selected,
  respond,
  theme,
  host,
  open,
}: {
  row: Request;
  busy: boolean;
  select: (digest: string) => void;
  selected: string;
  respond: (row: Request, approve: boolean) => Promise<void>;
  theme: PluginScreenProps["theme"];
  host: string;
  open?: (agentId: string) => void;
}) {
  const styles = useStyles(theme);
  const { style } = styles;
  const { target } = row;
  const create = row.operation === "create";
  const approve = useCallback(() => void respond(row, true), [respond, row]);
  const decline = useCallback(() => void respond(row, false), [respond, row]);
  const review = useCallback(() => select(row.digest), [select, row]);
  const show = useCallback(() => open?.(row.agentId), [open, row.agentId]);
  const found = !create && target.blocked !== "agent-missing" && target.blocked !== "lookup-failed";
  return (
    <View style={styles.row}>
      <Text style={styles.title}>
        {
          {
            create: "Create agent in pinned workspace · default permissions",
            workflow: "Send all steps to existing agent",
            send: "Send to existing agent",
          }[row.operation]
        }
      </Text>
      <Text selectable style={style}>
        {create ? "" : `Agent: ${target.agent ?? (found ? "Untitled" : "not found")}\n`}
        Workspace: {target.workspace ?? "not confirmed"}
        {"\n"}Host: {host}
        {"\n"}Model: {target.model ?? "not confirmed"}
        {target.mode ? `\nPermission mode: ${target.mode}` : ""}
        {create ? "" : `\nAgent ID: ${row.agentId}`}
        {"\n"}Workspace ID: {target.workspaceId ?? row.workspaceId}
      </Text>
      {target.proposedName ? (
        <Text style={styles.warning}>
          Check the agent. The request calls it “{target.proposedName}”, but Paseo calls it “
          {target.agent}”.
        </Text>
      ) : null}
      {target.blocked ? (
        <Text style={styles.warning}>Cannot be sent. {reasons[target.blocked]}</Text>
      ) : null}
      {target.reopens && !target.blocked ? (
        <Text style={style}>This agent is closed. Approving will reopen it and send the text.</Text>
      ) : null}
      {open && found ? (
        <SettingsAction label="See the agent first" actionLabel="Open conversation" onPress={show} />
      ) : null}
      <Text selectable style={styles.box}>
        {row.prompt}
      </Text>
      <Text style={style}>
        Expires {new Date(row.expires).toLocaleTimeString()} · {row.id.slice(0, 8)}
      </Text>
      {target.blocked ? null : selected === row.digest ? (
        <SettingsAction
          disabled={busy}
          label="Send this exact request?"
          actionLabel={
            create ? "Create and send" : target.reopens ? "Reopen and send" : "Approve and send"
          }
          onPress={approve}
        />
      ) : (
        <SettingsAction
          disabled={busy}
          label="Review target and text"
          actionLabel="Review"
          onPress={review}
        />
      )}
      <SettingsAction
        disabled={busy}
        label="Discard request"
        actionLabel="Decline"
        onPress={decline}
      />
    </View>
  );
}
