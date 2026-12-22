import { useCallback, useEffect, useState, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRpc, type PluginScreenProps, type PluginClientContext } from "@getpaseo/plugin/client";
import { ExternalLink, SettingsAction } from "@getpaseo/plugin/client/ui";
import { decide, inbox } from "./shared/contracts";
const guide = "https://github.com/bearyjd/duet-approvals/blob/main/docs/integration.md";
// The sample exists only on this screen: it is never written to the inbox or passed to decide.
function sampleRequest() {
  return {
    id: "00000000-0000-4000-8000-000000000000",
    operation: "send" as const,
    agentId: "sample-agent",
    workspaceId: "sample-workspace",
    provider: "sample",
    name: "Release notes (sample)",
    prompt: "Draft a short changelog for review.",
    digest: "sample",
    expires: Date.now() + 600_000,
  };
}
function Review({ theme, host }: PluginScreenProps) {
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
    async (id: string, digest: string, approve: boolean) => {
      setBusy(true);
      try {
        const { status } = await submit({ id, digest, approve });
        if (status === "submitted") setNotice("Sent to Paseo. Check the thread for progress.");
        else if (status === "declined") setNotice("Declined.");
        else setNotice("Delivery " + status + ". Check the thread before retrying.");
      } catch {
        setNotice("Decision unavailable. Check the thread before retrying.");
      }
      await refresh();
    },
    [submit, refresh],
  );
  const respondToSample = useCallback(async (_id: string, _digest: string, approve: boolean) => {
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
          />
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
      link: { color, textDecorationLine: "underline" as const },
      box: { color, padding: 12, borderWidth: 1, borderColor: color },
    };
  }, [theme]);
}
function Task({
  row,
  busy,
  select,
  selected,
  respond,
  theme,
}: {
  row: {
    id: string;
    name: string;
    operation?: "send" | "workflow" | "create";
    agentId: string;
    digest: string;
    provider: string;
    workspaceId: string;
    expires: number;
    prompt: string;
  };
  busy: boolean;
  select: (digest: string) => void;
  selected: string;
  respond: (id: string, digest: string, approve: boolean) => Promise<void>;
  theme: PluginScreenProps["theme"];
}) {
  const styles = useStyles(theme);
  const { style } = styles;
  const approve = useCallback(() => void respond(row.id, row.digest, true), [respond, row]);
  const decline = useCallback(() => void respond(row.id, row.digest, false), [respond, row]);
  const review = useCallback(() => select(row.digest), [select, row]);
  return (
    <View key={row.id} style={styles.row}>
      <Text style={styles.title}>
        {
          {
            create: "Create agent in pinned workspace · default permissions",
            workflow: "Send all steps to existing agent",
            send: "Send to existing agent",
          }[row.operation ?? "send"]
        }
        {"\n"}
        {row.name || "Untitled"} · {row.provider}
      </Text>
      <Text style={style}>
        {row.workspaceId} · {row.agentId}
      </Text>
      <Text selectable style={styles.box}>
        {row.prompt}
      </Text>
      <Text style={style}>
        Expires {new Date(row.expires).toLocaleTimeString()} · {row.id.slice(0, 8)}
      </Text>
      {selected === row.digest ? (
        <SettingsAction
          disabled={busy}
          label="Send this exact request?"
          actionLabel={row.operation === "create" ? "Create and send" : "Approve and send"}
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
