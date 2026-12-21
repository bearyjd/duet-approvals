import { useCallback, useEffect, useState, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRpc, type PluginScreenProps, type PluginClientContext } from "@getpaseo/plugin/client";
import { SettingsAction } from "@getpaseo/plugin/client/ui";
import { decide, inbox } from "./shared/contracts";
function Review({ theme, host }: PluginScreenProps) {
  const list = useRpc(inbox);
  const submit = useRpc(decide);
  const [data, setData] = useState<Awaited<ReturnType<typeof list>>>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, select] = useState("");
  const refresh = useCallback(async () => {
    setBusy(true);
    select("");
    try {
      setData(await list({}));
    } catch {
      setData(undefined);
      setNotice("Cannot load requests. Refresh to retry.");
    } finally {
      setBusy(false);
    }
  }, [list]);
  useEffect(() => {
    setData(undefined);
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
        {data?.pending.length === 0 ? <Text style={style}>No pending requests</Text> : null}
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
